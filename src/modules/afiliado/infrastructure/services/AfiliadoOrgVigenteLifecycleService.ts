import type { Transaction } from 'mssql';
import { getPool, sql } from '../../../../db/mssql.js';
import pino from 'pino';
import type { ResultadoMigracionFirebird } from '../firebird/FirebirdMovimientoService.js';
import type { Movimiento } from '../../../movimiento/movimiento.repo.js';

const logger = pino({
  name: 'afiliadoOrgVigenteLifecycle',
  level: process.env.LOG_LEVEL || 'info'
});

/** Tipos de movimiento que representan una baja definitiva. */
export const TIPOS_BAJA_DEFINITIVA = new Set([2, 6]);

export function esBajaDefinitiva(tipoMovimientoId: number): boolean {
  return TIPOS_BAJA_DEFINITIVA.has(Number(tipoMovimientoId));
}

export interface InactivarVigenteBajaParams {
  interno: number | null;
  org0: string | null;
  org1: string | null;
  org2?: string | null;
  org3?: string | null;
  fechaBaja: string | Date | null;
  actor: string;
  afiliadoId?: number | null;
  /** Transacción del flujo de aplicación; si se omite, usa el pool. */
  executor?: Transaction;
}

/**
 * Inactiva la relación vigente del interno + orgánica COMPLETA (org0..org3 con
 * ISNULL) para no tocar relaciones de otra org2/org3. La ausencia de fila no
 * es un error: la baja debe continuar y solo se registra el faltante.
 */
export async function inactivarVigentePorBaja(
  params: InactivarVigenteBajaParams
): Promise<number> {
  if (!params.interno || !params.org0 || !params.org1) {
    logger.warn(
      { interno: params.interno, org0: params.org0, org1: params.org1 },
      'Baja sin datos suficientes para inactivar relación vigente'
    );
    return 0;
  }

  const fechaFin = params.fechaBaja ? new Date(params.fechaBaja) : new Date();
  const request = (params.executor
    ? new sql.Request(params.executor)
    : (await getPool()).request())
    .input('interno', sql.Int, params.interno)
    .input('org0', sql.VarChar(30), params.org0)
    .input('org1', sql.VarChar(30), params.org1)
    .input('org2', sql.VarChar(30), params.org2 ?? null)
    .input('org3', sql.VarChar(30), params.org3 ?? null)
    .input('fechaFin', sql.Date, fechaFin)
    .input('actor', sql.NVarChar(100), params.actor);
  const result = await request.query(`
      UPDATE afi.AfiliadoOrgVigente
      SET Estado = 'INACTIVA',
          FechaFin = @fechaFin,
          UpdatedAt = SYSUTCDATETIME(),
          UpdatedBy = @actor
      WHERE Estado = 'ACTIVA'
        AND Interno = @interno
        AND ISNULL(ClaveOrganica0, '') = ISNULL(@org0, '')
        AND ISNULL(ClaveOrganica1, '') = ISNULL(@org1, '')
        AND ISNULL(ClaveOrganica2, '') = ISNULL(@org2, '')
        AND ISNULL(ClaveOrganica3, '') = ISNULL(@org3, '');
      SELECT @@ROWCOUNT AS afectadas;
    `);

  const afectadas = Number(result.recordset[0]?.afectadas ?? result.rowsAffected[0] ?? 0);
  if (afectadas === 0) {
    logger.warn(
      {
        interno: params.interno,
        org0: params.org0,
        org1: params.org1,
        org2: params.org2 ?? null,
        org3: params.org3 ?? null,
        afiliadoId: params.afiliadoId ?? null
      },
      'No existe relación vigente ACTIVA para inactivar por baja'
    );
  } else {
    logger.info(
      {
        interno: params.interno,
        org0: params.org0,
        org1: params.org1,
        org2: params.org2 ?? null,
        org3: params.org3 ?? null,
        afectadas
      },
      'Relación vigente inactivada por baja definitiva'
    );
  }
  return afectadas;
}

