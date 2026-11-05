import { randomUUID } from 'node:crypto';
import { connectDatabase, sql } from '../../../../db/mssql.js';
import { executeSafeQuery } from '../../../../db/firebird.js';
import { CatalogoPuestoRepository } from '../../infrastructure/persistence/CatalogoPuestoRepository.js';
import {
  CatalogoPuestoConflictError,
  CatalogoPuestoNotFoundError,
  CatalogoPuestoValidationError
} from '../../domain/errors.js';
import { DecisionLote, FilaLote, PreviewLote } from '../../domain/entities/CatalogoPuesto.js';
import {
  MOVIMIENTO_TIPO,
  parsePeriodoMovimiento,
  validarFechaMovimientoPeriodo
} from '../../../afiliado/domain/services/MovimientoFechaPolicy.js';
import {
  validarMovimientoUnicoEnPeriodo,
  validarMovimientoAntesDeTxt
} from '../../../afiliado/infrastructure/services/MovimientoNominaDiasLaboradosService.js';

function numerosIguales(a: number | null, b: number | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return Math.abs(a - b) <= 0.01;
}

function textosIguales(a: string | null, b: string | null): boolean {
  return String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase();
}

export class LoteCambiosService {
  constructor(private catalogoPuestoRepo: CatalogoPuestoRepository) {}

  async obtenerLote(catalogoId: number): Promise<FilaLote[]> {
    const catalogo = await this.catalogoPuestoRepo.findCatalogoById(catalogoId);
    if (!catalogo) {
      throw new CatalogoPuestoNotFoundError(catalogoId);
    }

    const pool = await connectDatabase();
    const result = await pool.request()
      .input('id', sql.BigInt, catalogoId)
      .query(`
          SELECT
            v.AfiliadoOrgVigenteId,
            v.AfiliadoOrgIdOrigen AS AfiliadoOrgId,
            v.AfiliadoId AS afiliadoId, v.Interno AS interno, a.folio,
          v.SueldoBrutoMensual AS SueldoActual, v.Porcentaje AS PorcentajeActual, v.Bc AS BcActual,
          a.curp, a.rfc,
          LTRIM(RTRIM(CONCAT(a.nombre, ' ', a.apellidoPaterno, ' ', a.apellidoMaterno))) AS Nombre,
          cp.CategoriaPuestoOrgId, cp.Categoria, cp.NombreCategoria,
          cp.IngresoBrutoMensual, cp.Porcentaje AS CatPorcentaje, cp.BaseConfianza
        FROM afi.AfiliadoOrgVigente v
        INNER JOIN afi.Afiliado a ON a.id = v.AfiliadoId
        INNER JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId = v.CategoriaPuestoOrgId
        WHERE cp.CategoriaPuestoCatalogoId = @id
          AND v.Estado = 'ACTIVA'
          AND v.AfiliadoOrgIdOrigen IS NOT NULL
        ORDER BY cp.Categoria, v.Interno
      `);
    const afiliaciones = result.recordset;

    if (afiliaciones.length === 0) return [];

    const internos = [
      ...new Set(afiliaciones.map((a) => Number(a.interno)).filter((n) => n > 0)),
    ];
    const firebird = new Map<number, any>();
    if (internos.length > 0) {
      const placeholders = internos.map(() => '?').join(',');
      // I8: consulta con la credencial de la orgánica del catálogo vía
      // executeSafeQuery; ya no usa la credencial técnica.
      const rows = await executeSafeQuery(
        `SELECT INTERNO, SUELDO, PORCENTAJE, BC, ACTIVO
         FROM ORG_PERSONAL
         WHERE INTERNO IN (${placeholders})
           AND CLAVE_ORGANICA_0 = ?
           AND CLAVE_ORGANICA_1 = ?
           AND ACTIVO IN ('A','L')`,
        [...internos, catalogo.org0, catalogo.org1],
        undefined,
        { org0: catalogo.org0, org1: catalogo.org1 },
      );
      for (const row of rows as any[]) {
        firebird.set(Number(row.INTERNO), row);
      }
    }

    return afiliaciones.map((row) => {
      const interno = Number(row.interno);
      const fb = firebird.get(interno) ?? null;
      const sueldoPropuesto = Number(row.IngresoBrutoMensual);
      const porcentajePropuesto = row.CatPorcentaje ?? null;
      const bcPropuesto = row.BaseConfianza ?? null;
      const sueldoActual =
        row.SueldoActual === null || row.SueldoActual === undefined
          ? null
          : Number(row.SueldoActual);
      const porcentajeActual =
        row.PorcentajeActual === null || row.PorcentajeActual === undefined
          ? null
          : Number(row.PorcentajeActual);
      const requiereCambio =
        !numerosIguales(sueldoActual, sueldoPropuesto) ||
        !numerosIguales(porcentajeActual, porcentajePropuesto) ||
        !textosIguales(row.BcActual ?? null, bcPropuesto);

      return {
        interno,
        afiliadoId: Number(row.afiliadoId),
        afiliadoOrgId: Number(row.AfiliadoOrgId),
        afiliadoOrgVigenteId: Number(row.AfiliadoOrgVigenteId),
        folio: row.folio ?? null,
        curp: row.curp ?? null,
        nombre: row.Nombre ?? null,
        organica: `${catalogo.org0}/${catalogo.org1}/${catalogo.org2 ?? ''}/${catalogo.org3 ?? ''}`,
        categoriaPuestoOrgId: Number(row.CategoriaPuestoOrgId),
        categoria: row.Categoria,
        nombreCategoria: row.NombreCategoria,
        sueldoActual,
        sueldoPropuesto,
        porcentajeActual,
        porcentajePropuesto,
        bcActual: row.BcActual ?? null,
        bcPropuesto,
        firebirdSueldo:
          fb && fb.SUELDO !== null && fb.SUELDO !== undefined ? Number(fb.SUELDO) : null,
        firebirdPorcentaje:
          fb && fb.PORCENTAJE !== null && fb.PORCENTAJE !== undefined
            ? Number(fb.PORCENTAJE)
            : null,
        firebirdBc: fb ? (fb.BC ?? null) : null,
        requiereCambio,
        firebirdDisponible: fb !== null,
      };
    });
  }

