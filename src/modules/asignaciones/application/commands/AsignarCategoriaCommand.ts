import { getPool, sql } from '../../../../db/mssql.js';
import { AsignacionesRepository, RelacionActivaRow } from '../../infrastructure/persistence/AsignacionesRepository.js';
import { AsignacionesFirebirdService } from '../../infrastructure/firebird/AsignacionesFirebirdService.js';
import {
  AsignarCategoriaInput,
  AsignarResultado,
  CategoriaAsignada,
  DiferenciaCampo,
  EntradaHistorico,
  PropuestaSueldo
} from '../../domain/entities/Asignacion.js';
import {
  AsignacionValidationError,
  AsignacionNotFoundError,
  AsignacionConflictError,
  AsignacionConfirmacionRequeridaError,
  AsignacionCommandError
} from '../../domain/errors.js';
import {
  MOVIMIENTO_TIPO,
  parsePeriodoMovimiento,
  validarFechaMovimientoPeriodo
} from '../../../afiliado/domain/services/MovimientoFechaPolicy.js';
import { resolverSueldoFirebirdCategoriaPuesto } from '../../../afiliado/domain/services/SueldoCategoriaPuestoPolicy.js';
import { randomUUID } from 'node:crypto';
import { AsignacionCredencialOrganicaError } from '../../domain/errors.js';
import { normalizarOrganica } from '../../domain/organica.js';
import {
  validarMovimientoUnicoEnPeriodo,
  validarMovimientoAntesDeTxt
} from '../../../afiliado/infrastructure/services/MovimientoNominaDiasLaboradosService.js';
import pino from 'pino';

const logger = pino({
  name: 'asignarCategoriaCommand',
  level: process.env.LOG_LEVEL || 'info'
});

const TOLERANCIA = 0.01;

function numerosIguen(a: number | null, b: number | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return Math.abs(a - b) <= TOLERANCIA;
}

function textosIguen(a: string | null, b: string | null): boolean {
  return String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase();
}

