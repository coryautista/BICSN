import assert from 'node:assert/strict';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, resolveSqlDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

const EXECUTE = process.argv.includes('--execute');
const ROLE_NAME = 'ajustes_sistemas';
const ROLE_DESCRIPTION = 'Ajustes operativos exclusivos del area de Sistemas';

const confirmArg = process.argv.find((arg) => arg.startsWith('--confirm-'));
const assignUsernames = process.argv
  .filter((arg) => arg.startsWith('--assign-username='))
  .map((arg) => arg.slice('--assign-username='.length).trim())
  .filter(Boolean);

const confirmValue = confirmArg?.includes('=') ? confirmArg.slice(confirmArg.indexOf('=') + 1) : null;
const environment = confirmValue === DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase
  ? 'PRODUCCION'
  : confirmValue === DATABASE_ENVIRONMENTS.CALIDAD.sqlDatabase
    ? 'CALIDAD'
    : confirmValue === DATABASE_ENVIRONMENTS.DESARROLLO.sqlDatabase
      ? 'DESARROLLO'
      : resolveSqlDatabaseEnvironment(process.env.SQLSERVER_DB ?? '') ?? 'CALIDAD';

if (EXECUTE) {
  const expected = DATABASE_ENVIRONMENTS[environment].sqlDatabase;
  const flag = environment === 'PRODUCCION' ? '--confirm-production' : environment === 'CALIDAD' ? '--confirm-quality' : '--confirm-development';
  assert.equal(confirmArg, `${flag}=${expected}`, `CONFIRMACION_REQUERIDA: ${flag}=${expected}`);
}

process.env.ACTIVE_DATABASE_ENVIRONMENT = environment;
process.env.SQLSERVER_DB = DATABASE_ENVIRONMENTS[environment].sqlDatabase;
process.env.FIREBIRD_DATABASE = DATABASE_ENVIRONMENTS[environment].firebirdDatabase;

const mssql = await import('../src/db/mssql.js');
const pool = await mssql.connectDatabase();
try {
  const database = await new sql.Request(pool).query('SELECT DB_NAME() AS Nombre');
  assert.equal(String(database.recordset[0]?.Nombre), DATABASE_ENVIRONMENTS[environment].sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  const existing = await new sql.Request(pool).input('Name', sql.NVarChar(256), ROLE_NAME)
    .query('SELECT TOP(1) id, name FROM auth.role WHERE name=@Name');
  const roleId = existing.recordset[0]?.id ?? null;

  const assignments: Array<{ username: string; userId: string | null; action: string }> = [];
  for (const username of assignUsernames) {
    const user = await new sql.Request(pool).input('Username', sql.NVarChar(256), username)
      .query('SELECT TOP(1) id, username, normalizedUsername FROM auth.[user] WHERE username=@Username OR normalizedUsername=UPPER(@Username) OR email=@Username');
    assignments.push({ username, userId: user.recordset[0]?.id ?? null, action: user.recordset[0] ? 'ASSIGN' : 'USER_NOT_FOUND' });
  }

  if (EXECUTE) {
    const transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      if (!roleId) {
        await new sql.Request(transaction)
          .input('Name', sql.NVarChar(256), ROLE_NAME)
          .input('Description', sql.NVarChar(500), ROLE_DESCRIPTION)
          .query(`INSERT INTO auth.role(name,description,isSystem,isEntidad)
            VALUES(@Name,@Description,0,0);`);
      }
      const roleRow = await new sql.Request(transaction).input('Name', sql.NVarChar(256), ROLE_NAME)
        .query('SELECT TOP(1) id FROM auth.role WHERE name=@Name');
      const finalRoleId = String(roleRow.recordset[0].id);
      for (const assignment of assignments.filter((item) => item.userId)) {
        await new sql.Request(transaction)
          .input('UserId', sql.UniqueIdentifier, assignment.userId)
          .input('RoleId', sql.UniqueIdentifier, finalRoleId)
          .query(`IF NOT EXISTS(SELECT 1 FROM auth.userRole WHERE userId=@UserId AND roleId=@RoleId)
            INSERT INTO auth.userRole(userId,roleId,createdAt) VALUES(@UserId,@RoleId,SYSUTCDATETIME());`);
      }
      await transaction.commit();
      console.log(JSON.stringify({ environment, execute: true, role: ROLE_NAME, roleCreated: !roleId, assignments }, null, 2));
      console.log('AJUSTES_ROL_SEED_OK');
    } catch (error) {
      await transaction.rollback().catch(() => undefined);
      throw error;
    }
  } else {
    console.log(JSON.stringify({ environment, execute: false, role: ROLE_NAME, roleExists: Boolean(roleId), assignments }, null, 2));
    console.log('AJUSTES_ROL_SEED_DRY_RUN_OK');
  }
} finally {
  await mssql.closeDatabaseConnection();
}
