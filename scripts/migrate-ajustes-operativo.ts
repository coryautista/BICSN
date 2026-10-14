import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

const EXECUTE = process.argv.includes('--execute');
const CONFIRM = process.argv.find((arg) => arg.startsWith('--confirm-'));
const DEVELOPMENT = DATABASE_ENVIRONMENTS.DESARROLLO;
const QUALITY = DATABASE_ENVIRONMENTS.CALIDAD;

const confirmValue = CONFIRM?.includes('=') ? CONFIRM.slice(CONFIRM.indexOf('=') + 1) : null;
const environment = confirmValue === DEVELOPMENT.sqlDatabase
  ? 'DESARROLLO'
  : confirmValue === QUALITY.sqlDatabase
    ? 'CALIDAD'
    : 'CALIDAD';

if (EXECUTE) {
  const expected = environment === 'DESARROLLO' ? DEVELOPMENT.sqlDatabase : QUALITY.sqlDatabase;
  assert.equal(CONFIRM, `--confirm-${environment === 'DESARROLLO' ? 'development' : 'quality'}=${expected}`, 'CONFIRMACION_REQUERIDA');
}

process.env.ACTIVE_DATABASE_ENVIRONMENT = environment;
process.env.SQLSERVER_DB = environment === 'DESARROLLO' ? DEVELOPMENT.sqlDatabase : QUALITY.sqlDatabase;
process.env.FIREBIRD_DATABASE = environment === 'DESARROLLO' ? DEVELOPMENT.firebirdDatabase : QUALITY.firebirdDatabase;
assertDatabaseEnvironment(environment as 'DESARROLLO' | 'CALIDAD', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const mssql = await import('../src/db/mssql.js');
const pool = await mssql.connectDatabase();
try {
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const lock = await new sql.Request(transaction).query(`DECLARE @r INT; EXEC @r=sys.sp_getapplock
      @Resource='BICSN:AJUSTES:OPERATIVO:MIGRATION',@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=0; SELECT @r LockResult;`);
    assert.ok(Number(lock.recordset[0]?.LockResult) >= 0, 'MIGRATION_LOCK_UNAVAILABLE');
    await runFile(transaction, '20261001_30_create_ajustes_operativo.sql');
    const verification = await runFile(transaction, '20261001_31_verify_ajustes_operativo.sql');
    const marker = verification.find((row) => typeof row?.Resultado === 'string' && row.Resultado.startsWith('AJUSTES_OPERATIVO_VERIFICACION'));
    assert.equal(marker?.Resultado, 'AJUSTES_OPERATIVO_VERIFICACION_OK', 'VERIFICATION_MARKER_MISSING');
    if (EXECUTE) await transaction.commit(); else await transaction.rollback();
    console.log(JSON.stringify({ environment, execute: EXECUTE, verification }, null, 2));
    console.log(EXECUTE ? 'AJUSTES_OPERATIVO_MIGRATION_OK' : 'AJUSTES_OPERATIVO_MIGRATION_DRY_RUN_OK');
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  }
} finally {
  await mssql.closeDatabaseConnection();
}

async function runFile(transaction: sql.Transaction, name: string): Promise<any[]> {
  const source = await readFile(new URL(`../database/migrations/${name}`, import.meta.url), 'utf8');
  const rows: any[] = [];
  for (const batch of source.split(/^\s*GO\s*$/gim).map((item) => item.trim()).filter(Boolean)) {
    rows.push(...((await new sql.Request(transaction).batch(batch)).recordsets ?? []).flat());
  }
  return rows;
}