function fechaIsoValida(valor: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const fecha = new Date(`${valor}T00:00:00.000Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().slice(0, 10) === valor;
}

/** Los THROW de los triggers de categoría usan el rango 52xxx. */
function esErrorTriggerCategoria(error: unknown): boolean {
  const numero = Number((error as { number?: unknown })?.number);
  if (Number.isFinite(numero) && numero >= 52000 && numero <= 52999) return true;
  const mensaje = String((error as { message?: unknown })?.message ?? '').toLowerCase();
  return mensaje.includes('categoria destino no esta activa')
    || mensaje.includes('la categoria no pertenece al ambito organico exacto');
}

function resolverRelacionUnica(
  filas: RelacionActivaRow[],
  interno: number,
  org0: string,
  org1: string
): RelacionActivaRow {
  if (filas.length === 0) {
    throw new AsignacionNotFoundError(`interno=${interno} ${org0}/${org1}`);
  }
  const conCategoria = filas.filter((fila) => fila.categoria !== null);
  if (conCategoria.length > 1) {
    throw new AsignacionConflictError(
      `Existe más de una relación activa con categoría asignada para el interno ${interno} en ${org0}/${org1}.`,
      { afiliadoOrgIds: conCategoria.map((fila) => fila.relacion.afiliadoOrgId) },
    );
  }
  return conCategoria[0] ?? filas[0];
}

type CategoriaConOrg = CategoriaAsignada & {
  org0: string;
  org1: string;
  org2: string | null;
  org3: string | null;
};

export class AsignarCategoriaCommand {
  constructor(
    private asignacionesRepo: AsignacionesRepository,
    private asignacionesFirebirdService: AsignacionesFirebirdService
  ) {}

  async execute(input: AsignarCategoriaInput): Promise<AsignarResultado> {
    this.validateInput(input);

    const logContext = {
      operation: 'asignarCategoria',
      interno: input.interno,
      org0: input.org0,
      org1: input.org1,
      categoriaPuestoOrgId: input.categoriaPuestoOrgId,
      userId: input.userId,
      userUid: input.userUid
    };
    logger.info(logContext, 'Asignando categoría de puesto');

    try {
      const org0 = normalizarOrganica(input.org0);
      const org1 = normalizarOrganica(input.org1);

      // 1. Relación activa en SQL Server: solo por interno + orgánica.
      const filas = await this.asignacionesRepo.findRelacionActiva(input.interno, org0, org1);
      const relacionRow = resolverRelacionUnica(filas, input.interno, org0, org1);
      const relacion = relacionRow.relacion;
      const categoriaAnterior = relacionRow.categoria;

      // 2. Categoría destino: debe ser versionada, de catálogo activo y vigente
      const categoriaNueva = (await this.asignacionesRepo.findCategoriaById(input.categoriaPuestoOrgId)) as CategoriaConOrg | null;
      if (!categoriaNueva) {
        throw new AsignacionNotFoundError(`categoria=${input.categoriaPuestoOrgId}`);
      }
      if (categoriaNueva.categoriaPuestoCatalogoId === null) {
        throw new AsignacionConflictError(
          'La categoría destino no pertenece a un catálogo versionado y no puede asignarse.',
          { categoriaPuestoOrgId: categoriaNueva.categoriaPuestoOrgId },
        );
      }
      if (categoriaNueva.catalogoActivo !== true) {
        throw new AsignacionConflictError(
          'La categoría destino pertenece a un catálogo cerrado.',
          { categoriaPuestoOrgId: categoriaNueva.categoriaPuestoOrgId },
        );
      }
      const fechaEfectiva = new Date(`${input.fechaMovimiento}T00:00:00Z`);
      const vigenciaInicio = new Date(`${categoriaNueva.vigenciaInicio}T00:00:00Z`);
      const vigenciaFin = categoriaNueva.vigenciaFin
        ? new Date(`${categoriaNueva.vigenciaFin}T00:00:00Z`)
        : null;
      if (vigenciaInicio > fechaEfectiva || (vigenciaFin && vigenciaFin < fechaEfectiva)) {
        throw new AsignacionConflictError(
          `La categoría no está vigente en la fecha ${input.fechaMovimiento}.`,
          { vigenciaInicio: categoriaNueva.vigenciaInicio, vigenciaFin: categoriaNueva.vigenciaFin },
        );
      }

      // 3. Orgánica exacta (trigger también la exige)
      const orgMatch =
        categoriaNueva.org0 === relacion.claveOrganica0 &&
        categoriaNueva.org1 === relacion.claveOrganica1 &&
        categoriaNueva.org2 === relacion.claveOrganica2 &&
        categoriaNueva.org3 === relacion.claveOrganica3;
      if (!orgMatch) {
        throw new AsignacionConflictError(
          'La categoría no pertenece a la orgánica exacta del afiliado.',
          {
            afiliadoOrg: [
              relacion.claveOrganica0,
              relacion.claveOrganica1,
              relacion.claveOrganica2,
              relacion.claveOrganica3,
            ],
            categoria: [categoriaNueva.org0, categoriaNueva.org1, categoriaNueva.org2, categoriaNueva.org3],
          },
        );
      }

      // 4. Nuevos valores
      const nuevoSueldo = input.aplicarSueldoCategoria
        ? categoriaNueva.ingresoBrutoMensual
        : (input.sueldoManual ?? relacion.sueldo);
      if (nuevoSueldo === null || nuevoSueldo <= 0) {
        throw new AsignacionValidationError('sueldo', 'El sueldo resultante debe ser mayor a 0');
      }
      const nuevoPorcentaje = categoriaNueva.porcentaje ?? relacion.porcentaje;
      let nuevoBc = categoriaNueva.baseConfianza ?? relacion.bc;

      // 5. Estado actual en Firebird y decisión de cambio.
      // Regla 17: para AL/CS Firebird recibe la base de cotización
      // round2(bruto * porcentaje / 100); la comparación es BASE contra BASE.
      if (
        nuevoPorcentaje === null ||
        !Number.isFinite(nuevoPorcentaje) ||
        nuevoPorcentaje <= 0 ||
        nuevoPorcentaje > 100
      ) {
        throw new AsignacionConflictError(
          'El porcentaje resultante debe ser finito y estar en el rango (0, 100]; no se puede generar un movimiento CS válido.',
          { porcentaje: nuevoPorcentaje },
        );
      }

      const baseObjetivo = resolverSueldoFirebirdCategoriaPuesto(
        'CS',
        nuevoSueldo,
        nuevoPorcentaje,
      );

      const orgPersonal = await this.asignacionesFirebirdService.getOrgPersonalActual(input.interno, org0, org1);
      if (!orgPersonal) {
        throw new AsignacionConflictError(
          `No existe registro activo en Firebird ORG_PERSONAL para el interno ${input.interno} en ${org0}/${org1}.`,
          { interno: input.interno },
        );
      }

      const candidatos: DiferenciaCampo[] = [
        { campo: 'sueldo', sql: baseObjetivo, firebird: orgPersonal.sueldo },
        { campo: 'porcentaje', sql: nuevoPorcentaje, firebird: orgPersonal.porcentaje },
        { campo: 'bc', sql: nuevoBc, firebird: orgPersonal.bc },
      ];
      const diferencias = candidatos.filter((d) =>
        d.campo === 'bc'
          ? !textosIguen(d.sql as string | null, d.firebird as string | null)
          : !numerosIguen(d.sql as number | null, d.firebird as number | null)
      );

      // El movimiento CS se genera solo por diferencia de base contra base.
      const requiereMovimiento = !numerosIguen(baseObjetivo, orgPersonal.sueldo);
      if (requiereMovimiento) {
        const bcNormalizado = String(nuevoBc ?? '').trim().toUpperCase();
        if (bcNormalizado !== 'B' && bcNormalizado !== 'C') {
          throw new AsignacionConflictError(
            'La base/confianza resultante debe ser B o C para generar un movimiento CS válido.',
            { bc: nuevoBc },
          );
        }
        nuevoBc = bcNormalizado;
      }

      const categoriaCambio = categoriaAnterior === null
        || categoriaAnterior.categoriaPuestoOrgId !== categoriaNueva.categoriaPuestoOrgId;
      const sueldoCambio = !numerosIguen(relacion.sueldo, nuevoSueldo);
      const porcentajeCambio = !numerosIguen(relacion.porcentaje, nuevoPorcentaje);
      const bcCambio = !textosIguen(relacion.bc, nuevoBc);
      const subtipo: 'CATEGORIA' | 'SUELDO' | 'CATEGORIA_SUELDO' =
        categoriaCambio && sueldoCambio ? 'CATEGORIA_SUELDO' : categoriaCambio ? 'CATEGORIA' : 'SUELDO';

      // Solo es "sin cambios" cuando tampoco se requiere movimiento: si SQL ya
      // está igual pero Firebird difiere, sí debe crearse el CS.
      if (!requiereMovimiento && !categoriaCambio && !sueldoCambio && !porcentajeCambio && !bcCambio) {
        throw new AsignacionConflictError(
          'La asignación no genera ningún cambio respecto a los datos actuales.',
          { categoriaPuestoOrgId: categoriaNueva.categoriaPuestoOrgId },
        );
      }

      const propuesta: PropuestaSueldo = {
        sueldoActualFirebird: orgPersonal.sueldo,
        sueldoPropuesto: nuevoSueldo,
        porcentajePropuesto: nuevoPorcentaje,
        bcPropuesto: nuevoBc,
      };

      const actor = input.userUid
        ?? (input.userId != null ? String(input.userId) : null)
        ?? 'ASIGNACION_ADMIN';
      const motivoTrigger = `ASIGNACION_PUESTO: ${input.motivo}`.slice(0, 500);

      // 6. Periodo, fecha y ventana: solo se exigen cuando se captura un movimiento CS.
      let quincena = 0;
      let anio = 0;
      if (requiereMovimiento) {
        try {
          ({ quincena, anio } = parsePeriodoMovimiento(input.periodo));
          validarFechaMovimientoPeriodo(MOVIMIENTO_TIPO.CAMBIO_SUELDO, input.fechaMovimiento, anio, quincena);
        } catch (error: unknown) {
          throw new AsignacionValidationError(
            'periodo',
            error instanceof Error ? error.message : 'Periodo o fecha de movimiento inválidos',
          );
        }

        const pool = await getPool();
        const ventana = await pool.request().query(`
          SELECT TOP 1 id
          FROM dbo.EventoCalendario
          WHERE fecha = CONVERT(date, (SYSUTCDATETIME() AT TIME ZONE 'UTC') AT TIME ZONE 'Central Standard Time (Mexico)')
            AND tipo IN ('ALTA_BAJA_CAMBIO', 'BA_MOVIMIENTO')
        `);
        if (ventana.recordset.length === 0) {
          throw new AsignacionConflictError(
            'No existe una ventana ALTA_BAJA_CAMBIO o BA_MOVIMIENTO activa para la fecha actual; ' +
            'el cambio de sueldo no puede capturarse en este momento.',
          );
        }

        // Confirmación exigida por el servidor: evita que un cliente cree un CS
        // sin la doble aprobación de la UI.
        if (input.confirmarMovimiento !== true) {
          throw new AsignacionConfirmacionRequeridaError(
            'El cambio requiere confirmación explícita: la base de cotización propuesta difiere de Firebird. ' +
            'Envíe confirmarMovimiento=true para registrar el movimiento CS pendiente.',
            {
              propuesta,
              diferencias,
              requiereMovimiento: true,
            },
          );
        }
      }

      const pool = await getPool();
      const transaction = pool.transaction();
      await transaction.begin();
      try {
        if (requiereMovimiento) {
          // Rama con diferencia de sueldo: solo Movimiento + Detalle, sin tocar
          // AfiliadoOrg ni el histórico. El movimiento queda pendiente (estatus A).
          await validarMovimientoAntesDeTxt({
            executor: transaction,
            anio,
            quincena,
            organica0: relacion.claveOrganica0,
            organica1: relacion.claveOrganica1,
            organica2: relacion.claveOrganica2,
            organica3: relacion.claveOrganica3,
          });

          await validarMovimientoUnicoEnPeriodo({
            executor: transaction,
            interno: input.interno,
            quincena,
            anio,
          });

          const quincenaId = `${anio}-${String(quincena).padStart(2, '0')}`;
          const movResult = await transaction.request()
            .input('quincenaId', sql.VarChar(30), quincenaId)
            .input('tipoMovimientoId', sql.Int, MOVIMIENTO_TIPO.CAMBIO_SUELDO)
            .input('afiliadoId', sql.Int, relacion.afiliadoId)
            .input('fechaMovimiento', sql.Date, fechaEfectiva)
            .input('observaciones', sql.NVarChar(1024), input.motivo)
            .input('folio', sql.VarChar(100), relacion.folio != null ? String(relacion.folio) : '')
            .input('estatus', sql.VarChar(30), 'A')
            .input('creadoPor', sql.Int, input.userId)
            .input('creadoPorUid', sql.UniqueIdentifier, input.userUid)
            .query(`
              DECLARE @movimiento TABLE (id INT);
              INSERT INTO afi.Movimiento (
                quincenaId, tipoMovimientoId, afiliadoId, fecha, fechaMovimiento,
                observaciones, folio, estatus, creadoPor, creadoPorUid
              )
              OUTPUT INSERTED.id INTO @movimiento (id)
              VALUES (
                @quincenaId, @tipoMovimientoId, @afiliadoId, NULL, @fechaMovimiento,
                @observaciones, @folio, @estatus, @creadoPor, @creadoPorUid
              );
              SELECT m.* FROM afi.Movimiento m INNER JOIN @movimiento x ON x.id = m.id;
            `);

          const mov = movResult.recordset[0];
          // m9: validar la fila del OUTPUT antes de usarla; sin fila no hay id
          // de movimiento y el detalle quedaría huérfano.
          if (!mov || mov.id === null || mov.id === undefined) {
            throw new AsignacionCommandError(
              'No se pudo recuperar el movimiento CS insertado (OUTPUT vacío); se cancela la asignación.',
              { quincenaId },
            );
          }

          const detalleResult = await transaction.request()
            .input('movimientoId', sql.Int, mov.id)
            .input('afiliadoId', sql.Int, relacion.afiliadoId)
            .input('afiliadoOrgId', sql.BigInt, relacion.afiliadoOrgId)
            .input('tipoMovimientoId', sql.Int, MOVIMIENTO_TIPO.CAMBIO_SUELDO)
            .input('subtipoCambio', sql.VarChar(20), subtipo)
            .input('org0', sql.VarChar(30), relacion.claveOrganica0)
            .input('org1', sql.VarChar(30), relacion.claveOrganica1)
            .input('org2', sql.VarChar(30), relacion.claveOrganica2)
            .input('org3', sql.VarChar(30), relacion.claveOrganica3)
            .input('interno', sql.Int, input.interno)
            .input('catAnterior', sql.BigInt, categoriaAnterior?.categoriaPuestoOrgId ?? null)
            .input('catNueva', sql.BigInt, categoriaNueva.categoriaPuestoOrgId)
            .input('sueldoAnterior', sql.Decimal(18, 2), relacion.sueldo)
            .input('sueldoNuevo', sql.Decimal(18, 2), nuevoSueldo)
            .input('otrasPrestaciones', sql.Decimal(18, 2), relacion.otrasPrestaciones)
            .input('quinquenios', sql.Decimal(18, 2), relacion.quinquenios)
            .input('porcentajeAnterior', sql.Decimal(9, 4), relacion.porcentaje)
            .input('porcentajeNuevo', sql.Decimal(9, 4), nuevoPorcentaje)
            .input('bcAnterior', sql.VarChar(30), relacion.bc)
            .input('bcNuevo', sql.VarChar(30), nuevoBc)
            .input('fechaEfectiva', sql.Date, fechaEfectiva)
            .query(`
              DECLARE @detalle TABLE (id BIGINT);
              INSERT INTO afi.MovimientoLaboralDetalle (
                MovimientoId, AfiliadoId, AfiliadoOrgId, TipoMovimientoId, SubtipoCambio,
                ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3,
                InternoSnapshot, CategoriaPuestoOrgIdAnterior, CategoriaPuestoOrgIdNuevo,
                SueldoAnterior, SueldoNuevo, OtrasPrestaciones, Quinquenios,
                PorcentajeAnterior, PorcentajeNuevo, BcAnterior, BcNuevo, FechaEfectiva
              )
              OUTPUT INSERTED.MovimientoLaboralDetalleId INTO @detalle (id)
              VALUES (
                @movimientoId, @afiliadoId, @afiliadoOrgId, @tipoMovimientoId, @subtipoCambio,
                @org0, @org1, @org2, @org3,
                @interno, @catAnterior, @catNueva,
                @sueldoAnterior, @sueldoNuevo, @otrasPrestaciones, @quinquenios,
                @porcentajeAnterior, @porcentajeNuevo, @bcAnterior, @bcNuevo, @fechaEfectiva
              );
              SELECT id FROM @detalle;
            `);
          const detalleId = Number(detalleResult.recordset[0]?.id ?? 0) || null;

          const movimiento = {
            id: Number(mov.id),
            quincenaId: mov.quincenaId ?? null,
            tipoMovimientoId: Number(mov.tipoMovimientoId),
            fechaMovimiento: mov.fechaMovimiento ? mov.fechaMovimiento.toISOString().split('T')[0] : input.fechaMovimiento,
            estatus: mov.estatus ?? null,
          };

          await transaction.commit();

          logger.info({
            ...logContext,
            requiereMovimiento,
            movimientoId: movimiento.id,
            detalleId,
            subtipo,
          }, 'Categoría asignada: movimiento CS pendiente de aprobación');

          return {
            afiliadoOrg: relacion,
            categoriaAnterior,
            categoriaNueva,
            historicoGenerado: null,
            movimiento,
            requiereMovimiento: true,
            pendienteAprobacion: true,
            propuesta,
            diferencias,
            detalle: detalleId,
          };
        }

        // Rama sin diferencia de base: actualiza AfiliadoOrg y el trigger escribe
        // el histórico solo si cambió la categoría. No se validan ventana, TXT ni
        // unicidad de movimiento.
        await this.asignacionesRepo.setCategoriaPuestoContext(transaction, {
          fechaEfectiva,
          motivo: motivoTrigger,
          actor,
          operacionUuid: randomUUID(),
        });
        try {
          // UPDATE en request separado para que @@ROWCOUNT corresponda solo al
          // propio UPDATE y no a los EXEC de contexto.
          const actualizacion = await transaction.request()
            .input('afiliadoOrgId', sql.BigInt, relacion.afiliadoOrgId)
            .input('categoriaPuestoOrgId', sql.BigInt, categoriaNueva.categoriaPuestoOrgId)
            .input('sueldo', sql.Decimal(18, 2), nuevoSueldo)
            .input('porcentaje', sql.Decimal(9, 4), nuevoPorcentaje)
            .input('bc', sql.VarChar(30), nuevoBc)
            .query(`
              UPDATE afi.AfiliadoOrg
              SET CategoriaPuestoOrgId = @categoriaPuestoOrgId,
                  sueldo = @sueldo,
                  porcentaje = @porcentaje,
                  bc = @bc
              WHERE id = @afiliadoOrgId
                AND activo = 1;
              SELECT @@ROWCOUNT AS afectadas;
            `);
          const afectadas = Number(
            actualizacion.recordset[0]?.afectadas ?? actualizacion.rowsAffected[0] ?? 0
          );
          if (afectadas !== 1) {
            throw new AsignacionConflictError(
              'La relación del afiliado cambió durante la asignación; no se actualizó AfiliadoOrg.',
              { afiliadoOrgId: relacion.afiliadoOrgId, afectadas },
            );
          }
        } catch (error: unknown) {
          if (error instanceof AsignacionConflictError) throw error;
          if (esErrorTriggerCategoria(error)) {
            throw new AsignacionConflictError(
              'El trigger de categoría rechazó la actualización: la categoría no está activa, no está vigente o no coincide con la orgánica exacta.',
              { originalError: error instanceof Error ? error.message : String(error) },
            );
          }
          throw error;
        } finally {
          await this.clearCategoriaPuestoContextSeguro(transaction);
        }

        let historicoGenerado: EntradaHistorico | null = null;
        if (categoriaCambio) {
          const hist = await transaction.request()
            .input('afiliadoOrgId', sql.BigInt, relacion.afiliadoOrgId)
            .query(`
              SELECT TOP 1
                h.AfiliadoOrgCategoriaHistoricoId, h.FechaEfectiva, h.Motivo, h.CreatedBy, h.CreatedAt,
                ca.Categoria AS CategoriaAnterior, cn.Categoria AS CategoriaNueva
              FROM afi.AfiliadoOrgCategoriaHistorico h
              LEFT JOIN afi.CategoriaPuestoOrg ca ON ca.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdAnterior
              LEFT JOIN afi.CategoriaPuestoOrg cn ON cn.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdNuevo
              WHERE h.AfiliadoOrgId = @afiliadoOrgId
              ORDER BY h.AfiliadoOrgCategoriaHistoricoId DESC
            `);
          const h = hist.recordset[0];
          if (h) {
            historicoGenerado = {
              afiliadoOrgCategoriaHistoricoId: Number(h.AfiliadoOrgCategoriaHistoricoId),
              fechaEfectiva: h.FechaEfectiva ? h.FechaEfectiva.toISOString().split('T')[0] : '',
              categoriaAnterior: h.CategoriaAnterior ?? null,
              categoriaNueva: h.CategoriaNueva ?? null,
              motivo: h.Motivo,
              createdBy: h.CreatedBy,
              createdAt: h.CreatedAt ? h.CreatedAt.toISOString() : '',
            };
          }
        }

        await transaction.commit();

        logger.info({
          ...logContext,
          requiereMovimiento: false,
          historicoGenerado: historicoGenerado?.afiliadoOrgCategoriaHistoricoId ?? null,
          subtipo,
        }, 'Categoría asignada: solo actualización en SQL Server');

        return {
          afiliadoOrg: {
            ...relacion,
            interno: input.interno,
            sueldo: nuevoSueldo,
            porcentaje: nuevoPorcentaje,
            bc: nuevoBc,
          },
          categoriaAnterior,
          categoriaNueva,
          historicoGenerado,
          movimiento: null,
          requiereMovimiento: false,
          pendienteAprobacion: false,
          propuesta,
          diferencias,
          detalle: null,
        };
      } catch (error: unknown) {
        try {
          await transaction.rollback();
        } catch {
          // Se conserva y relanza el error original; el rollback fallido se registra.
          logger.warn({ ...logContext }, 'Falló el rollback de la transacción de asignación');
        }
        throw error;
      }
    } catch (error: any) {
      if (error instanceof AsignacionNotFoundError ||
          error instanceof AsignacionValidationError ||
          error instanceof AsignacionConflictError || error instanceof AsignacionCredencialOrganicaError) {
        throw error;
      }
      if (error instanceof Error && error.message.startsWith('MOVIMIENTO_')) {
        throw new AsignacionValidationError('movimiento', error.message);
      }
      logger.error({ ...logContext, error: error.message, stack: error.stack }, 'Error al asignar categoría');
      throw new AsignacionCommandError('Error al asignar categoría de puesto', {
        originalError: error.message,
      });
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

  private validateInput(input: AsignarCategoriaInput): void {
    if (!Number.isInteger(input.interno) || input.interno <= 0) {
      throw new AsignacionValidationError('interno', 'Debe ser un entero positivo');
    }
    if (!input.org0 || !input.org1) {
      throw new AsignacionValidationError('organica', 'org0 y org1 son requeridos');
    }
    if (!Number.isInteger(input.categoriaPuestoOrgId) || input.categoriaPuestoOrgId <= 0) {
      throw new AsignacionValidationError('categoriaPuestoOrgId', 'Debe ser un entero positivo');
    }
    if (typeof input.aplicarSueldoCategoria !== 'boolean') {
      throw new AsignacionValidationError('aplicarSueldoCategoria', 'Debe ser booleano');
    }
    if (!input.aplicarSueldoCategoria && (input.sueldoManual === undefined || input.sueldoManual === null || input.sueldoManual <= 0)) {
      throw new AsignacionValidationError('sueldoManual', 'Debe indicar el sueldo cuando no se aplica el de la categoría');
    }
    if (!input.motivo || input.motivo.trim().length < 5) {
      throw new AsignacionValidationError('motivo', 'Debe describir el motivo (mínimo 5 caracteres)');
    }
    if (!fechaIsoValida(input.fechaMovimiento)) {
      throw new AsignacionValidationError(
        'fechaMovimiento',
        'Debe ser una fecha real con formato YYYY-MM-DD',
      );
    }
  }
}