  async previewLote(catalogoId: number, decisiones: DecisionLote[]): Promise<PreviewLote> {
    const filas = await this.obtenerLote(catalogoId);
    const porInterno = new Map(filas.map((f) => [f.interno, f]));

    const errores: string[] = [];
    const advertencias: string[] = [];
    let aAplicar = 0;
    let sinCambio = 0;
    let sinFirebird = 0;

    for (const decision of decisiones) {
      const fila = porInterno.get(decision.interno);
      if (!fila) {
        errores.push(
          `El interno ${decision.interno} no tiene categoria asignada de esta version`,
        );
        continue;
      }
      if (!decision.aplicar) continue;

      if (decision.sueldo === null || decision.sueldo === undefined || decision.sueldo <= 0) {
        errores.push(`Interno ${decision.interno}: el sueldo debe ser mayor a 0`);
      }
      if (
        decision.porcentaje !== null &&
        decision.porcentaje !== undefined &&
        (decision.porcentaje < 0 || decision.porcentaje > 100)
      ) {
        errores.push(`Interno ${decision.interno}: el porcentaje debe estar entre 0 y 100`);
      }
      if (
        decision.bc !== null &&
        decision.bc !== undefined &&
        String(decision.bc).trim().length !== 1
      ) {
        errores.push(`Interno ${decision.interno}: base/confianza debe tener un solo caracter`);
      }
      if (!decision.motivo || decision.motivo.trim().length < 5) {
        errores.push(`Interno ${decision.interno}: indique el motivo (minimo 5 caracteres)`);
      }
      if (!fila.firebirdDisponible) {
        advertencias.push(
          `Interno ${decision.interno}: no hay ORG_PERSONAL activo en ${fila.organica}; el movimiento CS no podra aplicarse en Firebird.`,
        );
        sinFirebird += 1;
      }
      const sinDiferencia =
        numerosIguales(fila.sueldoActual, decision.sueldo ?? null) &&
        numerosIguales(fila.porcentajeActual, decision.porcentaje ?? null) &&
        textosIguales(fila.bcActual, decision.bc ?? null);
      if (sinDiferencia) {
        sinCambio += 1;
        advertencias.push(
          `Interno ${decision.interno}: los valores no difieren de los actuales.`,
        );
      } else {
        aAplicar += 1;
      }
    }

    return {
      catalogoId,
      filas: filas.length,
      conCambio: filas.filter((f) => f.requiereCambio).length,
      errores,
      advertencias,
      resumen: { aAplicar, sinCambio, sinFirebird },
    };
  }

