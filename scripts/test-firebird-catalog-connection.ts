import assert from 'node:assert/strict';
import sql from 'mssql';
import 'dotenv/config';
import { DATABASE_ENVIRONMENTS, PRODUCTION_FIREBIRD_TARGETS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

function argumentValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

const environmentName = (argumentValue('environment') ?? 'DESARROLLO').toUpperCase();
assert.ok(
  environmentName === 'DESARROLLO' || environmentName === 'CALIDAD' || environmentName === 'PRODUCCION',
  'FIREBIRD_CATALOG_ENVIRONMENT_INVALIDO',
);
const environment = environmentName as 'DESARROLLO' | 'CALIDAD' | 'PRODUCCION';
const onlyOrg0 = argumentValue('org0')?.trim().toUpperCase().padStart(2, '0');
const onlyOrg1 = argumentValue('org1')?.trim().toUpperCase().padStart(2, '0');
assert.equal(Boolean(onlyOrg0), Boolean(onlyOrg1), 'ORG0_Y_ORG1_DEBEN_PROPORCIONARSE_JUNTOS');
assert.ok(!onlyOrg0 || /^[A-Z0-9]{2}$/.test(onlyOrg0), 'ORG0_INVALIDA');
assert.ok(!onlyOrg1 || /^[A-Z0-9]{2}$/.test(onlyOrg1), 'ORG1_INVALIDA');

const target = DATABASE_ENVIRONMENTS[environment];
process.env.SQLSERVER_DB = target.sqlDatabase;
process.env.FIREBIRD_DATABASE = target.firebirdDatabase;
if (environment === 'PRODUCCION') {
  const productionTarget = (argumentValue('firebird-target') ?? '').trim().toUpperCase();
  if (productionTarget !== 'AFILIADOS' && productionTarget !== 'QNA1326') {
    throw new Error('PRODUCTION_FIREBIRD_TARGET_REQUERIDO: use AFILIADOS o QNA1326');
  }
  const firebird = PRODUCTION_FIREBIRD_TARGETS[productionTarget as keyof typeof PRODUCTION_FIREBIRD_TARGETS];
  process.env.FIREBIRD_DATABASE = firebird.database;
  process.env.FIREBIRD_HOST = firebird.host;
  process.env.FIREBIRD_PORT = String(firebird.port);
}
const firebirdDatabase = process.env.FIREBIRD_DATABASE!;
process.env.FIREBIRD_CATALOG_ENABLED = 'true';
assertDatabaseEnvironment(environment, process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const { executeSafeQuery, closeFirebirdPool } = await import('../src/db/firebird.js');
const pool = await connectDatabase();

try {
  const request = pool.request();
  let filter = '';
  if (onlyOrg0 && onlyOrg1) {
    request.input('Org0', sql.VarChar(2), onlyOrg0);
    request.input('Org1', sql.VarChar(2), onlyOrg1);
    filter = 'AND Org0=@Org0 AND Org1=@Org1';
  }
  const result = await request.query(`
    SELECT Org0, Org1
    FROM config.FirebirdOrganicaCredential WITH (READCOMMITTED)
    WHERE Activo=1 ${filter}
    ORDER BY Org0, Org1;
  `);
  assert.ok(result.recordset.length > 0, 'FIREBIRD_CATALOG_SIN_CREDENCIALES_PARA_VERIFICAR');

  const checks = [];
  for (const row of result.recordset) {
    const org0 = String(row.Org0).trim();
    const org1 = String(row.Org1).trim();
    try {
      await executeSafeQuery(
        'SELECT 1 AS OK FROM RDB$DATABASE',
        [],
        undefined,
        { org0, org1 },
      );
      const organicaRows = await executeSafeQuery(
        'SELECT DESCRIPCION FROM ORGANICA_1 WHERE CLAVE_ORGANICA_0 = ? AND CLAVE_ORGANICA_1 = ?',
        [org0, org1],
        undefined,
        { org0, org1 },
      );
      checks.push({ org0, org1, connected: true, organicaReadable: true, ok: true, rows: organicaRows.length });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      checks.push({
        org0,
        org1,
        connected: !/user name and password|security database|authentication/i.test(message),
        organicaReadable: false,
        ok: false,
        error: message,
      });
    }
  }

  console.log(JSON.stringify({
    check: 'FIREBIRD_CATALOG_CONNECTION',
    environment,
    sqlDatabase: target.sqlDatabase,
    firebirdDatabase,
    readOnly: true,
    secretsPrinted: false,
    checks,
  }, null, 2));
  assert.equal(checks.some((check) => !check.ok), false, 'FIREBIRD_CATALOG_CONNECTION_FAILED');
  console.log('FIREBIRD_CATALOG_CONNECTION_OK');
} finally {
  await closeFirebirdPool();
  await closeDatabaseConnection();
}