/** Usa la identidad realmente aplicada en Firebird, sin inferir org2/org3. */
export async function inactivarVigentesDeBajasAplicadas(
  executor: Transaction,
  resultados: ResultadoMigracionFirebird[],
  movimientos: Movimiento[],
  actor: string,
  afiliadoId: number
): Promise<void> {
  for (const resultado of resultados) {
    if (!resultado.exito || !esBajaDefinitiva(resultado.tipoMovimientoId)) continue;
    const datos = resultado.parametersUsed;
    if (!datos || !Number.isInteger(Number(datos.interno)) || Number(datos.interno) <= 0
      || !datos.org0 || !datos.org1 || !('org2' in datos) || !('org3' in datos)) {
      throw new Error('BAJA_ORGANICA_APLICADA_NO_DETERMINABLE');
    }
    await inactivarVigentePorBaja({
      executor, interno: Number(datos.interno),
      org0: datos.org0, org1: datos.org1, org2: datos.org2, org3: datos.org3,
      fechaBaja: movimientos.find((m) => m.id === resultado.movimientoId)?.fechaMovimiento ?? null,
      actor, afiliadoId
    });
  }
}

/**
 * Consume las autorizaciones de categoría cuando la quincena aplica sus CS.
 * Solo actúa sobre históricos AUTORIZADO; los movimientos legacy no tienen
 * histórico y se ignoran. Se ejecuta después de que Firebird confirmó el
 * movimiento, sin cambiar cómo se aplicó.
 */
export async function consumirCategoriasAutorizadas(
  movimientoIds: number[],
  actor: string
): Promise<void> {
  const ids = movimientoIds.filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0) return;

  const pool = await getPool();
  const transaction = pool.transaction();
  await transaction.begin();
  try {
    const request = new sql.Request(transaction)
      .input('actor', sql.NVarChar(100), actor)
      .input('idsJson', sql.NVarChar(sql.MAX), JSON.stringify(ids));

    await request.query(`
      DECLARE @ids TABLE (MovimientoId INT);
      INSERT INTO @ids (MovimientoId)
      SELECT DISTINCT value FROM OPENJSON(@idsJson);

      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoVigenteSkipHistorico', @value = 1;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoHistAllowApply', @value = 1;

      ;WITH h AS (
        SELECT
          h.AfiliadoOrgCategoriaHistoricoId,
          h.AfiliadoOrgVigenteId,
          h.MovimientoId,
          h.CategoriaPuestoOrgIdNuevo,
          h.SueldoBrutoMensualNuevo,
          h.PorcentajeNuevo,
          h.BcNuevo,
          ROW_NUMBER() OVER (PARTITION BY h.MovimientoId ORDER BY h.AfiliadoOrgCategoriaHistoricoId DESC) AS rn
        FROM afi.AfiliadoOrgVigenteCategoriaHistorico h
        INNER JOIN @ids i ON i.MovimientoId = h.MovimientoId
        WHERE h.Estado = 'AUTORIZADO'
      )
      UPDATE v
      SET v.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdNuevo,
          v.SueldoBrutoMensual = h.SueldoBrutoMensualNuevo,
          v.Porcentaje = h.PorcentajeNuevo,
          v.Bc = h.BcNuevo,
          v.UpdatedAt = SYSUTCDATETIME(),
          v.UpdatedBy = @actor
      FROM afi.AfiliadoOrgVigente v
      INNER JOIN h ON h.AfiliadoOrgVigenteId = v.AfiliadoOrgVigenteId AND h.rn = 1
      WHERE v.Estado = 'ACTIVA';

      ;WITH h AS (
        SELECT
          h.AfiliadoOrgCategoriaHistoricoId,
          ROW_NUMBER() OVER (PARTITION BY h.MovimientoId ORDER BY h.AfiliadoOrgCategoriaHistoricoId DESC) AS rn
        FROM afi.AfiliadoOrgVigenteCategoriaHistorico h
        INNER JOIN @ids i ON i.MovimientoId = h.MovimientoId
        WHERE h.Estado = 'AUTORIZADO'
      )
      UPDATE hist
      SET hist.Estado = 'EFECTIVA',
          hist.FechaEfectivaAplicada = SYSUTCDATETIME(),
          hist.UpdatedAt = SYSUTCDATETIME(),
          hist.UpdatedBy = @actor
      FROM afi.AfiliadoOrgVigenteCategoriaHistorico hist
      INNER JOIN h ON h.AfiliadoOrgCategoriaHistoricoId = hist.AfiliadoOrgCategoriaHistoricoId AND h.rn = 1;

      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoHistAllowApply', @value = 0;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoVigenteSkipHistorico', @value = 0;
    `);

    await transaction.commit();
    logger.info({ movimientoIds: ids }, 'Categorías autorizadas aplicadas tras la quincena');
  } catch (error) {
    try {
      await transaction.rollback();
    } catch {
      logger.warn({ movimientoIds: ids }, 'Falló el rollback del consumo de categorías autorizadas');
    }
    throw error;
  }
}