  /**
   * Aplica el lote: actualiza la relacion laboral (sueldo/porcentaje/bc) y
   * genera el movimiento CS que sincronizara Firebird en su quincena.
   */
  async aplicarLote(
    catalogoId: number,
    decisiones: DecisionLote[],
    periodo: string,
    fechaMovimiento: string,
    actor?: string,
    userId?: number | null,
    userUid?: string | null
  ): Promise<{ aplicados: number; movimientos: number; omitidos: number }> {
    let quincena: number;
    let anio: number;
    try {
      ({ quincena, anio } = parsePeriodoMovimiento(periodo));
      validarFechaMovimientoPeriodo(
        MOVIMIENTO_TIPO.CAMBIO_SUELDO,
        fechaMovimiento,
        anio,
        quincena,
      );
    } catch (error: any) {
      throw new CatalogoPuestoValidationError(
        'periodo',
        error instanceof Error ? error.message : 'Periodo o fecha invalidos',
      );
    }

    const preview = await this.previewLote(catalogoId, decisiones);
    if (preview.errores.length > 0) {
      throw new CatalogoPuestoValidationError('decisiones', 'El lote contiene errores', {
        errores: preview.errores,
      });
    }

    const filas = await this.obtenerLote(catalogoId);
    const porInterno = new Map(filas.map((f) => [f.interno, f]));

    const pool = await connectDatabase();
    const transaction = pool.transaction();
    try {
      await transaction.begin();
      let aplicados = 0;
      let movimientos = 0;
      let omitidos = 0;
      const quincenaId = `${anio}-${String(quincena).padStart(2, '0')}`;

      for (const decision of decisiones) {
        if (!decision.aplicar) {
          omitidos += 1;
          continue;
        }
        const fila = porInterno.get(decision.interno);
        if (!fila) {
          omitidos += 1;
          continue;
        }

        const cambia =
          !numerosIguales(fila.sueldoActual, decision.sueldo ?? null) ||
          !numerosIguales(fila.porcentajeActual, decision.porcentaje ?? null) ||
          !textosIguales(fila.bcActual, decision.bc ?? null);
        if (!cambia) {
          omitidos += 1;
          continue;
        }

        const organica = fila.organica.split('/');
        await validarMovimientoAntesDeTxt({
          executor: transaction,
          anio,
          quincena,
          organica0: organica[0] ?? null,
          organica1: organica[1] ?? null,
          organica2: organica[2] || null,
          organica3: organica[3] || null,
        });
        await validarMovimientoUnicoEnPeriodo({
          executor: transaction,
          interno: decision.interno,
          quincena,
          anio,
        });

        const actualizadas = await this.actualizarRelacion(
          transaction,
          fila,
          decision,
          actor ?? 'SISTEMA'
        );
        if (actualizadas !== 1) {
          throw new CatalogoPuestoConflictError(
            `No se pudo actualizar la relación vigente del interno ${decision.interno}; cambió durante el lote.`,
            { interno: decision.interno, afiliadoOrgVigenteId: fila.afiliadoOrgVigenteId }
          );
        }
        aplicados += 1;

        const movimientoResult = await transaction.request()
          .input('quincenaId', sql.VarChar(30), quincenaId)
          .input('tipoMovimientoId', sql.Int, MOVIMIENTO_TIPO.CAMBIO_SUELDO)
          .input('afiliadoId', sql.Int, fila.afiliadoId)
          .input('fechaMovimiento', sql.Date, new Date(`${fechaMovimiento}T00:00:00Z`))
          .input('observaciones', sql.NVarChar(1024), decision.motivo)
          .input('folio', sql.VarChar(100), String(fila.folio ?? ''))
          .input('estatus', sql.VarChar(30), 'A')
          .input('creadoPor', sql.Int, userId ?? null)
          .input('creadoPorUid', sql.UniqueIdentifier, userUid ?? null)
          .query(`
            DECLARE @m TABLE (id INT);
            INSERT INTO afi.Movimiento (
              quincenaId, tipoMovimientoId, afiliadoId, fecha, fechaMovimiento,
              observaciones, folio, estatus, creadoPor, creadoPorUid
            )
            OUTPUT INSERTED.id INTO @m (id)
            VALUES (
              @quincenaId, @tipoMovimientoId, @afiliadoId, NULL, @fechaMovimiento,
              @observaciones, @folio, @estatus, @creadoPor, @creadoPorUid
            );
            SELECT id FROM @m;
          `);
        const movimientoId = Number(movimientoResult.recordset[0]?.id);
        movimientos += 1;

        await transaction.request()
          .input('movimientoId', sql.Int, movimientoId)
          .input('afiliadoId', sql.Int, fila.afiliadoId)
          .input('afiliadoOrgId', sql.BigInt, fila.afiliadoOrgId)
          .input('tipoMovimientoId', sql.Int, MOVIMIENTO_TIPO.CAMBIO_SUELDO)
          .input('subtipo', sql.VarChar(20), 'CATEGORIA_SUELDO')
          .input('org0', sql.VarChar(30), organica[0] ?? null)
          .input('org1', sql.VarChar(30), organica[1] ?? null)
          .input('org2', sql.VarChar(30), organica[2] || null)
          .input('org3', sql.VarChar(30), organica[3] || null)
          .input('interno', sql.Int, decision.interno)
          .input('catAnterior', sql.BigInt, fila.categoriaPuestoOrgId)
          .input('catNueva', sql.BigInt, fila.categoriaPuestoOrgId)
          .input('sueldoAnterior', sql.Decimal(18, 2), fila.sueldoActual)
          .input('sueldoNuevo', sql.Decimal(18, 2), decision.sueldo ?? null)
          .input('porcentajeAnterior', sql.Decimal(9, 4), fila.porcentajeActual)
          .input('porcentajeNuevo', sql.Decimal(9, 4), decision.porcentaje ?? null)
          .input('bcAnterior', sql.VarChar(30), fila.bcActual)
          .input('bcNuevo', sql.VarChar(30), decision.bc ?? null)
          .input('fechaEfectiva', sql.Date, new Date(`${fechaMovimiento}T00:00:00Z`))
          .query(`
            INSERT INTO afi.MovimientoLaboralDetalle (
              MovimientoId, AfiliadoId, AfiliadoOrgId, TipoMovimientoId, SubtipoCambio,
              ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3,
              InternoSnapshot, CategoriaPuestoOrgIdAnterior, CategoriaPuestoOrgIdNuevo,
              SueldoAnterior, SueldoNuevo, PorcentajeAnterior, PorcentajeNuevo,
              BcAnterior, BcNuevo, FechaEfectiva
            )
            OUTPUT INSERTED.MovimientoLaboralDetalleId
            VALUES (
              @movimientoId, @afiliadoId, @afiliadoOrgId, @tipoMovimientoId, @subtipo,
              @org0, @org1, @org2, @org3,
              @interno, @catAnterior, @catNueva,
              @sueldoAnterior, @sueldoNuevo, @porcentajeAnterior, @porcentajeNuevo,
              @bcAnterior, @bcNuevo, @fechaEfectiva
            );
          `);

        const historicoResult = await transaction.request()
          .input('operacionUuid', sql.UniqueIdentifier, randomUUID())
          .input('afiliadoOrgVigenteId', sql.BigInt, fila.afiliadoOrgVigenteId)
          .input('categoriaAnterior', sql.BigInt, fila.categoriaPuestoOrgId)
          .input('categoriaNueva', sql.BigInt, fila.categoriaPuestoOrgId)
          .input('sueldoAnterior', sql.Decimal(18, 2), fila.sueldoActual)
          .input('sueldoNuevo', sql.Decimal(18, 2), decision.sueldo ?? null)
          .input('porcentajeAnterior', sql.Decimal(9, 4), fila.porcentajeActual)
          .input('porcentajeNuevo', sql.Decimal(9, 4), decision.porcentaje ?? null)
          .input('bcAnterior', sql.VarChar(30), fila.bcActual)
          .input('bcNuevo', sql.VarChar(30), decision.bc ?? null)
          .input('fechaEfectiva', sql.Date, new Date(`${fechaMovimiento}T00:00:00Z`))
          .input('movimientoId', sql.Int, movimientoId)
          .input('motivo', sql.NVarChar(500), decision.motivo.slice(0, 500))
          .input('actor', sql.NVarChar(100), actor ?? 'SISTEMA')
          .query(`
            INSERT INTO afi.AfiliadoOrgVigenteCategoriaHistorico (
              OperacionUuid, AfiliadoOrgVigenteId,
              CategoriaPuestoOrgIdAnterior, CategoriaPuestoOrgIdNuevo,
              CategoriaPuestoCatalogoIdAnterior, CategoriaPuestoCatalogoIdNuevo,
              SueldoBrutoMensualAnterior, SueldoBrutoMensualNuevo,
              PorcentajeAnterior, PorcentajeNuevo,
              BcAnterior, BcNuevo,
              FechaEfectiva, Estado, MovimientoId, Motivo, CreatedBy
            )
            SELECT
              @operacionUuid, @afiliadoOrgVigenteId,
              @categoriaAnterior, @categoriaNueva,
              cp.CategoriaPuestoCatalogoId, cp.CategoriaPuestoCatalogoId,
              @sueldoAnterior, @sueldoNuevo,
              @porcentajeAnterior, @porcentajeNuevo,
              @bcAnterior, @bcNuevo,
              @fechaEfectiva, 'PENDIENTE', @movimientoId, @motivo, @actor
            FROM afi.CategoriaPuestoOrg cp
            WHERE cp.CategoriaPuestoOrgId = @categoriaNueva;
            SELECT @@ROWCOUNT AS insertadas;
          `);

        if (Number(historicoResult.recordset[0]?.insertadas ?? 0) !== 1) {
          throw new CatalogoPuestoConflictError(
            `No se pudo registrar el histórico PENDIENTE del interno ${decision.interno}.`,
            { movimientoId, afiliadoOrgVigenteId: fila.afiliadoOrgVigenteId }
          );
        }
      }

      await transaction.commit();
      return { aplicados, movimientos, omitidos };
    } catch (error: any) {
      await transaction.rollback().catch(() => undefined);
      if (
        error instanceof CatalogoPuestoValidationError ||
        error instanceof CatalogoPuestoConflictError ||
        error instanceof CatalogoPuestoNotFoundError
      ) {
        throw error;
      }
      throw new CatalogoPuestoConflictError(`Error al aplicar el lote: ${error.message}`, {
        originalError: error.message,
      });
    }
  }

