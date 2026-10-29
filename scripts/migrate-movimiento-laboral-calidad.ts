import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  DATABASE_ENVIRONMENTS,
  assertDatabaseEnvironment,
} from '../src/config/databaseEnvironments.js';

/**
 * Migracion 20261028_37 + verificacion 20261028_38 en Calidad.
 *
 *   npm run preview:movimiento-laboral:calidad
 *   npm run apply:movimiento-laboral:calidad   (equivale a --execute --confirm-quality=SII-ISSSSPEA)
 *
 * Preview: solo lectura (objetos existentes + plan). Apply: ejecuta el batch
 * idempotente y luego la verificacion; falla si hay fallos.
 */

const QUALITY = DATABASE_ENVIRONMENTS.CALIDAD;
const EXPECTED_CONFIRM = 'SII-ISSSSPEA';

const args = process.argv.slice(2);
const execute = args.includes('--execute');
const confirmArg = args.find((a) => a.startsWith('--confirm-quality='))?.split('=')[1];

if (execute && confirmArg !== EXPECTED_CONFIRM) {
  console.error(`CONFIRMACION_REQUERIDA: usar --confirm-quality=${EXPECTED_CONFIRM}`);
  process.exit(1);
}

assertDatabaseEnvironment('CALIDAD', QUALITY.sqlDatabase, QUALITY.firebirdDatabase);
process.env.SQLSERVER_DB = QUALITY.sqlDatabase;

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationSql = readFileSync(
  path.join(here, '..', 'database', 'migrations', '20261028_37_movimiento_laboral_detalle.sql'),
  'utf8',
);
const verifySql = readFileSync(
  path.join(here, '..', 'database', 'migrations', '20261028_38_verify_movimiento_laboral_detalle.sql'),
  'utf8',
);

const mssql = await import('../src/db/mssql.js');

async function readExistingState(): Promise<{
  movimientoCol: number | null;
  tablaDetalle: number | null;
  filasDetalle: number;
}> {
  const pool = await mssql.connectDatabase();
  try {
    const result = await pool.request().query(`
      SELECT
        COL_LENGTH('afi.Movimiento', 'AfiliadoOrgId') AS movimientoCol,
        OBJECT_ID('afi.MovimientoLaboralDetalle') AS tablaDetalle
    `);
    const row = result.recordset[0];
    const tablaDetalle = row.tablaDetalle ?? null;
    const filasDetalle = tablaDetalle !== null
      ? Number((await pool.request().query('SELECT COUNT(*) AS n FROM afi.MovimientoLaboralDetalle')).recordset[0].n)
      : 0;
    return {
      movimientoCol: row.movimientoCol ?? null,
      tablaDetalle,
      filasDetalle,
    };
  } finally {
    await mssql.closeDatabaseConnection();
  }
}

function splitBatches(sqlText: string): string[] {
  return sqlText
    .split(/^\s*GO\s*$/gim)
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
}

async function runBatches(request: import('mssql').Request, sqlText: string): Promise<void> {
  for (const batchSql of splitBatches(sqlText)) {
    await request.batch(batchSql);
  }
}

const estado = await readExistingState();

console.log(
  JSON.stringify(
    {
      ambiente: 'CALIDAD',
      sqlDatabase: QUALITY.sqlDatabase,
      modo: execute ? 'APPLY' : 'PREVIEW',
      estadoActual: {
        'afi.Movimiento.AfiliadoOrgId': estado.movimientoCol !== null ? 'EXISTE' : 'NO_EXISTE',
        'afi.MovimientoLaboralDetalle': estado.tablaDetalle !== null ? 'EXISTE' : 'NO_EXISTE',
        filasDetalle: estado.filasDetalle,
      },
      cambios: [
        'afi.Movimiento ADD AfiliadoOrgId BIGINT NULL + FK + indice filtrado',
        'afi.MovimientoLaboralDetalle (FKs, CKs subtipo/cambio real, UX por MovimientoId, trigger inmutabilidad)',
      ],
      idempotente: true,
    },
    null,
    2,
  ),
);

if (!execute) {
  console.log('MOVIMIENTO_LABORAL_MIGRATION_PREVIEW_OK');
} else {
  const pool = await mssql.connectDatabase();
  try {
    await runBatches(pool.request(), migrationSql);
    await runBatches(pool.request(), verifySql);
    const verify = await pool.request().query(`
      DECLARE @Fallos TABLE (Fallo NVARCHAR(200));
      INSERT @Fallos SELECT N'Movimiento.AfiliadoOrgId' WHERE COL_LENGTH('afi.Movimiento','AfiliadoOrgId') IS NULL;
      INSERT @Fallos SELECT N'MovimientoLaboralDetalle' WHERE OBJECT_ID('afi.MovimientoLaboralDetalle') IS NULL;
      IF EXISTS (SELECT 1 FROM @Fallos) SELECT Fallo FROM @Fallos;
      ELSE SELECT N'MOVIMIENTO_LABORAL_VERIFY_OK' AS Resultado;
    `);
    const rows = verify.recordset ?? [];
    const fallos = rows.filter((r: Record<string, unknown>) => r.Resultado !== 'MOVIMIENTO_LABORAL_VERIFY_OK');
    if (fallos.length > 0) {
      console.error('VERIFICACION_CON_FALLOS:');
      console.error(JSON.stringify(rows, null, 2));
      process.exitCode = 1;
    } else {
      console.log('MOVIMIENTO_LABORAL_MIGRATION_APPLIED_OK');
      console.log('MOVIMIENTO_LABORAL_VERIFY_OK');
    }
  } finally {
    await mssql.closeDatabaseConnection();
  }
}
