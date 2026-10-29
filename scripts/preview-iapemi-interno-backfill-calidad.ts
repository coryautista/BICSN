import {
  DATABASE_ENVIRONMENTS,
  assertDatabaseEnvironment,
} from '../src/config/databaseEnvironments.js';

/**
 * Preview de solo lectura para el backfill de `afi.AfiliadoOrg.interno` de IAPEMI.
 *
 * - SQL Server (Calidad): lee afiliados 04/A2 y su interno actual.
 * - Firebird (Calidad): consulta PERSONAL por CURP (y RFC como diagnostico)
 *   y ORG_PERSONAL para conocer el estado del interno candidato.
 * - No ejecuta escrituras en ninguna base.
 * - Estados por afiliado:
 *   YA_TIENE_INTERNO, MATCH, DUPLICADO_CURP, POSIBLE_MATCH_POR_RFC, SIN_COINCIDENCIA.
 */

const QUALITY = DATABASE_ENVIRONMENTS.CALIDAD;
const ORG = { org0: '04', org1: 'A2' } as const;

process.env.SQLSERVER_DB = QUALITY.sqlDatabase;
process.env.FIREBIRD_DATABASE = QUALITY.firebirdDatabase;
process.env.FIREBIRD_READ_ONLY = 'true';
assertDatabaseEnvironment('CALIDAD', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const mssql = await import('../src/db/mssql.js');
const firebird = await import('../src/db/firebird.js');

type Estado =
  | 'YA_TIENE_INTERNO'
  | 'MATCH'
  | 'DUPLICADO_CURP'
  | 'POSIBLE_MATCH_POR_RFC'
  | 'SIN_COINCIDENCIA';

interface Detalle {
  afiliadoId: number;
  curp: string;
  rfc: string;
  internoSql: number | null;
  internoFirebird: number | null;
  internoPorRfc: number | null;
  activoEn04A2: boolean | null;
  movimientos: number;
  curpCompartidaConCaptura: boolean;
  estado: Estado;
}

function normalizar(value: unknown): string {
  return String(value ?? '').trim().toUpperCase();
}

async function main(): Promise<void> {
  const pool = await mssql.connectDatabase();
  let rows: Array<{
    afiliadoId: number;
    curp: string;
    rfc: string;
    internoSql: number | null;
    movimientos: number;
  }>;

  try {
    const result = await pool.request().query(`
      SELECT ao.afiliadoId,
             TRIM(a.curp) AS curp,
             TRIM(a.rfc) AS rfc,
             ao.interno AS internoSql,
             (SELECT COUNT(*) FROM afi.Movimiento mm WHERE mm.afiliadoId = a.id) AS movimientos
      FROM afi.Afiliado a
      JOIN afi.AfiliadoOrg ao ON ao.afiliadoId = a.id
      WHERE ao.claveOrganica0 = '${ORG.org0}'
        AND ao.claveOrganica1 = '${ORG.org1}'
      ORDER BY ao.afiliadoId
    `);
    rows = result.recordset;
  } finally {
    await mssql.closeDatabaseConnection();
  }

  const curps = rows.map((row) => normalizar(row.curp)).filter(Boolean);
  const porCurp = new Map<string, number>();
  if (curps.length > 0) {
    const placeholders = curps.map(() => '?').join(',');
    const matches = await firebird.executeTechnicalQuery(
      `SELECT INTERNO, TRIM(UPPER(CURP)) AS CURP
       FROM PERSONAL
       WHERE TRIM(UPPER(CURP)) IN (${placeholders})`,
      curps,
    );
    for (const match of matches) {
      porCurp.set(normalizar(match.CURP), Number(match.INTERNO));
    }
  }

  const internos = [...porCurp.values()];
  const orgPorInterno = new Map<number, { org0: string; org1: string; activo: string }[]>();
  if (internos.length > 0) {
    const placeholders = internos.map(() => '?').join(',');
    const orgRows = await firebird.executeTechnicalQuery(
      `SELECT INTERNO, TRIM(CLAVE_ORGANICA_0) AS ORG0, TRIM(CLAVE_ORGANICA_1) AS ORG1, TRIM(ACTIVO) AS ACTIVO
       FROM ORG_PERSONAL
       WHERE INTERNO IN (${placeholders})`,
      internos,
    );
    for (const row of orgRows) {
      const interno = Number(row.INTERNO);
      const lista = orgPorInterno.get(interno) ?? [];
      lista.push({ org0: normalizar(row.ORG0), org1: normalizar(row.ORG1), activo: normalizar(row.ACTIVO) });
      orgPorInterno.set(interno, lista);
    }
  }

  const detalle: Detalle[] = rows.map((row) => {
    const curp = normalizar(row.curp);
    const rfc = normalizar(row.rfc);
    const internoFirebird = porCurp.get(curp) ?? null;
    const organizaciones = internoFirebird !== null ? orgPorInterno.get(internoFirebird) ?? [] : [];
    const activoEn04A2 =
      internoFirebird !== null
        ? organizaciones.some((org) => org.org0 === ORG.org0 && org.org1 === ORG.org1 && org.activo === 'A')
        : null;

    // Duplicado real: otra fila base (sin movimientos) con la misma CURP ya tiene interno.
    // Si la otra fila con interno es una captura de movimiento (baja/cambio), esta fila
    // sigue siendo candidata al backfill (caso 74 vs 361).
    const otraFilaBaseConInterno = rows.some(
      (otro) =>
        normalizar(otro.curp) === curp &&
        otro.internoSql !== null &&
        otro.afiliadoId !== row.afiliadoId &&
        Number(otro.movimientos) === 0,
    );
    const curpCompartidaConCaptura = rows.some(
      (otro) =>
        normalizar(otro.curp) === curp &&
        otro.afiliadoId !== row.afiliadoId &&
        Number(otro.movimientos) > 0,
    );

    let estado: Estado;
    if (row.internoSql !== null) {
      estado = 'YA_TIENE_INTERNO';
    } else if (internoFirebird !== null && otraFilaBaseConInterno) {
      estado = 'DUPLICADO_CURP';
    } else if (internoFirebird !== null) {
      estado = 'MATCH';
    } else {
      estado = 'SIN_COINCIDENCIA';
    }

    return {
      afiliadoId: row.afiliadoId,
      curp,
      rfc,
      internoSql: row.internoSql ?? null,
      internoFirebird,
      internoPorRfc: null,
      activoEn04A2,
      movimientos: Number(row.movimientos),
      curpCompartidaConCaptura,
      estado,
    };
  });

  const sinCoincidenciaPorCurp = detalle.filter((row) => row.estado === 'SIN_COINCIDENCIA');
  const rfcsPendientes = sinCoincidenciaPorCurp.map((row) => row.rfc).filter(Boolean);
  const porRfc = new Map<string, number>();
  if (rfcsPendientes.length > 0) {
    const placeholders = rfcsPendientes.map(() => '?').join(',');
    const matches = await firebird.executeTechnicalQuery(
      `SELECT INTERNO, TRIM(UPPER(RFC)) AS RFC
       FROM PERSONAL
       WHERE TRIM(UPPER(RFC)) IN (${placeholders})`,
      rfcsPendientes,
    );
    for (const match of matches) {
      porRfc.set(normalizar(match.RFC), Number(match.INTERNO));
    }
    for (const row of sinCoincidenciaPorCurp) {
      const internoRfc = porRfc.get(row.rfc) ?? null;
      if (internoRfc !== null) {
        row.internoPorRfc = internoRfc;
        row.estado = 'POSIBLE_MATCH_POR_RFC';
      }
    }
  }

  const resumen = {
    total: detalle.length,
    yaTieneInterno: detalle.filter((row) => row.estado === 'YA_TIENE_INTERNO').length,
    match: detalle.filter((row) => row.estado === 'MATCH').length,
    duplicadoCurp: detalle.filter((row) => row.estado === 'DUPLICADO_CURP').length,
    posibleMatchPorRfc: detalle.filter((row) => row.estado === 'POSIBLE_MATCH_POR_RFC').length,
    sinCoincidencia: detalle.filter((row) => row.estado === 'SIN_COINCIDENCIA').length,
    actualizables: detalle.filter((row) => row.estado === 'MATCH').length,
  };

  console.log(
    JSON.stringify(
      {
        ambiente: 'CALIDAD',
        sqlDatabase: QUALITY.sqlDatabase,
        firebirdDatabase: QUALITY.firebirdDatabase,
        organica: `${ORG.org0}/${ORG.org1}`,
        soloLectura: true,
        generadoEn: new Date().toISOString(),
        resumen,
        detalle,
      },
      null,
      2,
    ),
  );

  console.log('IAPEMI_INTERNO_BACKFILL_PREVIEW_OK');
}

try {
  await main();
} finally {
  await firebird.closeFirebirdPool();
}
