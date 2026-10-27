import 'dotenv/config';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

const target = DATABASE_ENVIRONMENTS.CALIDAD;
process.env.SQLSERVER_DB = target.sqlDatabase;
process.env.FIREBIRD_DATABASE = target.firebirdDatabase;
assertDatabaseEnvironment('CALIDAD', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);
const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const pool = await connectDatabase();
try {
  const result = await pool.request().query(`
    SELECT DB_NAME() AS BaseDatos;
    SELECT (SELECT COUNT(*) FROM afi.CategoriaPuestoCatalogo WHERE Org0='04' AND Org1='B2' AND Org2='01' AND Org3='01') Catalogos,
      (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE Org0='04' AND Org1='B2' AND Org2='01' AND Org3='01') Categorias,
      (SELECT COUNT(*) FROM afi.AfiliadoOrg WHERE claveOrganica0='04' AND claveOrganica1='B2' AND claveOrganica2='01' AND claveOrganica3='01') AfiliadoOrgs;
    SELECT u.normalizedUsername, u.normalizedEmail, u.idOrganica0,u.idOrganica1,u.idOrganica2,u.idOrganica3
      FROM auth.[user] u WHERE u.normalizedUsername IN ('CAPTURA_AMOVEA','RESPONSABLE_AMOVEA')
      OR u.normalizedEmail IN ('CAPTURA.AMOVEA@TEMPORAL.INVALID','RESPONSABLE.AMOVEA@TEMPORAL.INVALID');
    SELECT normalizedName,isEntidad FROM auth.role WHERE normalizedName IN ('CAPTURISTA','JEFEDEPARTAMENTO');
    SELECT Org0,Org1,Activo FROM config.FirebirdOrganicaCredential WHERE Org0='04' AND Org1='B2';
  `);
  if (result.recordsets[0][0].BaseDatos !== target.sqlDatabase) throw new Error('DESTINO_SQL_NO_PERMITIDO');
  console.log(
    JSON.stringify(
      {
        database: result.recordsets[0][0],
        organica: result.recordsets[1][0],
        users: result.recordsets[2],
        roles: result.recordsets[3],
        firebird: result.recordsets[4],
      },
      null,
      2,
    ),
  );
} finally {
  await closeDatabaseConnection();
}
