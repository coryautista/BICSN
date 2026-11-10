import 'dotenv/config';
import assert from 'node:assert/strict';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

/**
 * Verificacion de solo lectura efectiva: ejecuta las rutas criticas de alta y baja
 * dentro de una transaccion y hace ROLLBACK. No persiste datos.
 *
 *   tsx scripts/verificar-alta-produccion-rollback.ts --confirm-prod=SII-ISSSSPEA-PROD
 */
const CONFIRMED = process.argv.includes('--confirm-prod=SII-ISSSSPEA-PROD');
if (!CONFIRMED) throw new Error('CONFIRMACION_REQUERIDA:--confirm-prod=SII-ISSSSPEA-PROD');

const PROD = DATABASE_ENVIRONMENTS.PRODUCCION;
process.env.SQLSERVER_DB = PROD.sqlDatabase;
process.env.FIREBIRD_DATABASE = PROD.firebirdDatabase;
assertDatabaseEnvironment('PRODUCCION', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const pool = await connectDatabase();

try {
  const db = String((await pool.request().query('SELECT DB_NAME() AS Nombre')).recordset[0]?.Nombre ?? '');
  assert.equal(db, PROD.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  const categoria = (await pool.request().query(`
    SELECT TOP 1 p.CategoriaPuestoOrgId, p.Org0, p.Org1, p.Org2, p.Org3, c.CategoriaPuestoCatalogoId
    FROM afi.CategoriaPuestoOrg p
    JOIN afi.CategoriaPuestoCatalogo c ON c.CategoriaPuestoCatalogoId = p.CategoriaPuestoCatalogoId AND c.Activo = 1
    WHERE p.Org0 = '04' AND p.Org1 = '24' AND p.Org2 = '01' AND p.Org3 = '01'
    ORDER BY p.CategoriaPuestoOrgId;`)).recordset[0];
  if (!categoria) throw new Error('SIN_CATEGORIA_VERSIONADA');

  const invalidas = (await pool.request().query(`
    SET NOCOUNT ON;
    DECLARE @FechaEfectiva DATE = CONVERT(DATE, GETDATE());
    SELECT COUNT(*) AS total FROM afi.CategoriaPuestoOrg p
    LEFT JOIN afi.CategoriaPuestoCatalogo c ON c.CategoriaPuestoCatalogoId = p.CategoriaPuestoCatalogoId
    WHERE p.Org0='04' AND p.Org1='24' AND (
      p.CategoriaPuestoCatalogoId IS NULL OR c.CategoriaPuestoCatalogoId IS NULL OR c.Activo <> 1
      OR CONVERT(DATE, p.VigenciaInicio) > @FechaEfectiva
      OR (p.VigenciaFin IS NOT NULL AND CONVERT(DATE, p.VigenciaFin) < @FechaEfectiva)
      OR UPPER(LTRIM(RTRIM(p.Org0))) <> UPPER(LTRIM(RTRIM(c.Org0)))
      OR UPPER(LTRIM(RTRIM(p.Org1))) <> UPPER(LTRIM(RTRIM(c.Org1)))
      OR ISNULL(UPPER(LTRIM(RTRIM(p.Org2))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(c.Org2))), '<NULL>')
      OR ISNULL(UPPER(LTRIM(RTRIM(p.Org3))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(c.Org3))), '<NULL>')
    );`)).recordset[0];
  console.log('categorias_invalidas_trigger', Number(invalidas.total));

  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const base = new sql.Request(tx)
      .input('cat', sql.BigInt, categoria.CategoriaPuestoOrgId)
      .input('o0', sql.Char(2), categoria.Org0)
      .input('o1', sql.Char(2), categoria.Org1)
      .input('o2', sql.Char(2), categoria.Org2)
      .input('o3', sql.Char(2), categoria.Org3);

    await base.query(`
      SET NOCOUNT ON;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = '2026-10-16';
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = N'ROLLBACK_ALTA_PROD_TEST';
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = N'ROLLBACK_TEST';

      INSERT INTO afi.AfiliadoOrgVigente
        (AfiliadoId, Interno, ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3,
         CategoriaPuestoOrgId, SueldoBrutoMensual, Porcentaje, Bc, Estado, FechaInicio, CreatedBy)
      SELECT NULL, 999991, @o0, @o1, @o2, @o3, @cat, 25000, 0, 'B', 'ACTIVA', '2026-10-16', 'ROLLBACK_TEST';
      SELECT 'ALTA_VIGENTE_OK' AS resultado, COUNT(*) AS filas FROM afi.AfiliadoOrgVigente WHERE Interno = 999991;

      INSERT INTO afi.AfiliadoOrg
        (afiliadoId, claveOrganica0, claveOrganica1, claveOrganica2, claveOrganica3, interno, activo,
         fechaMovAlt, sueldo, otrasPrestaciones, quinquenios, CategoriaPuestoOrgId, createdAt, updatedAt)
      VALUES
        (86, @o0, @o1, @o2, @o3, 999991, 0, '2026-10-16', 25000, 0, 0, NULL, SYSUTCDATETIME(), SYSUTCDATETIME());
      SELECT 'BAJA_CATEGORIA_NULL_OK' AS resultado, COUNT(*) AS filas FROM afi.AfiliadoOrg WHERE interno = 999991;

      INSERT INTO afi.AfiliadoOrg
        (afiliadoId, claveOrganica0, claveOrganica1, claveOrganica2, claveOrganica3, interno, activo,
         fechaMovAlt, sueldo, otrasPrestaciones, quinquenios, CategoriaPuestoOrgId, createdAt, updatedAt)
      VALUES
        (86, @o0, @o1, @o2, @o3, 999992, 0, '2026-10-16', 25000, 0, 0, @cat, SYSUTCDATETIME(), SYSUTCDATETIME());
      SELECT 'MOVIMIENTO_CATEGORIA_OK' AS resultado, COUNT(*) AS filas FROM afi.AfiliadoOrg WHERE interno = 999992;

      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = NULL;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = NULL;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = NULL;
    `);

    const results = ((await base.query('SELECT 1')) as any).recordsets;
    void results;
    console.log('ROLLBACK_TEST_OK');
  } catch (error: any) {
    console.log('ROLLBACK_TEST_FAIL', error.message);
    throw error;
  } finally {
    await tx.rollback().catch(() => undefined);
  }

  const persistidos = (await pool.request().query(`
    SELECT (SELECT COUNT(*) FROM afi.AfiliadoOrgVigente WHERE Interno IN (999991,999992)) AS vigentes,
           (SELECT COUNT(*) FROM afi.AfiliadoOrg WHERE interno IN (999991,999992)) AS afiliadoorg;`)).recordset[0];
  console.log('persistidos_despues_rollback', JSON.stringify(persistidos));
} finally {
  await closeDatabaseConnection();
}