  private async actualizarRelacion(
    executor: { request: () => any },
    fila: FilaLote,
    decision: DecisionLote,
    actor: string
  ): Promise<number> {
    const result = await executor.request()
      .input('id', sql.BigInt, fila.afiliadoOrgVigenteId)
      .input('sueldo', sql.Decimal(18, 2), decision.sueldo ?? null)
      .input('porcentaje', sql.Decimal(9, 4), decision.porcentaje ?? null)
      .input('bc', sql.VarChar(30), decision.bc ?? null)
      .input('sueldoAnterior', sql.Decimal(18, 2), fila.sueldoActual)
      .input('porcentajeAnterior', sql.Decimal(9, 4), fila.porcentajeActual)
      .input('bcAnterior', sql.VarChar(30), fila.bcActual)
      .input('actor', sql.NVarChar(100), actor)
      .query(`
        DECLARE @afectadas INT = 0;
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoVigenteSkipHistorico', @value = 1;

        UPDATE afi.AfiliadoOrgVigente
        SET SueldoBrutoMensual = @sueldo,
            Porcentaje = @porcentaje,
            Bc = @bc,
            UpdatedAt = SYSUTCDATETIME(),
            UpdatedBy = @actor
        WHERE AfiliadoOrgVigenteId = @id
          AND Estado = 'ACTIVA'
          AND ABS(ISNULL(SueldoBrutoMensual, 0) - ISNULL(@sueldoAnterior, 0)) <= 0.01
          AND ABS(ISNULL(Porcentaje, 0) - ISNULL(@porcentajeAnterior, 0)) <= 0.01
          AND ISNULL(UPPER(LTRIM(RTRIM(Bc))), '') = ISNULL(UPPER(LTRIM(RTRIM(@bcAnterior))), '');

        SET @afectadas = @@ROWCOUNT;
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoVigenteSkipHistorico', @value = NULL;

        SELECT @afectadas AS actualizadas;
      `);
    return Number(result.recordset[0]?.actualizadas ?? result.rowsAffected[0] ?? 0);
  }
}
