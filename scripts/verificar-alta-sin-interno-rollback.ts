import 'dotenv/config';
import assert from 'node:assert/strict';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

const ENVIRONMENT = (process.argv.find((arg) => arg.startsWith('--environment='))?.split('=')[1] ?? 'CALIDAD').toUpperCase();
if (ENVIRONMENT !== 'CALIDAD' && ENVIRONMENT !== 'PRODUCCION') throw new Error(`AMBIENTE_NO_PERMITIDO:${ENVIRONMENT}`);
const CONFIRM_FLAG = ENVIRONMENT === 'PRODUCCION' ? '--confirm-prod=SII-ISSSSPEA-PROD' : '--confirm-quality=SII-ISSSSPEA';
if (!process.argv.includes(CONFIRM_FLAG)) throw new Error(`CONFIRMACION_REQUERIDA:${CONFIRM_FLAG}`);

const TARGET = DATABASE_ENVIRONMENTS[ENVIRONMENT];
process.env.SQLSERVER_DB = TARGET.sqlDatabase;
process.env.FIREBIRD_DATABASE = TARGET.firebirdDatabase;
assertDatabaseEnvironment(ENVIRONMENT, process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const pool = await connectDatabase();

try {
  const db = String((await pool.request().query('SELECT DB_NAME() AS Nombre')).recordset[0]?.Nombre ?? '');
  assert.equal(db, TARGET.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  const categoria = (await pool.request().query(`
    SELECT TOP 1 p.CategoriaPuestoOrgId, p.Org0, p.Org1, p.Org2, p.Org3
    FROM afi.CategoriaPuestoOrg p
    JOIN afi.CategoriaPuestoCatalogo c ON c.CategoriaPuestoCatalogoId = p.CategoriaPuestoCatalogoId AND c.Activo = 1
    WHERE p.Org0 = '04' AND p.Org1 = '24' AND p.Org2 = '01' AND p.Org3 = '01'
    ORDER BY p.CategoriaPuestoOrgId;`)).recordset[0];
  if (!categoria) throw new Error('SIN_CATEGORIA_VERSIONADA');

  const curp = `X${Date.now().toString(36).toUpperCase().padEnd(17, 'Z').slice(0, 17)}`;
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const request = new sql.Request(tx)
      .input('curp', sql.VarChar(18), curp)
      .input('cat', sql.BigInt, categoria.CategoriaPuestoOrgId)
      .input('o0', sql.VarChar(30), categoria.Org0)
      .input('o1', sql.VarChar(30), categoria.Org1)
      .input('o2', sql.VarChar(30), categoria.Org2)
      .input('o3', sql.VarChar(30), categoria.Org3);

    const afiliado = await request.query(`
      SET NOCOUNT ON;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = '2026-10-16';
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = N'ROLLBACK_ALTA_SIN_INTERNO';
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = N'ROLLBACK_TEST';

      INSERT INTO afi.Afiliado (folio, apellidoPaterno, apellidoMaterno, nombre, curp, rfc, numeroSeguroSocial, estatus, interno, numValidacion, afiliadosComplete, createdAt, updatedAt)
      OUTPUT INSERTED.id AS id
      VALUES (0, 'ROLLBACK', 'TEST', 'ALTA SIN INTERNO', @curp, 'XAXX010101000', '00000000000', 1, NULL, 1, 0, SYSUTCDATETIME(), SYSUTCDATETIME());
    `);
    const afiliadoId = Number(afiliado.recordset[0].id);

    await new sql.Request(tx)
      .input('afiliadoId', sql.Int, afiliadoId)
      .input('cat', sql.BigInt, categoria.CategoriaPuestoOrgId)
      .input('o0', sql.VarChar(30), categoria.Org0)
      .input('o1', sql.VarChar(30), categoria.Org1)
      .input('o2', sql.VarChar(30), categoria.Org2)
      .input('o3', sql.VarChar(30), categoria.Org3)
      .query(`
        INSERT INTO afi.AfiliadoOrg
          (afiliadoId, claveOrganica0, claveOrganica1, claveOrganica2, claveOrganica3, interno, activo,
           fechaMovAlt, sueldo, otrasPrestaciones, quinquenios, CategoriaPuestoOrgId, createdAt, updatedAt)
        VALUES (@afiliadoId, @o0, @o1, @o2, @o3, NULL, 1, '2026-10-16', 25000, 0, 0, @cat, SYSUTCDATETIME(), SYSUTCDATETIME());
      `);

    const estado = await new sql.Request(tx)
      .input('afiliadoId', sql.Int, afiliadoId)
      .query(`SELECT
        (SELECT COUNT(*) FROM afi.AfiliadoOrg WHERE afiliadoId=@afiliadoId AND CategoriaPuestoOrgId IS NOT NULL) AS afiliadoOrgConCategoria,
        (SELECT COUNT(*) FROM afi.AfiliadoOrgVigente WHERE AfiliadoId=@afiliadoId) AS vigentes;`);
    console.log('ALTA_SIN_INTERNO_ESTADO', JSON.stringify(estado.recordset[0]));

    const duplicado = await new sql.Request(tx)
      .input('curp', sql.VarChar(30), curp)
      .query(`SELECT TOP 1 id FROM afi.Afiliado WITH (UPDLOCK, HOLDLOCK)
        WHERE UPPER(LTRIM(RTRIM(ISNULL(curp, '')))) = UPPER(LTRIM(RTRIM(@curp)));`);
    console.log('DEDUPE_POR_CURP', duplicado.recordset.length === 1 ? 'OK' : 'FALLO');

    console.log('ALTA_SIN_INTERNO_ROLLBACK_OK');
  } finally {
    await tx.rollback().catch(() => undefined);
  }

  const persistidos = (await pool.request()
    .input('curp', sql.VarChar(30), curp)
    .query('SELECT COUNT(*) AS filas FROM afi.Afiliado WHERE curp=@curp;')).recordset[0];
  console.log('persistidos_despues_rollback', Number(persistidos.filas));
} finally {
  await closeDatabaseConnection();
}
