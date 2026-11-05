import { getPool, sql } from '../../../../db/mssql.js';
import type { Transaction } from 'mssql';
import { AsignacionesRepository } from '../../infrastructure/persistence/AsignacionesRepository.js';
import { AsignacionesFirebirdService } from '../../infrastructure/firebird/AsignacionesFirebirdService.js';
import {
  AfiliadoOrgBasico,
  AprobarMovimientoInput,
  AprobarMovimientoResultado,
  CategoriaAsignada,
  MovimientoConDetalle
} from '../../domain/entities/Asignacion.js';
import {
  AsignacionValidationError,
  AsignacionNotFoundError,
  AsignacionConflictError,
  AsignacionCommandError
} from '../../domain/errors.js';
import { MOVIMIENTO_TIPO } from '../../../afiliado/domain/services/MovimientoFechaPolicy.js';
import { resolverSueldoFirebirdCategoriaPuesto } from '../../../afiliado/domain/services/SueldoCategoriaPuestoPolicy.js';
import {
  ejecutarDPEditaEntidad,
  formatearFecha,
  obtenerCodigoMovimiento,
  obtenerPeriodo,
  type DatosMovimientoFirebird
} from '../../../afiliado/infrastructure/firebird/FirebirdMovimientoService.js';
import { randomUUID } from 'node:crypto';
import { AsignacionCredencialOrganicaError } from '../../domain/errors.js';
import { normalizarOrganica } from '../../domain/organica.js';
import { FirebirdOrganicaCredentialError } from '../../../../db/firebirdCatalog.js';
import pino from 'pino';

const logger = pino({
  name: 'aprobarMovimientoAsignacionCommand',
  level: process.env.LOG_LEVEL || 'info'
});

const TOLERANCIA = 0.01;

type CategoriaConOrg = CategoriaAsignada & {
  org0: string | null;
  org1: string | null;
  org2: string | null;
  org3: string | null;
};

function numerosIguen(a: number | null | undefined, b: number | null | undefined): boolean {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (b === null || b === undefined) return false;
  return Math.abs(a - b) <= TOLERANCIA;
}

function textosIguen(a: string | null | undefined, b: string | null | undefined): boolean {
  return String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase();
}

function categoriasIguen(a: number | null, b: number | null): boolean {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (b === null || b === undefined) return false;
  return a === b;
}

/**
 * M8: no se normaliza un BC desconocido a 'B'. Se exige 'B' o 'C' en el
 * detalle; si es null se conserva el BC actual y, si tampoco es válido, 409.
 */
function resolverBaseConfianza(
  detalleBc: string | null,
  actualBc: string | null,
): 'B' | 'C' {
  const detalleNormalizado = String(detalleBc ?? '').trim().toUpperCase();
  if (detalleNormalizado) {
    if (detalleNormalizado === 'B' || detalleNormalizado === 'C') {
      return detalleNormalizado;
    }
    throw new AsignacionConflictError(
      'El detalle del movimiento tiene una base/confianza inválida; solo se admite B o C.',
      { bcNuevo: detalleBc },
    );
  }

  const actualNormalizado = String(actualBc ?? '').trim().toUpperCase();
  if (actualNormalizado === 'B' || actualNormalizado === 'C') {
    return actualNormalizado;
  }

  throw new AsignacionConflictError(
    'El detalle no define base/confianza y la relación actual tampoco tiene un valor B/C válido.',
    { bcActual: actualBc },
  );
}

function validarOrganicaDetalle(detalle: MovimientoConDetalle['detalle'], afiliadoOrg: AfiliadoOrgBasico): void {
  if (!detalle) {
    throw new AsignacionConflictError('El movimiento no tiene detalle laboral asociado.');
  }
  const coincide =
    detalle.claveOrganica0 === afiliadoOrg.claveOrganica0 &&
    detalle.claveOrganica1 === afiliadoOrg.claveOrganica1 &&
    detalle.claveOrganica2 === afiliadoOrg.claveOrganica2 &&
    detalle.claveOrganica3 === afiliadoOrg.claveOrganica3;
  if (!coincide) {
    throw new AsignacionConflictError(
      'La orgánica del detalle no coincide con la relación activa del afiliado.',
      {
        detalle: [
          detalle.claveOrganica0,
          detalle.claveOrganica1,
          detalle.claveOrganica2,
          detalle.claveOrganica3,
        ],
        afiliadoOrg: [
          afiliadoOrg.claveOrganica0,
          afiliadoOrg.claveOrganica1,
          afiliadoOrg.claveOrganica2,
          afiliadoOrg.claveOrganica3,
        ],
      },
    );
  }
}