export interface ReactivarVigenteParams {
  interno: number;
  org0: string;
  org1: string;
  org2: string | null;
  org3: string | null;
  actor: string;
  motivo: string;
  fechaInicio?: Date | null;
  afiliadoOrgIdOrigen?: number | null;
  afiliadoId?: number | null;
}

/**
 * Reactiva de forma idempotente: si ya hay ACTIVA no hace nada; si no, copia la
 * última INACTIVA (o, en su defecto, la última AfiliadoOrg con categoría) y crea
 * una nueva fila ACTIVA. No reutiliza la fila INACTIVA.
 *
 * El motivo se usa en el contexto del trigger y en el log del resultado;
 * la tabla vigente no tiene columna Motivo.
 */
export async function reactivarVigentePorReversion(
  transaction: Transaction,
  params: ReactivarVigenteParams
): Promise<{ afiliadoOrgVigenteId: number | null; inserted: boolean }> {
  const fechaInicio = params.fechaInicio ?? new Date();
  const request = new sql.Request(transaction)
    .input('interno', sql.Int, params.interno)
    .input('org0', sql.VarChar(30), params.org0)
    .input('org1', sql.VarChar(30), params.org1)
    .input('org2', sql.VarChar(30), params.org2)
    .input('org3', sql.VarChar(30), params.org3)
    .input('actor', sql.NVarChar(100), params.actor)
    .input('motivo', sql.NVarChar(500), params.motivo.slice(0, 500))
    .input('fechaInicio', sql.Date, fechaInicio)
    .input('afiliadoOrgIdOrigen', sql.BigInt, params.afiliadoOrgIdOrigen ?? null)
    .input('afiliadoId', sql.Int, params.afiliadoId ?? null);

  const result = await request.query(`
    EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = @motivo;
    DECLARE @existente BIGINT;
    SELECT TOP 1 @existente = AfiliadoOrgVigenteId
    FROM afi.AfiliadoOrgVigente WITH (UPDLOCK, HOLDLOCK)
    WHERE Estado = 'ACTIVA'
      AND Interno = @interno
      AND ISNULL(ClaveOrganica0, '') = ISNULL(@org0, '')
      AND ISNULL(ClaveOrganica1, '') = ISNULL(@org1, '')
      AND ISNULL(ClaveOrganica2, '') = ISNULL(@org2, '')
      AND ISNULL(ClaveOrganica3, '') = ISNULL(@org3, '');

    IF @existente IS NOT NULL
    BEGIN
      SELECT @existente AS id, 0 AS inserted;
      RETURN;
    END;

    DECLARE @fuente TABLE (
      AfiliadoId INT NULL,
      CategoriaPuestoOrgId BIGINT NULL,
      SueldoBrutoMensual DECIMAL(18,2) NULL,
      Porcentaje DECIMAL(9,4) NULL,
      Bc VARCHAR(30) NULL,
      AfiliadoOrgIdOrigen BIGINT NULL
    );

    INSERT INTO @fuente (AfiliadoId, CategoriaPuestoOrgId, SueldoBrutoMensual, Porcentaje, Bc, AfiliadoOrgIdOrigen)
    SELECT TOP 1 AfiliadoId, CategoriaPuestoOrgId, SueldoBrutoMensual, Porcentaje, Bc, AfiliadoOrgIdOrigen
    FROM afi.AfiliadoOrgVigente
    WHERE Estado = 'INACTIVA'
      AND Interno = @interno
      AND ISNULL(ClaveOrganica0, '') = ISNULL(@org0, '')
      AND ISNULL(ClaveOrganica1, '') = ISNULL(@org1, '')
      AND ISNULL(ClaveOrganica2, '') = ISNULL(@org2, '')
      AND ISNULL(ClaveOrganica3, '') = ISNULL(@org3, '')
    ORDER BY AfiliadoOrgVigenteId DESC;

    IF NOT EXISTS (SELECT 1 FROM @fuente)
    BEGIN
      INSERT INTO @fuente (AfiliadoId, CategoriaPuestoOrgId, SueldoBrutoMensual, Porcentaje, Bc, AfiliadoOrgIdOrigen)
      SELECT TOP 1 COALESCE(@afiliadoId, afiliadoId), CategoriaPuestoOrgId, sueldo, porcentaje, bc, id
      FROM afi.AfiliadoOrg
      WHERE interno = @interno
        AND ISNULL(claveOrganica0, '') = ISNULL(@org0, '')
        AND ISNULL(claveOrganica1, '') = ISNULL(@org1, '')
        AND ISNULL(claveOrganica2, '') = ISNULL(@org2, '')
        AND ISNULL(claveOrganica3, '') = ISNULL(@org3, '')
        AND CategoriaPuestoOrgId IS NOT NULL
      ORDER BY id DESC;
    END;

    IF NOT EXISTS (SELECT 1 FROM @fuente)
    BEGIN
      SELECT CAST(NULL AS BIGINT) AS id, 0 AS inserted;
      RETURN;
    END;

    DECLARE @ids TABLE (id BIGINT);
    INSERT INTO afi.AfiliadoOrgVigente (
      AfiliadoId, Interno, ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3,
      CategoriaPuestoOrgId, SueldoBrutoMensual, Porcentaje, Bc,
      Estado, FechaInicio, AfiliadoOrgIdOrigen, CreatedBy
    )
    OUTPUT INSERTED.AfiliadoOrgVigenteId INTO @ids (id)
    SELECT
      COALESCE(f.AfiliadoId, @afiliadoId), @interno, @org0, @org1, @org2, @org3,
      f.CategoriaPuestoOrgId, f.SueldoBrutoMensual, f.Porcentaje, f.Bc,
      'ACTIVA', @fechaInicio, COALESCE(f.AfiliadoOrgIdOrigen, @afiliadoOrgIdOrigen), @actor
    FROM @fuente f;

    SELECT TOP 1 id, 1 AS inserted FROM @ids;
  `);

  const row = result.recordset[0];
  const resultado = {
    afiliadoOrgVigenteId: row?.id == null ? null : Number(row.id),
    inserted: Number(row?.inserted ?? 0) === 1
  };

  if (resultado.afiliadoOrgVigenteId == null) {
    logger.warn(
      {
        interno: params.interno,
        org0: params.org0,
        org1: params.org1,
        org2: params.org2,
        org3: params.org3,
        afiliadoId: params.afiliadoId ?? null,
        motivo: params.motivo
      },
      'Reversión de baja sin fuente: no existía fila INACTIVA ni AfiliadoOrg con categoría'
    );
  } else if (resultado.inserted) {
    logger.info(
      {
        afiliadoOrgVigenteId: resultado.afiliadoOrgVigenteId,
        interno: params.interno,
        org0: params.org0,
        org1: params.org1,
        org2: params.org2,
        org3: params.org3,
        motivo: params.motivo
      },
      'Relación vigente reactivada por reversión de baja'
    );
  } else {
    logger.info(
      {
        afiliadoOrgVigenteId: resultado.afiliadoOrgVigenteId,
        interno: params.interno,
        org0: params.org0,
        org1: params.org1,
        org2: params.org2,
        org3: params.org3,
        motivo: params.motivo
      },
      'Reversión de baja idempotente: ya existía relación vigente ACTIVA'
    );
  }

  return resultado;
}
