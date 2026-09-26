import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-production=SII-ISSSSPEA-PROD');
if (execute) {
  assert.ok(confirmed, 'CONFIRMACION_PRODUCTIVA_REQUERIDA');
}

process.env.ACTIVE_DATABASE_ENVIRONMENT = 'PRODUCCION';
process.env.SQLSERVER_DB = DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase;
process.env.FIREBIRD_DATABASE = DATABASE_ENVIRONMENTS.PRODUCCION.firebirdDatabase;
assertDatabaseEnvironment('PRODUCCION', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const mssql = await import('../src/db/mssql.js');
const pool = await mssql.connectDatabase();
try {
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const lock = await new sql.Request(transaction).query(`DECLARE @r INT; EXEC @r=sys.sp_getapplock
      @Resource='BICSN:QNA:SQL_REVERSION_AUDIT:MIGRATION',@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=0; SELECT @r LockResult;`);
    assert.ok(Number(lock.recordset[0]?.LockResult) >= 0, 'MIGRATION_LOCK_UNAVAILABLE');
    await runFile(transaction, '20260926_28_create_qna_sql_reversion_audit.sql');
    const verification = await runFile(transaction, '20260926_29_verify_qna_sql_reversion_audit.sql');
    assert.ok(verification.some((row) => row.Resultado === 'QNA_SQL_REVERSION_AUDIT_OK'), 'VERIFICATION_MARKER_MISSING');
    if (execute) await transaction.commit(); else await transaction.rollback();
    console.log(JSON.stringify({ environment: 'PRODUCCION', execute, verification }, null, 2));
    console.log(execute ? 'QNA_SQL_REVERSION_AUDIT_MIGRATION_OK' : 'QNA_SQL_REVERSION_AUDIT_MIGRATION_DRY_RUN_OK');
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
