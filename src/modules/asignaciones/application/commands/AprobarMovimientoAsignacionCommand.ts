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
      if (!detalle.fechaEfectiva) {
        throw new AsignacionConflictError('El detalle del movimiento no tiene fecha efectiva.');
      }

      // La categoría destino se revalida al autorizar; la aplicación real a
      // Firebird ocurre después, en el flujo de quincena.
      await this.validarCategoriaDestino(detalle);

      const actor = input.userUid
        ?? (input.userId != null ? String(input.userId) : null)
        ?? 'ASIGNACION_ADMIN';

      const pool = await getPool();
      const transaction = pool.transaction();
      await transaction.begin();
      try {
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

        const historico = await this.asignacionesRepo.findHistoricoPendientePorMovimiento(
          transaction,
          input.movimientoId,
        );
        if (!historico) {
          throw new AsignacionConflictError(
            'No existe un histórico de categoría asociado al movimiento.',
          );
        }

        const resultadoBase: AprobarMovimientoResultado = {
          movimientoId: input.movimientoId,
          afiliadoOrgId: detalle.afiliadoOrgId,
          categoriaPuestoOrgId: detalle.categoriaPuestoOrgIdNuevo,
          sueldo: detalle.sueldoNuevo,
          porcentaje: detalle.porcentajeNuevo,
          bc: detalle.bcNuevo,
          fechaEfectiva: detalle.fechaEfectiva,
          autorizado: true,
          pendienteAplicacionQuincena: true,
          idempotente: historico.estado === 'AUTORIZADO',
        };

        if (historico.estado === 'AUTORIZADO') {
          await transaction.commit();
          logger.info({ ...logContext }, 'Movimiento CS ya estaba autorizado: no-op idempotente');
          return resultadoBase;
        }

        if (historico.estado !== 'PENDIENTE') {
          throw new AsignacionConflictError(
            `El histórico no está pendiente de autorización (estado ${historico.estado}).`,
            { estado: historico.estado },
          );
        }

        await this.asignacionesRepo.setHistoricoAllowApply(transaction, true);
        try {
          const marcadas = await this.asignacionesRepo.marcarHistoricoAutorizada(
            transaction,
            input.movimientoId,
          );
          if (marcadas !== 1) {
            throw new AsignacionConflictError('No se pudo autorizar el histórico del movimiento.');
          }
        } finally {
          await this.asignacionesRepo.setHistoricoAllowApply(transaction, false);
        }

        await transaction.commit();
        logger.info(
          { ...logContext, actor },
          'Movimiento CS autorizado; pendiente de aplicar en la quincena',
        );
        return resultadoBase;
      } catch (error: unknown) {
        try {
          await transaction.rollback();
        } catch {
          logger.warn({ ...logContext }, 'Falló el rollback de la autorización');
        }
        throw error;
      }
    } catch (error: unknown) {
      if (error instanceof AsignacionNotFoundError ||
          error instanceof AsignacionValidationError ||
          error instanceof AsignacionConflictError) {
        throw error;
      }
      logger.error(
        { ...logContext, error: error instanceof Error ? error.message : String(error) },
        'Error inesperado al autorizar el movimiento CS',
      );
      throw new AsignacionCommandError('Error al autorizar el movimiento de asignación', {
        originalError: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async rechazar(input: AprobarMovimientoInput): Promise<{ movimientoId: number; estatus: 'C' }> {
    this.validarMovimientoId(input.movimientoId);

    try {
      await this.cargarPendiente(input.movimientoId);

      const pool = await getPool();
      const transaction = pool.transaction();
      await transaction.begin();
      try {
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

        const historico = await this.asignacionesRepo.findHistoricoPendientePorMovimiento(
          transaction,
          input.movimientoId,
        );
        if (historico && historico.estado === 'EFECTIVA') {
          throw new AsignacionConflictError(
            'El movimiento ya fue aplicado en la quincena: no puede rechazarse.',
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
          resultado.recordset[0]?.afectadas ?? resultado.rowsAffected[0] ?? 0,
        );
        if (afectadas !== 1) {
          throw new AsignacionConflictError('El movimiento ya no está pendiente de aprobación.');
        }

        await this.asignacionesRepo.setVigenteSkipHistorico(transaction, false);
        await this.asignacionesRepo.setHistoricoAllowApply(transaction, true);
        try {
          const marcadas = await this.asignacionesRepo.marcarHistoricoRechazada(
            transaction,
            input.movimientoId,
          );
          if (marcadas === 0) {
            logger.warn(
              { movimientoId: input.movimientoId },
              'No se marcó histórico PENDIENTE/AUTORIZADO como RECHAZADA',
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
          error instanceof AsignacionConflictError) {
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