/** M9: 'YYYY-QQ' -> 'QQYY' para comparar contra BitacoraAfectacionOrg. */
function derivarPeriodoDesdeQuincena(quincenaId: string | null): string | null {
  const match = /^(\d{4})-(\d{1,2})$/.exec(String(quincenaId ?? '').trim());
  if (!match) return null;
  const anio = Number(match[1]);
  const quincena = Number(match[2]);
  if (!Number.isInteger(anio) || !Number.isInteger(quincena) || quincena < 1 || quincena > 24) {
    return null;
  }
  return `${String(quincena).padStart(2, '0')}${String(anio).slice(-2)}`;
}

/** Los THROW de los triggers de categoría usan el rango 52xxx. */
function esErrorTriggerCategoria(error: unknown): boolean {
  const numero = Number((error as { number?: unknown })?.number);
  if (Number.isFinite(numero) && numero >= 52000 && numero <= 52999) return true;
  const mensaje = String((error as { message?: unknown })?.message ?? '').toLowerCase();
  return mensaje.includes('categoria destino no esta activa')
    || mensaje.includes('la categoria no pertenece al ambito organico exacto');
}

export class AprobarMovimientoAsignacionCommand {
  constructor(
    private asignacionesRepo: AsignacionesRepository,
    private asignacionesFirebirdService: AsignacionesFirebirdService,
  ) {}

