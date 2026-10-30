import { getPool, sql } from '../../../../db/mssql.js';
import { AsignacionesRepository } from '../../infrastructure/persistence/AsignacionesRepository.js';
import { AsignacionesFirebirdService } from '../../infrastructure/firebird/AsignacionesFirebirdService.js';
import {
  AsignarCategoriaInput,
  AsignarResultado,
  CategoriaAsignada,
  DiferenciaCampo,
  EntradaHistorico
} from '../../domain/entities/Asignacion.js';
import {
  AsignacionValidationError,
  AsignacionNotFoundError,
  AsignacionConflictError,
  AsignacionCommandError
} from '../../domain/errors.js';
import {
  MOVIMIENTO_TIPO,
  parsePeriodoMovimiento,
  validarFechaMovimientoPeriodo
} from '../../../afiliado/domain/services/MovimientoFechaPolicy.js';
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

    // Validaciones de periodo/fecha: los errores de politica se traducen a 400
    let quincena: number;
    let anio: number;
    try {
      ({ quincena, anio } = parsePeriodoMovimiento(input.periodo));
      validarFechaMovimientoPeriodo(MOVIMIENTO_TIPO.CAMBIO_SUELDO, input.fechaMovimiento, anio, quincena);
    } catch (error: any) {
      throw new AsignacionValidationError(
        'periodo',
        error instanceof Error ? error.message : 'Periodo o fecha de movimiento inválidos',
      );
    }

    const logContext = {
      operation: 'asignarCategoria',
      interno: input.interno,
      org0: input.org0,
      org1: input.org1,
      categoriaPuestoOrgId: input.categoriaPuestoOrgId,
      userId: input.userId,
      userUid: input.userUid
    };
    logger.info(logContext, 'Asignando categorÃ­a de puesto');

    try {
      const org0 = input.org0.trim().padStart(2, '0');
      const org1 = input.org1.trim().padStart(2, '0');

      // 1. RelaciÃ³n activa en SQL Server (por interno o, si SQL no lo tiene, por CURP/RFC)
      const relacionRow = await this.asignacionesRepo.findRelacionActiva(
        input.interno,
        org0,
        org1,
        input.curp ?? null,
        input.rfc ?? null
      );
      if (!relacionRow) {
        throw new AsignacionNotFoundError(`interno=${input.interno} ${org0}/${org1}`);
      }
      const relacion = relacionRow.relacion;
      const categoriaAnterior = relacionRow.categoria;
      const resolucion: 'INTERNO' | 'CURP_RFC' = relacion.interno === input.interno ? 'INTERNO' : 'CURP_RFC';
      const internoSincronizado = relacion.interno === null;

      // 2. CategorÃ­a destino: debe ser versionada, de catÃ¡logo activo y vigente
      const categoriaNueva = (await this.asignacionesRepo.findCategoriaById(input.categoriaPuestoOrgId)) as CategoriaConOrg | null;
      if (!categoriaNueva) {
        throw new AsignacionNotFoundError(`categoria=${input.categoriaPuestoOrgId}`);
      }
      if (categoriaNueva.categoriaPuestoCatalogoId === null) {
        throw new AsignacionConflictError(
          'La categorÃ­a destino no pertenece a un catÃ¡logo versionado y no puede asignarse.',
          { categoriaPuestoOrgId: categoriaNueva.categoriaPuestoOrgId },
        );
      }
      if (categoriaNueva.catalogoActivo !== true) {
        throw new AsignacionConflictError(
          'La categorÃ­a destino pertenece a un catÃ¡logo cerrado.',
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
          `La categorÃ­a no estÃ¡ vigente en la fecha ${input.fechaMovimiento}.`,
          { vigenciaInicio: categoriaNueva.vigenciaInicio, vigenciaFin: categoriaNueva.vigenciaFin },
        );
      }

      // 3. OrgÃ¡nica exacta (trigger tambiÃ©n la exige)
      const orgMatch =
        categoriaNueva.org0 === relacion.claveOrganica0 &&
        categoriaNueva.org1 === relacion.claveOrganica1 &&
        categoriaNueva.org2 === relacion.claveOrganica2 &&
        categoriaNueva.org3 === relacion.claveOrganica3;
      if (!orgMatch) {
        throw new AsignacionConflictError(
          'La categorÃ­a no pertenece a la orgÃ¡nica exacta del afiliado.',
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
      const nuevoBc = categoriaNueva.baseConfianza ?? relacion.bc;

      // 5. Estado actual en Firebird y decisiÃ³n de cambio
      const orgPersonal = await this.asignacionesFirebirdService.getOrgPersonalActual(input.interno, org0, org1);
      if (!orgPersonal) {
        throw new AsignacionConflictError(
          `No existe registro activo en Firebird ORG_PERSONAL para el interno ${input.interno} en ${org0}/${org1}.`,
          { interno: input.interno },
        );
      }

      const candidatos: DiferenciaCampo[] = [
        { campo: 'sueldo', sql: nuevoSueldo, firebird: orgPersonal.sueldo },
        { campo: 'porcentaje', sql: nuevoPorcentaje, firebird: orgPersonal.porcentaje },
        { campo: 'bc', sql: nuevoBc, firebird: orgPersonal.bc },
      ];
      const diferencias = candidatos.filter((d) =>
        d.campo === 'bc'
          ? !textosIguen(d.sql as string | null, d.firebird as string | null)
          : !numerosIguen(d.sql as number | null, d.firebird as number | null)
      );
      const firebirdCambio = diferencias.length > 0;

      const categoriaCambio = categoriaAnterior === null
        || categoriaAnterior.categoriaPuestoOrgId !== categoriaNueva.categoriaPuestoOrgId;
      const sueldoCambio = !numerosIguen(relacion.sueldo, nuevoSueldo);
      const subtipo: 'CATEGORIA' | 'SUELDO' | 'CATEGORIA_SUELDO' =
        categoriaCambio && sueldoCambio ? 'CATEGORIA_SUELDO' : categoriaCambio ? 'CATEGORIA' : 'SUELDO';

      if (!categoriaCambio && !sueldoCambio &&
          textosIguen(relacion.porcentaje === null ? null : String(relacion.porcentaje), nuevoPorcentaje === null ? null : String(nuevoPorcentaje)) &&
          textosIguen(relacion.bc, nuevoBc)) {
        throw new AsignacionConflictError(
          'La asignaciÃ³n no genera ningÃºn cambio respecto a los datos actuales.',
          { categoriaPuestoOrgId: categoriaNueva.categoriaPuestoOrgId },
        );
      }

      // 6. Ventana de captura: solo aplica cuando se captura un movimiento CS
      //    (si todo es igual, solo se asocia en SQL Server y no hay captura).
      const pool = await getPool();
      if (firebirdCambio) {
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
      }

      // 7. TransacciÃ³n
      const transaction = pool.transaction();
      await transaction.begin();
      try {
        await validarMovimientoAntesDeTxt({
          executor: transaction,
          anio,
          quincena,
          organica0: relacion.claveOrganica0,
          organica1: relacion.claveOrganica1,
          organica2: relacion.claveOrganica2,
          organica3: relacion.claveOrganica3,
        });

        if (firebirdCambio) {
          await validarMovimientoUnicoEnPeriodo({
            executor: transaction,
            interno: input.interno,
            quincena,
            anio,
          });
        }

        const actor = input.userUid
          ?? (input.userId != null ? String(input.userId) : null)
          ?? 'ASIGNACION_ADMIN';
        const motivoTrigger = `ASIGNACION_PUESTO: ${input.motivo}`.slice(0, 500);

        await transaction.request()
          .input('afiliadoOrgId', sql.BigInt, relacion.afiliadoOrgId)
          .input('afiliadoId', sql.Int, relacion.afiliadoId)
          .input('internoFirebird', sql.Int, input.interno)
          .input('sincronizarInterno', sql.Bit, internoSincronizado ? 1 : 0)
          .input('categoriaPuestoOrgId', sql.BigInt, categoriaNueva.categoriaPuestoOrgId)
          .input('sueldo', sql.Decimal(18, 2), nuevoSueldo)
          .input('porcentaje', sql.Decimal(9, 4), nuevoPorcentaje)
          .input('bc', sql.VarChar(30), nuevoBc)
          .input('fechaEfectiva', sql.Date, fechaEfectiva)
          .input('motivo', sql.NVarChar(500), motivoTrigger)
          .input('actor', sql.NVarChar(100), actor)
          .query(`
            EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = @fechaEfectiva;
            EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = @motivo;
            EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = @actor;

            -- El interno de Firebird es la fuente de verdad: si SQL no lo tenia, se sincroniza
            IF @sincronizarInterno = 1
            BEGIN
              UPDATE afi.AfiliadoOrg SET interno = @internoFirebird WHERE id = @afiliadoOrgId;
              UPDATE afi.Afiliado SET interno = @internoFirebird
              WHERE id = @afiliadoId AND interno IS NULL;
            END

            UPDATE afi.AfiliadoOrg
            SET CategoriaPuestoOrgId = @categoriaPuestoOrgId,
                sueldo = @sueldo,
                porcentaje = @porcentaje,
                bc = @bc
            WHERE id = @afiliadoOrgId;

            EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = NULL;
            EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = NULL;
            EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = NULL;
          `);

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

        let movimiento: AsignarResultado['movimiento'] = null;
        let detalleId: number | null = null;

        if (firebirdCambio) {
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
          detalleId = Number(detalleResult.recordset[0]?.MovimientoLaboralDetalleId ?? 0) || null;

          movimiento = {
            id: Number(mov.id),
            quincenaId: mov.quincenaId,
            tipoMovimientoId: mov.tipoMovimientoId,
            fechaMovimiento: mov.fechaMovimiento ? mov.fechaMovimiento.toISOString().split('T')[0] : input.fechaMovimiento,
            estatus: mov.estatus ?? null,
          };
        }

        await transaction.commit();

        logger.info({
          ...logContext,
          firebirdCambio,
          movimientoId: movimiento?.id ?? null,
          detalleId,
          subtipo,
        }, 'CategorÃ­a asignada exitosamente');

        return {
          afiliadoOrg: {
            ...relacion,
            interno: input.interno,
            sueldo: nuevoSueldo,
            porcentaje: nuevoPorcentaje,
            bc: nuevoBc,
          },
          resolucion,
          internoSincronizado,
          categoriaAnterior,
          categoriaNueva,
          historicoGenerado,
          movimiento,
          firebirdCambio,
          diferencias,
          detalle: detalleId,
        };
      } catch (error: any) {
        await transaction.rollback();
        throw error;
      }
    } catch (error: any) {
      if (error instanceof AsignacionNotFoundError ||
          error instanceof AsignacionValidationError ||
          error instanceof AsignacionConflictError) {
        throw error;
      }
      if (error instanceof Error && error.message.startsWith('MOVIMIENTO_')) {
        throw new AsignacionValidationError('movimiento', error.message);
      }
      logger.error({ ...logContext, error: error.message, stack: error.stack }, 'Error al asignar categorÃ­a');
      throw new AsignacionCommandError('Error al asignar categorÃ­a de puesto', {
        originalError: error.message,
      });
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
      throw new AsignacionValidationError('sueldoManual', 'Debe indicar el sueldo cuando no se aplica el de la categorÃ­a');
    }
    if (!input.motivo || input.motivo.trim().length < 5) {
      throw new AsignacionValidationError('motivo', 'Debe describir el motivo (mÃ­nimo 5 caracteres)');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.fechaMovimiento)) {
      throw new AsignacionValidationError('fechaMovimiento', 'Debe tener formato YYYY-MM-DD');
    }
  }
}
