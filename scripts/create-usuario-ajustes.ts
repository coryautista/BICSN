import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS } from '../src/config/databaseEnvironments.js';
import { hashPassword } from '../src/modules/auth/auth.crypto.js';

const EXECUTE = process.argv.includes('--execute');
const USERNAME = 'omg';
const PASSWORD = 'papas';
const EMAIL = 'omg@isssspea.gob.mx';
const DISPLAY_NAME = 'Usuario Ajustes Sistemas';
const ORG = { org0: '04', org1: '24', org2: '01', org3: '01' };
const ROLE_NAME = 'ajustes_sistemas';

const confirmArg = process.argv.find((arg) => arg.startsWith('--confirm-'));
const confirmValue = confirmArg?.includes('=') ? confirmArg.slice(confirmArg.indexOf('=') + 1) : null;
const environment = confirmValue === DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase
  ? 'PRODUCCION'
  : confirmValue === DATABASE_ENVIRONMENTS.DESARROLLO.sqlDatabase
    ? 'DESARROLLO'
    : 'CALIDAD';

if (EXECUTE) {
  const expected = DATABASE_ENVIRONMENTS[environment].sqlDatabase;
  const flag = environment === 'PRODUCCION' ? '--confirm-production' : environment === 'DESARROLLO' ? '--confirm-development' : '--confirm-quality';
  assert.equal(confirmArg, `${flag}=${expected}`, `CONFIRMACION_REQUERIDA: ${flag}=${expected}`);
}

process.env.ACTIVE_DATABASE_ENVIRONMENT = environment;
process.env.SQLSERVER_DB = DATABASE_ENVIRONMENTS[environment].sqlDatabase;
process.env.FIREBIRD_DATABASE = DATABASE_ENVIRONMENTS[environment].firebirdDatabase;

const mssql = await import('../src/db/mssql.js');
const pool = await mssql.connectDatabase();

async function setSessionContext(tx: sql.Transaction, key: string, value: string, length = 200) {
  await new sql.Request(tx).input('value', sql.NVarChar(length), value)
    .batch(`EXEC sp_set_session_context @key=N'${key}', @value=@value;`);
}

try {
  const database = await new sql.Request(pool).query('SELECT DB_NAME() AS Nombre');
  assert.equal(String(database.recordset[0]?.Nombre), DATABASE_ENVIRONMENTS[environment].sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  const roleRow = await new sql.Request(pool).input('Name', sql.NVarChar(256), ROLE_NAME)
    .query('SELECT TOP(1) id FROM auth.role WHERE name=@Name');
  if (!roleRow.recordset[0]) {
    throw new Error(`ROL_NO_ENCONTRADO:${ROLE_NAME} en ${DATABASE_ENVIRONMENTS[environment].sqlDatabase}. Ejecute primero seed:rol:ajustes:sistemas.`);
  }
  const roleId = String(roleRow.recordset[0].id);

  const existing = await new sql.Request(pool).input('Username', sql.NVarChar(256), USERNAME)
    .query('SELECT TOP(1) id FROM auth.[user] WHERE username=@Username');
  const existingUserId = existing.recordset[0]?.id ?? null;

  if (!EXECUTE) {
    console.log(JSON.stringify({ environment, execute: false, username: USERNAME, org: ORG, role: ROLE_NAME, userExists: Boolean(existingUserId), action: existingUserId ? 'UPDATE' : 'INSERT' }, null, 2));
    console.log('AJUSTES_USUARIO_DRY_RUN_OK');
  } else {
    const { hash, algo } = await hashPassword(PASSWORD);
    const userId = existingUserId ?? randomUUID().toUpperCase();
    const tx = new sql.Transaction(pool);
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      for (const [key, value] of [
        ['userId', String(userId)], ['userName', USERNAME], ['appName', 'script'],
        ['ip', '127.0.0.1'], ['userAgent', 'create-usuario-ajustes'], ['requestId', randomUUID()]
      ] as const) await setSessionContext(tx, key, value);

      if (existingUserId) {
        await new sql.Request(tx)
          .input('Id', sql.UniqueIdentifier, userId)
          .input('PasswordHash', sql.NVarChar(512), hash)
          .input('PasswordAlgo', sql.NVarChar(50), algo)
          .input('DisplayName', sql.NVarChar(255), DISPLAY_NAME)
          .input('Org0', sql.NVarChar(10), ORG.org0).input('Org1', sql.NVarChar(10), ORG.org1)
          .input('Org2', sql.NVarChar(10), ORG.org2).input('Org3', sql.NVarChar(10), ORG.org3)
          .query(`UPDATE auth.[user] SET passwordHash=@PasswordHash,passwordAlgo=@PasswordAlgo,passwordUpdatedAt=SYSUTCDATETIME(),
            displayName=@DisplayName,idOrganica0=@Org0,idOrganica1=@Org1,idOrganica2=@Org2,idOrganica3=@Org3,
            isLockedOut=0,lockoutEndAt=NULL,accessFailedCount=0,updatedAt=SYSUTCDATETIME()
            WHERE id=@Id;`);
      } else {
        await new sql.Request(tx)
          .input('Id', sql.UniqueIdentifier, userId)
          .input('Username', sql.NVarChar(100), USERNAME)
          .input('Email', sql.NVarChar(320), EMAIL)
          .input('PasswordHash', sql.NVarChar(512), hash)
          .input('PasswordAlgo', sql.NVarChar(50), algo)
          .input('DisplayName', sql.NVarChar(255), DISPLAY_NAME)
          .input('Org0', sql.NVarChar(10), ORG.org0).input('Org1', sql.NVarChar(10), ORG.org1)
          .input('Org2', sql.NVarChar(10), ORG.org2).input('Org3', sql.NVarChar(10), ORG.org3)
          .query(`INSERT INTO auth.[user](id,username,email,passwordHash,passwordAlgo,passwordUpdatedAt,isEmailConfirmed,
            isPhoneConfirmed,twoFactorEnabled,isLockedOut,accessFailedCount,createdAt,updatedAt,displayName,idOrganica0,idOrganica1,idOrganica2,idOrganica3)
            VALUES(@Id,@Username,@Email,@PasswordHash,@PasswordAlgo,SYSUTCDATETIME(),1,0,0,0,0,SYSUTCDATETIME(),SYSUTCDATETIME(),@DisplayName,@Org0,@Org1,@Org2,@Org3);`);
      }

      await new sql.Request(tx)
        .input('UserId', sql.UniqueIdentifier, userId)
        .input('RoleId', sql.UniqueIdentifier, roleId)
        .query(`IF NOT EXISTS(SELECT 1 FROM auth.userRole WHERE userId=@UserId AND roleId=@RoleId)
          INSERT INTO auth.userRole(userId,roleId,createdAt) VALUES(@UserId,@RoleId,SYSUTCDATETIME());`);

      await tx.commit();
      console.log(JSON.stringify({ environment, execute: true, username: USERNAME, userId: String(userId), org: ORG, role: ROLE_NAME, action: existingUserId ? 'UPDATE' : 'INSERT' }, null, 2));
      console.log('AJUSTES_USUARIO_OK');
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      throw error;
    }
  }
} finally {
  await mssql.closeDatabaseConnection();
}
