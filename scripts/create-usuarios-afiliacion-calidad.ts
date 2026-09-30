import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';
import { hashPassword } from '../src/modules/auth/auth.crypto.js';

const EXECUTE = process.argv.includes('--execute');
const CONFIRMED = process.argv.includes('--confirm-quality=SII-ISSSSPEA');
const QUALITY = DATABASE_ENVIRONMENTS.CALIDAD;
const ORGANICA = { org0: '04', org1: '24', org2: '01', org3: '01' };
const USERS = [
  {
    username: 'ISANCHEZ',
    displayName: 'Isadora Sánchez Soto',
    email: 'isanchez@isssspea.gob.mx',
    roleName: 'JEFEDEPARTAMENTO',
    passwordEnv: 'USER_ISANCHEZ_PASSWORD'
  },
  {
    username: 'CMARTINEZ',
    displayName: 'Cynthia Lizeth Martínez Durón',
    email: 'cmartinez@isssspea.gob.mx',
    roleName: 'CAPTURISTA',
    passwordEnv: 'USER_CMARTINEZ_PASSWORD'
  },
  {
    username: 'KVELAZQUEZ',
    displayName: 'Karina Erika Velázquez Guevara',
    email: 'kvelazquez@isssspea.gob.mx',
    roleName: 'CAPTURISTA',
    passwordEnv: 'USER_KVELAZQUEZ_PASSWORD'
  }
] as const;

if (EXECUTE && !CONFIRMED) {
  throw new Error('CONFIRMACION_REQUERIDA: --confirm-quality=SII-ISSSSPEA');
}
if (EXECUTE) {
  for (const user of USERS) {
    if (!process.env[user.passwordEnv]) throw new Error(`PASSWORD_REQUERIDO: ${user.passwordEnv}`);
  }
}

