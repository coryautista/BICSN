import assert from 'node:assert/strict';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

const production = DATABASE_ENVIRONMENTS.PRODUCCION;
process.env.SQLSERVER_DB = production.sqlDatabase;
process.env.FIREBIRD_DATABASE = production.firebirdDatabase;
assertDatabaseEnvironment('PRODUCCION', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const pool = await connectDatabase();

try {
  const metadata = await pool.request().query(`
    SELECT DB_NAME() AS BaseDatos,
      CASE WHEN OBJECT_ID(N'config.FirebirdOrganicaCredential', N'U') IS NULL THEN 0 ELSE 1 END AS TablaExiste,
      CASE WHEN COL_LENGTH(N'config.FirebirdOrganicaCredential', N'RolFirebirdEntidad') IS NULL THEN 0 ELSE 1 END AS RolEntidadExiste;

    SELECT c.name AS Columna, t.name AS Tipo, c.max_length AS Longitud, c.is_nullable AS Nulleable
    FROM sys.columns c
    JOIN sys.types t ON t.user_type_id=c.user_type_id
    WHERE c.object_id=OBJECT_ID(N'config.FirebirdOrganicaCredential')
    ORDER BY c.column_id;
  `);
  const state = metadata.recordsets[0][0];
  assert.equal(String(state?.BaseDatos), production.sqlDatabase, 'Destino SQL de Produccion invalido');
  assert.equal(Number(state?.TablaExiste), 1, 'FIREBIRD_CATALOG_TABLA_FALTANTE');
  assert.equal(Number(state?.RolEntidadExiste), 1, 'FIREBIRD_CATALOG_ROL_ENTIDAD_FALTANTE');

  const expectedColumns = [
    ['Org0', 'varchar', 2, false],
    ['Org1', 'varchar', 2, false],
    ['UsuarioFirebird', 'varchar', 64, false],
    ['SecretoCifrado', 'varbinary', -1, false],
    ['RolFirebird', 'varchar', 64, true],
    ['Activo', 'bit', 1, false],
    ['FechaAlta', 'datetime2', 8, false],
    ['FechaRotacion', 'datetime2', 8, true],
    ['RolFirebirdEntidad', 'varchar', 64, true],
  ];
  const actualColumns = metadata.recordsets[1].map((row) => [
    String(row.Columna), String(row.Tipo), Number(row.Longitud), Boolean(row.Nulleable),
  ]);
  assert.deepEqual(actualColumns, expectedColumns, 'FIREBIRD_CATALOG_FIRMA_INVALIDA');

  const coverageResult = await pool.request().query(`
    SELECT
      COUNT_BIG(*) AS Total,
      COALESCE(SUM(CONVERT(BIGINT, CASE WHEN Activo=1 THEN 1 ELSE 0 END)),0) AS Activas,
      COALESCE(SUM(CONVERT(BIGINT, CASE WHEN Activo=0 THEN 1 ELSE 0 END)),0) AS Inactivas,
       COALESCE(SUM(CONVERT(BIGINT, CASE WHEN Activo=1 AND DATALENGTH(SecretoCifrado)>0
         AND NULLIF(LTRIM(RTRIM(UsuarioFirebird)), '') IS NOT NULL
         AND NULLIF(LTRIM(RTRIM(RolFirebird)), '') IS NOT NULL
         AND NULLIF(LTRIM(RTRIM(RolFirebirdEntidad)), '') IS NOT NULL THEN 1 ELSE 0 END)),0) AS ActivasCompletas,
       COALESCE(SUM(CONVERT(BIGINT, CASE WHEN Activo=1 AND (DATALENGTH(SecretoCifrado)=0
         OR NULLIF(LTRIM(RTRIM(UsuarioFirebird)), '') IS NULL
         OR NULLIF(LTRIM(RTRIM(RolFirebird)), '') IS NULL
         OR NULLIF(LTRIM(RTRIM(RolFirebirdEntidad)), '') IS NULL) THEN 1 ELSE 0 END)),0) AS ActivasIncompletas
    FROM config.FirebirdOrganicaCredential WITH (READCOMMITTED);

    WITH Esperadas AS (
      SELECT DISTINCT
        UPPER(RIGHT('0'+LTRIM(RTRIM(CONVERT(VARCHAR(10), idOrganica0))),2)) AS Org0,
        UPPER(RIGHT('0'+LTRIM(RTRIM(CONVERT(VARCHAR(10), idOrganica1))),2)) AS Org1
      FROM auth.[user] WITH (READCOMMITTED)
      WHERE idOrganica0 IS NOT NULL AND idOrganica1 IS NOT NULL
    )
    SELECT e.Org0,e.Org1,CASE WHEN c.Org0 IS NULL THEN 0 ELSE 1 END AS Configurada
    FROM Esperadas e
    LEFT JOIN config.FirebirdOrganicaCredential c ON c.Org0=e.Org0 AND c.Org1=e.Org1 AND c.Activo=1
    ORDER BY e.Org0,e.Org1;
  `);
  const coverage = coverageResult.recordset[0];
  const scopes = coverageResult.recordsets[1].map((row) => ({
    org0: String(row.Org0), org1: String(row.Org1), configured: Boolean(row.Configurada),
  }));

  console.log(JSON.stringify({
    check: 'PRODUCCION_FIREBIRD_CATALOG_PREFLIGHT',
    environment: 'PRODUCCION',
    readOnly: true,
    sqlDatabase: production.sqlDatabase,
    firebirdDatabase: production.firebirdDatabase,
    schema: { table: 'config.FirebirdOrganicaCredential', columns: expectedColumns.map(([name]) => name), valid: true },
    credentialCoverage: {
      total: Number(coverage.Total),
      active: Number(coverage.Activas),
      inactive: Number(coverage.Inactivas),
      activeComplete: Number(coverage.ActivasCompletas),
      activeIncomplete: Number(coverage.ActivasIncompletas),
      expectedScopes: scopes.length,
      missingScopes: scopes.filter((scope) => !scope.configured).map(({ org0, org1 }) => `${org0}/${org1}`),
    },
    secretsRead: false,
    secretsDecrypted: false,
  }, null, 2));
  assert.equal(Number(coverage.ActivasIncompletas), 0, 'FIREBIRD_CATALOG_CREDENCIALES_ACTIVAS_INCOMPLETAS');
  assert.equal(scopes.filter((scope) => !scope.configured).length, 0, 'FIREBIRD_CATALOG_ORGANICAS_SIN_CREDENCIAL');
  console.log('PRODUCCION_FIREBIRD_CATALOG_PREFLIGHT_READONLY_OK');
} finally {
  await closeDatabaseConnection();
}