  async aprobar(input: AprobarMovimientoInput): Promise<AprobarMovimientoResultado> {
    this.validarMovimientoId(input.movimientoId);

    const logContext = {
      operation: 'aprobarMovimientoAsignacion',
      movimientoId: input.movimientoId,
      userId: input.userId,
      userUid: input.userUid,
    };

    try {
      const movimientoRow = await this.cargarPendiente(input.movimientoId);
      const detalle = movimientoRow.detalle;
      if (!detalle) {
        throw new AsignacionConflictError('El movimiento no tiene detalle laboral asociado.');
      }
      if (detalle.categoriaPuestoOrgIdNuevo === null) {
        throw new AsignacionConflictError('El detalle del movimiento no tiene categoría destino.');
      }
      if (detalle.sueldoNuevo === null || !Number.isFinite(detalle.sueldoNuevo) || detalle.sueldoNuevo <= 0) {
        throw new AsignacionConflictError('El detalle del movimiento no tiene un sueldo nuevo válido.');
      }
      if (
        detalle.porcentajeNuevo === null ||
        !Number.isFinite(detalle.porcentajeNuevo) ||
        detalle.porcentajeNuevo <= 0 ||
        detalle.porcentajeNuevo > 100
      ) {
        throw new AsignacionConflictError('El detalle del movimiento no tiene un porcentaje nuevo válido.');
      }
      if (detalle.internoSnapshot === null || detalle.internoSnapshot <= 0) {
        throw new AsignacionConflictError('El detalle del movimiento no tiene interno snapshot.');
      }
      if (!detalle.fechaEfectiva) {
        throw new AsignacionConflictError('El detalle del movimiento no tiene fecha efectiva.');
      }

      // M5: revalidar la categoría destino antes de aplicar.
      await this.validarCategoriaDestino(detalle);

      const codigoMovimiento = await obtenerCodigoMovimiento(MOVIMIENTO_TIPO.CAMBIO_SUELDO);
      if (codigoMovimiento !== 'CS') {
        throw new AsignacionCommandError(
          `El tipo de movimiento ${MOVIMIENTO_TIPO.CAMBIO_SUELDO} no corresponde a CS.`,
          { codigoMovimiento },
        );
      }

      // M9: el periodo se deriva del movimiento y debe coincidir con la bitácora.
      if (!detalle.claveOrganica1) {
        throw new AsignacionConflictError('El detalle del movimiento no tiene orgánica 1.');
      }
      const periodoVigente = await obtenerPeriodo(normalizarOrganica(detalle.claveOrganica0), normalizarOrganica(detalle.claveOrganica1));
      if (!periodoVigente) {
        throw new AsignacionConflictError(
          'No se pudo obtener el periodo de BitacoraAfectacionOrg para aplicar el movimiento en Firebird.',
        );
      }
      const periodoDerivado = derivarPeriodoDesdeQuincena(movimientoRow.movimiento.quincenaId);
      if (!periodoDerivado) {
        throw new AsignacionConflictError(
          'El movimiento no tiene una quincena válida (formato esperado YYYY-QQ).',
          { quincenaId: movimientoRow.movimiento.quincenaId },
        );
      }
      if (periodoDerivado !== periodoVigente) {
        throw new AsignacionConflictError(
          'La quincena del movimiento no coincide con el periodo vigente de la bitácora.',
          { periodoMovimiento: periodoDerivado, periodoVigente },
        );
      }

      const fechaFirebird = formatearFecha(detalle.fechaEfectiva);
      if (!fechaFirebird) {
        throw new AsignacionValidationError('fechaEfectiva', 'La fecha efectiva del detalle no es válida');
      }

      const baseObjetivo = resolverSueldoFirebirdCategoriaPuesto(
        codigoMovimiento,
        detalle.sueldoNuevo,
        detalle.porcentajeNuevo,
      );

      const actor = input.userUid
        ?? (input.userId != null ? String(input.userId) : null)
        ?? 'ASIGNACION_ADMIN';
      const motivo = `APROBACION_ASIGNACION: ${input.motivo?.trim() || 'Movimiento CS aprobado'}`.slice(0, 500);
      const fechaEfectiva = new Date(`${detalle.fechaEfectiva}T00:00:00Z`);

      const pool = await getPool();
      const transaction = pool.transaction();
      await transaction.begin();
      try {
        const estado = await transaction.request()
          .input('movimientoId', sql.Int, input.movimientoId)
          .query(`
            SELECT tipoMovimientoId, estatus
            FROM afi.Movimiento WITH (UPDLOCK, ROWLOCK)
            WHERE id = @movimientoId
          `);
        const filaEstado = estado.recordset[0];
        if (!filaEstado) {
          throw new AsignacionNotFoundError(`movimiento=${input.movimientoId}`);
        }
        // M7: el tipo se revalida dentro de la transacción, no solo al cargar.
        if (Number(filaEstado.tipoMovimientoId) !== MOVIMIENTO_TIPO.CAMBIO_SUELDO) {
          throw new AsignacionConflictError('El movimiento no es de cambio de sueldo (tipo 5).');
        }
        if (String(filaEstado.estatus ?? '').trim() !== 'A') {
          throw new AsignacionConflictError('El movimiento ya no está pendiente de aprobación.');
        }

        // M4: lectura con bloqueo dentro de la transacción.
        const afiliadoOrg = await this.asignacionesRepo.findAfiliadoOrgBasicoForUpdate(
          transaction,
          detalle.afiliadoOrgId,
        );
        if (!afiliadoOrg) {
          throw new AsignacionNotFoundError(`afiliadoOrg=${detalle.afiliadoOrgId}`);
        }
        if (!afiliadoOrg.activo) {
          throw new AsignacionConflictError('La relación del afiliado ya no está activa.');
        }
        validarOrganicaDetalle(detalle, afiliadoOrg);

        const org0 = afiliadoOrg.claveOrganica0;
        const org1 = afiliadoOrg.claveOrganica1;
        if (!org0 || !org1) {
          throw new AsignacionConflictError('La relación del afiliado no tiene orgánica 0/1.');
        }

        // B1/O2: idempotencia por estado de Firebird. Si la base ya coincide con
        // la objetivo, el movimiento ya fue aplicado: bajo los mismos bloqueos
        // (movimiento y AfiliadoOrg con UPDLOCK) se reconcilia AfiliadoOrg con
        // el snapshot objetivo en lugar de dejarlo atascado como pendiente.
        const firebirdActual = await this.asignacionesFirebirdService.getOrgPersonalActual(
          detalle.internoSnapshot,
          normalizarOrganica(org0),
          normalizarOrganica(org1),
        );
        if (firebirdActual && numerosIguen(firebirdActual.sueldo, baseObjetivo)) {
          // m3: el BC devuelto (y usado en la reconciliación) pasa por el mismo
          // resolver que la ruta normal; no se devuelve sin validar.
          const bcIdempotente = resolverBaseConfianza(detalle.bcNuevo, afiliadoOrg.bc);

          const enEstadoObjetivo =
            numerosIguen(afiliadoOrg.interno, detalle.internoSnapshot) &&
            categoriasIguen(afiliadoOrg.categoriaPuestoOrgId, detalle.categoriaPuestoOrgIdNuevo) &&
            numerosIguen(afiliadoOrg.sueldo, detalle.sueldoNuevo) &&
            numerosIguen(afiliadoOrg.porcentaje, detalle.porcentajeNuevo) &&
            textosIguen(afiliadoOrg.bc, bcIdempotente);

          const enEstadoAnterior =
            numerosIguen(afiliadoOrg.interno, detalle.internoSnapshot) &&
            categoriasIguen(afiliadoOrg.categoriaPuestoOrgId, detalle.categoriaPuestoOrgIdAnterior) &&
            numerosIguen(afiliadoOrg.sueldo, detalle.sueldoAnterior) &&
            numerosIguen(afiliadoOrg.porcentaje, detalle.porcentajeAnterior) &&
            textosIguen(afiliadoOrg.bc, detalle.bcAnterior);

          if (!enEstadoObjetivo && !enEstadoAnterior) {
            throw new AsignacionConflictError(
              'Firebird ya refleja la base objetivo, pero la relación SQL está en un estado distinto al snapshot del movimiento.',
              {
                afiliadoOrg: {
                  interno: afiliadoOrg.interno,
                  categoriaPuestoOrgId: afiliadoOrg.categoriaPuestoOrgId,
                  sueldo: afiliadoOrg.sueldo,
                  porcentaje: afiliadoOrg.porcentaje,
                  bc: afiliadoOrg.bc,
                },
                detalle: {
                  interno: detalle.internoSnapshot,
                  categoriaAnterior: detalle.categoriaPuestoOrgIdAnterior,
                  categoriaNueva: detalle.categoriaPuestoOrgIdNuevo,
                  sueldoAnterior: detalle.sueldoAnterior,
                  sueldoNuevo: detalle.sueldoNuevo,
                  porcentajeAnterior: detalle.porcentajeAnterior,
                  porcentajeNuevo: detalle.porcentajeNuevo,
                  bcAnterior: detalle.bcAnterior,
                  bcNuevo: detalle.bcNuevo,
                },
              },
            );
          }

          if (enEstadoAnterior && !enEstadoObjetivo) {
            // O2: reconciliar AfiliadoOrg con el snapshot objetivo usando el
            // contexto de trigger, SIN volver a llamar a Firebird (la base ya
            // coincide). Se exige @@ROWCOUNT = 1.
            await this.actualizarVigenteDesdeDetalle(
              transaction,
              afiliadoOrg,
              detalle,
              bcIdempotente,
              fechaEfectiva,
              motivo,
              actor,
              input.movimientoId,
            );
            await transaction.commit();
            logger.info(
              { ...logContext, afiliadoOrgId: detalle.afiliadoOrgId, baseObjetivo },
              'Movimiento CS ya aplicado en Firebird: AfiliadoOrg reconciliado con el snapshot objetivo',
            );
            return {
              movimientoId: input.movimientoId,
              afiliadoOrgId: detalle.afiliadoOrgId,
              categoriaPuestoOrgId: detalle.categoriaPuestoOrgIdNuevo,
              sueldo: detalle.sueldoNuevo,
              porcentaje: detalle.porcentajeNuevo,
              bc: bcIdempotente,
              fechaEfectiva: detalle.fechaEfectiva,
              idempotente: true,
              reconciliado: true,
              firebird: {
                exito: true,
                cveError: 0,
                nomError: null,
                codigoMovimiento,
                periodo: periodoVigente,
              },
            };
          }

          // No-op real: SQL ya está en el estado objetivo del snapshot.
          await transaction.commit();
          logger.info(
            { ...logContext, afiliadoOrgId: detalle.afiliadoOrgId, baseObjetivo },
            'Movimiento CS ya aplicado en Firebird: no-op idempotente',
          );
          return {
            movimientoId: input.movimientoId,
            afiliadoOrgId: detalle.afiliadoOrgId,
            categoriaPuestoOrgId: detalle.categoriaPuestoOrgIdNuevo,
            sueldo: detalle.sueldoNuevo,
            porcentaje: detalle.porcentajeNuevo,
            bc: bcIdempotente,
            fechaEfectiva: detalle.fechaEfectiva,
            idempotente: true,
            reconciliado: false,
            firebird: {
              exito: true,
              cveError: 0,
              nomError: null,
              codigoMovimiento,
              periodo: periodoVigente,
            },
          };
        }

        // M4: la relación SQL debe seguir en el estado anterior del detalle.
        if (!numerosIguen(afiliadoOrg.interno, detalle.internoSnapshot)) {
          throw new AsignacionConflictError(
            'El interno de la relación cambió desde que se capturó el movimiento.',
            { internoActual: afiliadoOrg.interno, internoMovimiento: detalle.internoSnapshot },
          );
        }
        if (!categoriasIguen(afiliadoOrg.categoriaPuestoOrgId, detalle.categoriaPuestoOrgIdAnterior)) {
          throw new AsignacionConflictError(
            'La categoría de la relación cambió desde que se capturó el movimiento.',
            {
              categoriaActual: afiliadoOrg.categoriaPuestoOrgId,
              categoriaAnterior: detalle.categoriaPuestoOrgIdAnterior,
            },
          );
        }
        if (!numerosIguen(afiliadoOrg.sueldo, detalle.sueldoAnterior)) {
          throw new AsignacionConflictError(
            'El sueldo de la relación cambió desde que se capturó el movimiento.',
            { sueldoActual: afiliadoOrg.sueldo, sueldoAnterior: detalle.sueldoAnterior },
          );
        }
        if (!numerosIguen(afiliadoOrg.porcentaje, detalle.porcentajeAnterior)) {
          throw new AsignacionConflictError(
            'El porcentaje de la relación cambió desde que se capturó el movimiento.',
            { porcentajeActual: afiliadoOrg.porcentaje, porcentajeAnterior: detalle.porcentajeAnterior },
          );
        }
        if (!textosIguen(afiliadoOrg.bc, detalle.bcAnterior)) {
          throw new AsignacionConflictError(
            'La base/confianza de la relación cambió desde que se capturó el movimiento.',
            { bcActual: afiliadoOrg.bc, bcAnterior: detalle.bcAnterior },
          );
        }

        const bcFinal = resolverBaseConfianza(detalle.bcNuevo, afiliadoOrg.bc);

        await this.actualizarVigenteDesdeDetalle(
          transaction,
          afiliadoOrg,
          detalle,
          bcFinal,
          fechaEfectiva,
          motivo,
          actor,
          input.movimientoId,
        );

        const datosFirebird: DatosMovimientoFirebird = {
          interno: detalle.internoSnapshot,
          org0: normalizarOrganica(org0),
          org1: normalizarOrganica(org1),
          org2: detalle.claveOrganica2,
          org3: detalle.claveOrganica3,
          sueldo: baseObjetivo,
          op: 0,
          q: detalle.quinquenios ?? 0,
          retroactivas: 0,
          periodo: periodoVigente,
          movimiento: codigoMovimiento,
          fecha: fechaFirebird,
          bc: bcFinal,
          porc: detalle.porcentajeNuevo,
        };

        let resultadoFirebird: { cveError: number; nomError: string | null; retryAttempts?: number; executionTimeMs?: number };
        try {
          resultadoFirebird = await ejecutarDPEditaEntidad(datosFirebird);
        } catch (error: unknown) {
          if (error instanceof FirebirdOrganicaCredentialError) {
            logger.error({ code: error.code, org0: datosFirebird.org0, org1: datosFirebird.org1 }, 'Error de credencial Firebird');
            throw new AsignacionCredencialOrganicaError(datosFirebird.org0, datosFirebird.org1, error.code === 'FIREBIRD_CREDENCIAL_ORGANICA_NO_CONFIGURADA');
          }
          throw new AsignacionCommandError('No se pudo aplicar el movimiento en Firebird.', {
            originalError: error instanceof Error ? error.message : String(error),
          });
        }

        const esDuplicado = resultadoFirebird.cveError === 23
          || (resultadoFirebird.nomError ?? '').toLowerCase().includes('ya está activo')
          || (resultadoFirebird.nomError ?? '').toLowerCase().includes('ya esta activo');

        if (resultadoFirebird.cveError > 0 && !esDuplicado) {
          throw new AsignacionCommandError(
            resultadoFirebird.nomError ?? 'Firebird rechazó la aplicación del movimiento.',
            { cveError: resultadoFirebird.cveError },
          );
        }

        // m4: si Firebird reporta duplicado/"ya está activo", el cambio ya
        // estaba aplicado; se responde como idempotente y no como aplicación
        // fresca.
        const aplicadoPreviamente = resultadoFirebird.cveError > 0 && esDuplicado;

        await transaction.commit();

        logger.info({
          ...logContext,
          afiliadoOrgId: detalle.afiliadoOrgId,
          cveError: resultadoFirebird.cveError,
          codigoMovimiento,
          periodo: periodoVigente,
          aplicadoPreviamente,
        }, 'Movimiento CS aprobado y aplicado');

        return {
          movimientoId: input.movimientoId,
          afiliadoOrgId: detalle.afiliadoOrgId,
          categoriaPuestoOrgId: detalle.categoriaPuestoOrgIdNuevo,
          sueldo: detalle.sueldoNuevo,
          porcentaje: detalle.porcentajeNuevo,
          bc: bcFinal,
          fechaEfectiva: detalle.fechaEfectiva,
          idempotente: aplicadoPreviamente,
          reconciliado: false,
          firebird: {
            exito: true,
            cveError: resultadoFirebird.cveError,
            nomError: resultadoFirebird.nomError,
            codigoMovimiento,
            periodo: periodoVigente,
          },
        };
      } catch (error: unknown) {
        try {
          await transaction.rollback();
        } catch {
          logger.warn({ ...logContext }, 'Falló el rollback de la aprobación');
        }
        throw error;
      }
    } catch (error: unknown) {
      if (error instanceof AsignacionNotFoundError ||
          error instanceof AsignacionValidationError ||
          error instanceof AsignacionConflictError || error instanceof AsignacionCredencialOrganicaError) {
        throw error;
      }
      if (error instanceof AsignacionCommandError) {
        logger.error({ ...logContext, error: error.message }, 'Error al aprobar movimiento CS');
        throw error;
      }
      logger.error(
        { ...logContext, error: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined },
        'Error inesperado al aprobar movimiento CS',
      );
      throw new AsignacionCommandError('Error al aprobar el movimiento de asignación', {
        originalError: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async rechazar(input: AprobarMovimientoInput): Promise<{ movimientoId: number; estatus: 'C' }> {
    this.validarMovimientoId(input.movimientoId);

    try {
      const movimientoRow = await this.cargarPendiente(input.movimientoId);
      const detalle = movimientoRow.detalle;
      if (!detalle) {
        throw new AsignacionConflictError('El movimiento no tiene detalle laboral asociado.');
      }
      if (detalle.internoSnapshot === null || detalle.internoSnapshot <= 0) {
        throw new AsignacionConflictError('El detalle del movimiento no tiene interno snapshot.');
      }
      if (!detalle.claveOrganica0 || !detalle.claveOrganica1) {
        throw new AsignacionConflictError('El detalle del movimiento no tiene orgánica 0/1.');
      }
      if (
        detalle.sueldoNuevo === null || !Number.isFinite(detalle.sueldoNuevo) || detalle.sueldoNuevo <= 0 ||
        detalle.porcentajeNuevo === null || !Number.isFinite(detalle.porcentajeNuevo) ||
        detalle.porcentajeNuevo <= 0 || detalle.porcentajeNuevo > 100
      ) {
        throw new AsignacionConflictError('El detalle del movimiento no tiene valores válidos para comparar.');
      }

      // B1: la base objetivo es un cálculo puro del detalle; la comparación
      // contra Firebird ocurre DENTRO de la transacción (O1).
      const baseObjetivo = resolverSueldoFirebirdCategoriaPuesto(
        'CS',
        detalle.sueldoNuevo,
        detalle.porcentajeNuevo,
      );

      const pool = await getPool();
      const transaction = pool.transaction();
      await transaction.begin();
      try {
        // O1: bloquear el movimiento y validar tipo/estatus dentro de la
        // transacción para serializar aprobar/rechazar (sin carrera).
        const estado = await transaction.request()
          .input('movimientoId', sql.Int, input.movimientoId)
          .query(`
            SELECT tipoMovimientoId, estatus
            FROM afi.Movimiento WITH (UPDLOCK, HOLDLOCK, ROWLOCK)
            WHERE id = @movimientoId
          `);
        const filaEstado = estado.recordset[0];
        if (!filaEstado) {
          throw new AsignacionNotFoundError(`movimiento=${input.movimientoId}`);
        }
        if (Number(filaEstado.tipoMovimientoId) !== MOVIMIENTO_TIPO.CAMBIO_SUELDO) {
          throw new AsignacionConflictError('El movimiento no es de cambio de sueldo (tipo 5).');
        }
        if (String(filaEstado.estatus ?? '').trim() !== 'A') {
          throw new AsignacionConflictError('El movimiento ya no está pendiente de aprobación.');
        }

        // O1: la consulta de ORG_PERSONAL ocurre dentro de la transacción, con
        // el movimiento ya bloqueado; no se reutiliza ninguna lectura previa.
        const firebirdActual = await this.asignacionesFirebirdService.getOrgPersonalActual(
          detalle.internoSnapshot,
          normalizarOrganica(detalle.claveOrganica0),
          normalizarOrganica(detalle.claveOrganica1),
        );
        if (firebirdActual && numerosIguen(firebirdActual.sueldo, baseObjetivo)) {
          throw new AsignacionConflictError(
            'El movimiento ya fue aplicado en Firebird: no puede rechazarse.',
            { movimientoId: input.movimientoId, baseObjetivo, baseFirebird: firebirdActual.sueldo },
          );
        }

        const resultado = await transaction.request()
          .input('movimientoId', sql.Int, input.movimientoId)
          .input('tipoMovimientoId', sql.Int, MOVIMIENTO_TIPO.CAMBIO_SUELDO)
          .query(`
            UPDATE afi.Movimiento
            SET estatus = 'C'
            WHERE id = @movimientoId
              AND tipoMovimientoId = @tipoMovimientoId
              AND estatus = 'A';
            SELECT @@ROWCOUNT AS afectadas;
          `);
        const afectadas = Number(
          resultado.recordset[0]?.afectadas ?? resultado.rowsAffected[0] ?? 0
        );
        if (afectadas !== 1) {
          throw new AsignacionConflictError('El movimiento ya no está pendiente de aprobación.');
        }

        // Marcar el histórico PENDIENTE como RECHAZADA (la vigente no cambia).
        // M1: limpiar las banderas de sesión también al inicio del flujo.
        await this.asignacionesRepo.setVigenteSkipHistorico(transaction, false);
        await this.asignacionesRepo.setHistoricoAllowApply(transaction, false);
        await this.asignacionesRepo.setHistoricoAllowApply(transaction, true);
        try {
          const marcadas = await this.asignacionesRepo.marcarHistoricoRechazada(transaction, input.movimientoId);
          if (marcadas === 0) {
            logger.warn(
              { movimientoId: input.movimientoId },
              'No se marcó ningún histórico PENDIENTE como RECHAZADA; el movimiento se rechazó igualmente',
            );
          }
        } finally {
          await this.asignacionesRepo.setHistoricoAllowApply(transaction, false);
        }

        await transaction.commit();
      } catch (error: unknown) {
        try {
          await transaction.rollback();
        } catch {
          logger.warn({ movimientoId: input.movimientoId }, 'Falló el rollback del rechazo');
        }
        throw error;
      }

      return { movimientoId: input.movimientoId, estatus: 'C' };
    } catch (error: unknown) {
      if (error instanceof AsignacionNotFoundError ||
          error instanceof AsignacionValidationError ||
          error instanceof AsignacionConflictError || error instanceof AsignacionCredencialOrganicaError) {
        throw error;
      }
      throw new AsignacionCommandError('Error al rechazar el movimiento de asignación', {
        originalError: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private validarMovimientoId(movimientoId: number): void {
    if (!Number.isInteger(movimientoId) || movimientoId <= 0) {
      throw new AsignacionValidationError('movimientoId', 'Debe ser un entero positivo');
    }
  }

  private async validarCategoriaDestino(detalle: MovimientoConDetalle['detalle']): Promise<void> {
    if (!detalle || detalle.categoriaPuestoOrgIdNuevo === null) {
      throw new AsignacionConflictError('El detalle del movimiento no tiene categoría destino.');
    }
    const categoria = await this.asignacionesRepo.findCategoriaById(
      detalle.categoriaPuestoOrgIdNuevo,
    ) as CategoriaConOrg | null;
    if (!categoria) {
      throw new AsignacionConflictError('La categoría destino del movimiento ya no existe.', {
        categoriaPuestoOrgId: detalle.categoriaPuestoOrgIdNuevo,
      });
    }
    if (categoria.categoriaPuestoCatalogoId === null) {
      throw new AsignacionConflictError('La categoría destino no pertenece a un catálogo versionado.');
    }
    if (categoria.catalogoActivo !== true) {
      throw new AsignacionConflictError('La categoría destino pertenece a un catálogo cerrado.');
    }
    const fecha = new Date(`${detalle.fechaEfectiva}T00:00:00Z`);
    const inicio = new Date(`${categoria.vigenciaInicio}T00:00:00Z`);
    const fin = categoria.vigenciaFin ? new Date(`${categoria.vigenciaFin}T00:00:00Z`) : null;
    if (Number.isNaN(fecha.getTime()) || Number.isNaN(inicio.getTime())) {
      throw new AsignacionConflictError('No se pudo validar la vigencia de la categoría destino.');
    }
    if (inicio > fecha || (fin && fin < fecha)) {
      throw new AsignacionConflictError(
        `La categoría destino no está vigente en la fecha efectiva ${detalle.fechaEfectiva}.`,
        { vigenciaInicio: categoria.vigenciaInicio, vigenciaFin: categoria.vigenciaFin },
      );
    }
    const orgCoincide =
      textosIguen(categoria.org0, detalle.claveOrganica0) &&
      textosIguen(categoria.org1, detalle.claveOrganica1) &&
      textosIguen(categoria.org2, detalle.claveOrganica2) &&
      textosIguen(categoria.org3, detalle.claveOrganica3);
    if (!orgCoincide) {
      throw new AsignacionConflictError(
        'La categoría destino ya no coincide con la orgánica exacta del movimiento.',
        {
          categoria: [categoria.org0, categoria.org1, categoria.org2, categoria.org3],
          detalle: [
            detalle.claveOrganica0,
            detalle.claveOrganica1,
            detalle.claveOrganica2,
            detalle.claveOrganica3,
          ],
        },
      );
    }
  }

  /**
   * O2: UPDATE de afi.AfiliadoOrgVigente con el snapshot objetivo del detalle,
   * con contexto de trigger y exigencia de @@ROWCOUNT = 1. Se usa en la
   * aplicación normal y en la reconciliación de la ruta idempotente (sin llamar
   * a Firebird de nuevo). El trigger de la vigente se omite para no duplicar el
   * histórico; después se marca EFECTIVA la fila PENDIENTE del movimiento.
   */
  private async actualizarVigenteDesdeDetalle(
    transaction: Transaction,
    afiliadoOrg: AfiliadoOrgBasico,
    detalle: NonNullable<MovimientoConDetalle['detalle']>,
    bcFinal: 'B' | 'C',
    fechaEfectiva: Date,
    motivo: string,
    actor: string,
    movimientoId: number,
  ): Promise<void> {
    if (detalle.categoriaPuestoOrgIdNuevo === null || detalle.sueldoNuevo === null || detalle.porcentajeNuevo === null) {
      throw new AsignacionConflictError(
        'El detalle del movimiento no tiene el snapshot objetivo completo para aplicar la relación vigente.',
      );
    }

    await this.asignacionesRepo.setCategoriaPuestoContext(transaction, {
      fechaEfectiva,
      motivo,
      actor,
      operacionUuid: randomUUID(),
    });

    // M1: las banderas viajan en la conexión del pool; se limpian al inicio y
    // en el finally, no solo al final.
    await this.asignacionesRepo.setVigenteSkipHistorico(transaction, false);
    await this.asignacionesRepo.setHistoricoAllowApply(transaction, false);

    let afectadas = 0;
    try {
      await this.asignacionesRepo.setVigenteSkipHistorico(transaction, true);
      try {
        afectadas = await this.asignacionesRepo.updateVigenteCategoria(transaction, {
          afiliadoOrgVigenteId: afiliadoOrg.afiliadoOrgVigenteId,
          categoriaPuestoOrgId: detalle.categoriaPuestoOrgIdNuevo,
          sueldoBrutoMensual: detalle.sueldoNuevo,
          porcentaje: detalle.porcentajeNuevo,
          bc: bcFinal,
          actor,
          esperado: {
            categoriaPuestoOrgId: detalle.categoriaPuestoOrgIdAnterior,
            sueldoBrutoMensual: detalle.sueldoAnterior,
            porcentaje: detalle.porcentajeAnterior,
            bc: detalle.bcAnterior,
          },
        });
      } finally {
        await this.asignacionesRepo.setVigenteSkipHistorico(transaction, false);
      }
    } catch (error: unknown) {
      if (esErrorTriggerCategoria(error)) {
        throw new AsignacionConflictError(
          'El trigger de categoría rechazó la aprobación: la categoría no está activa, no está vigente o no coincide con la orgánica exacta.',
          { originalError: error instanceof Error ? error.message : String(error) },
        );
      }
      throw error;
    } finally {
      await this.clearCategoriaPuestoContextSeguro(transaction);
    }

    if (afectadas !== 1) {
      throw new AsignacionConflictError(
        'La relación vigente del afiliado cambió durante la aprobación; no se aplicó el movimiento.',
        {
          afiliadoOrgId: detalle.afiliadoOrgId,
          afiliadoOrgVigenteId: afiliadoOrg.afiliadoOrgVigenteId,
          afectadas,
        },
      );
    }

    await this.asignacionesRepo.setHistoricoAllowApply(transaction, true);
    try {
      const marcadas = await this.asignacionesRepo.marcarHistoricoEfectiva(transaction, movimientoId);
      if (marcadas === 0) {
        logger.warn(
          { movimientoId, afiliadoOrgVigenteId: afiliadoOrg.afiliadoOrgVigenteId },
          'No se marcó ningún histórico PENDIENTE como EFECTIVA; la relación vigente sí se actualizó',
        );
      }
    } finally {
      await this.asignacionesRepo.setHistoricoAllowApply(transaction, false);
    }
  }

  private async clearCategoriaPuestoContextSeguro(transaction: any): Promise<void> {
    try {
      await this.asignacionesRepo.clearCategoriaPuestoContext(transaction);
    } catch (error: unknown) {
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        'No se pudo limpiar el contexto de categoría de puesto',
      );
    }
  }

  private async cargarPendiente(movimientoId: number): Promise<MovimientoConDetalle> {
    const movimientoRow = await this.asignacionesRepo.findMovimientoConDetalle(movimientoId);
    if (!movimientoRow) {
      throw new AsignacionNotFoundError(`movimiento=${movimientoId}`);
    }
    if (movimientoRow.movimiento.tipoMovimientoId !== MOVIMIENTO_TIPO.CAMBIO_SUELDO) {
      throw new AsignacionConflictError('El movimiento no es de cambio de sueldo (tipo 5).');
    }
    if (movimientoRow.movimiento.estatus !== 'A') {
      throw new AsignacionConflictError('El movimiento no está pendiente de aprobación.');
    }
    return movimientoRow;
  }
}