process.env.SQLSERVER_DB = QUALITY.sqlDatabase;
process.env.FIREBIRD_DATABASE = QUALITY.firebirdDatabase;
assertDatabaseEnvironment('CALIDAD', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const pool = await connectDatabase();

try {
  const database = String((await pool.request().query('SELECT DB_NAME() AS Nombre')).recordset[0]?.Nombre ?? '');
  assert.equal(database, QUALITY.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const preflight = await new sql.Request(transaction)
      .input('LockResource', sql.NVarChar(255), 'BICSN:CALIDAD:USUARIOS:04:24:01:01')
      .query(`
        SET NOCOUNT ON;
        DECLARE @LockResult INT;
        EXEC @LockResult=sys.sp_getapplock
          @Resource=@LockResource,@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
        IF @LockResult<0 THROW 51901,'USUARIOS_CALIDAD_LOCK_UNAVAILABLE',1;

        SELECT CAST(id AS NVARCHAR(50)) id,normalizedName
        FROM auth.role WHERE normalizedName IN ('JEFEDEPARTAMENTO','CAPTURISTA');

        SELECT CAST(id AS NVARCHAR(50)) id,normalizedUsername,normalizedEmail,
          idOrganica0,idOrganica1,idOrganica2,idOrganica3
        FROM auth.[user]
        WHERE normalizedUsername IN ('ISANCHEZ','CMARTINEZ','KVELAZQUEZ')
          OR normalizedEmail IN ('ISANCHEZ@ISSSSPEA.GOB.MX','CMARTINEZ@ISSSSPEA.GOB.MX','KVELAZQUEZ@ISSSSPEA.GOB.MX');
      `);

    const roles = preflight.recordsets[0] as { id: string; normalizedName: string }[];
    assert.equal(roles.length, 2, 'ROLES_REQUERIDOS_INCOMPLETOS');
    const existing = preflight.recordsets[1] as {
      id: string; normalizedUsername: string; normalizedEmail: string;
      idOrganica0: string; idOrganica1: string; idOrganica2: string; idOrganica3: string;
    }[];

    for (const row of existing) {
      const target = USERS.find((user) => user.username === row.normalizedUsername);
      assert.ok(target, `USUARIO_O_CORREO_EN_CONFLICTO:${row.normalizedUsername || row.normalizedEmail}`);
      assert.equal(row.normalizedEmail, target.email.toUpperCase(), `CORREO_EN_CONFLICTO:${target.username}`);
    }

    const operations: { username: string; operation: 'INSERT' | 'UPDATE' }[] = [];
    for (const user of USERS) {
      const current = existing.find((row) => row.normalizedUsername === user.username);
      operations.push({ username: user.username, operation: current ? 'UPDATE' : 'INSERT' });
      if (!EXECUTE) continue;

      const password = process.env[user.passwordEnv] as string;
      const { hash, algo } = await hashPassword(password);
      const userId = current?.id ?? randomUUID().toUpperCase();
      const request = new sql.Request(transaction)
        .input('Id', sql.UniqueIdentifier, userId)
        .input('Username', sql.NVarChar(100), user.username)
        .input('Email', sql.NVarChar(320), user.email)
        .input('PasswordHash', sql.NVarChar(512), hash)
        .input('PasswordAlgo', sql.NVarChar(50), algo)
        .input('DisplayName', sql.NVarChar(255), user.displayName)
        .input('Org0', sql.NVarChar(2), ORGANICA.org0)
        .input('Org1', sql.NVarChar(2), ORGANICA.org1)
        .input('Org2', sql.NVarChar(2), ORGANICA.org2)
        .input('Org3', sql.NVarChar(2), ORGANICA.org3);

      if (current) {
        await request.query(`
          UPDATE auth.[user] SET username=@Username,email=@Email,passwordHash=@PasswordHash,
            passwordAlgo=@PasswordAlgo,passwordUpdatedAt=SYSUTCDATETIME(),displayName=@DisplayName,
            idOrganica0=@Org0,idOrganica1=@Org1,idOrganica2=@Org2,idOrganica3=@Org3,
            isLockedOut=0,lockoutEndAt=NULL,accessFailedCount=0,updatedAt=SYSUTCDATETIME()
          WHERE id=@Id;
        `);
      } else {
        await request.query(`
          INSERT INTO auth.[user] (
            id,username,email,passwordHash,passwordAlgo,passwordUpdatedAt,isEmailConfirmed,
            phoneNumber,isPhoneConfirmed,twoFactorEnabled,totpSecret,isLockedOut,lockoutEndAt,
            accessFailedCount,lastLoginAt,createdAt,updatedAt,displayName,photoPath,
            idOrganica0,idOrganica1,idOrganica2,idOrganica3
          ) VALUES (
            @Id,@Username,@Email,@PasswordHash,@PasswordAlgo,SYSUTCDATETIME(),0,
            NULL,0,0,NULL,0,NULL,0,NULL,SYSUTCDATETIME(),SYSUTCDATETIME(),@DisplayName,NULL,
            @Org0,@Org1,@Org2,@Org3
          );
        `);
      }

      const roleId = roles.find((role) => role.normalizedName === user.roleName)?.id;
      assert.ok(roleId, `ROL_NO_ENCONTRADO:${user.roleName}`);
      await new sql.Request(transaction)
        .input('UserId', sql.UniqueIdentifier, userId)
        .input('RoleId', sql.UniqueIdentifier, roleId)
        .query(`
          DELETE FROM auth.userRole WHERE userId=@UserId AND roleId<>@RoleId;
          IF NOT EXISTS (SELECT 1 FROM auth.userRole WHERE userId=@UserId AND roleId=@RoleId)
            INSERT INTO auth.userRole (userId,roleId) VALUES (@UserId,@RoleId);
        `);
    }

    if (EXECUTE) await transaction.commit(); else await transaction.rollback();
    console.log(JSON.stringify({
      mode: EXECUTE ? 'EXECUTE' : 'PREVIEW',
      database,
      organica: '04/24/01/01',
      operations
    }, null, 2));
    console.log(`CREATE_USUARIOS_AFILIACION_CALIDAD_${EXECUTE ? 'OK' : 'PREVIEW_OK'}`);
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  }
} finally {
  await closeDatabaseConnection();
}
