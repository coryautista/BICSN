import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';
import { hashPassword } from '../src/modules/auth/auth.crypto.js';

/**
 * Alta de usuarios Captura_/Responsable_ para las entidades AGEEA (04/B0),
 * SESA (04/56), UTC (04/26) y UTMA (04/57) en Calidad.
 *
 *   tsx scripts/create-usuarios-entidades-calidad.ts                  (preview)
 *   tsx scripts/create-usuarios-entidades-calidad.ts --execute --confirm-quality=SII-ISSSSPEA
 *
 * Contraseñas por variable de entorno (mínimo 8 caracteres):
 *   USER_RESPONSABLE_AGEEA_PASSWORD, USER_CAPTURA_AGEEA_PASSWORD,
 *   USER_RESPONSABLE_SESA_PASSWORD,  USER_CAPTURA_SESA_PASSWORD,
 *   USER_RESPONSABLE_UTC_PASSWORD,   USER_CAPTURA_UTC_PASSWORD,
 *   USER_RESPONSABLE_UTMA_PASSWORD,  USER_CAPTURA_UTMA_PASSWORD
 */
const EXECUTE = process.argv.includes('--execute');
const CONFIRMED = process.argv.includes('--confirm-quality=SII-ISSSSPEA');
const QUALITY = DATABASE_ENVIRONMENTS.CALIDAD;

interface EntidadUsuarios {
  codigo: string;
  nombre: string;
  org1: string;
  users: readonly { username: string; displayName: string; email: string; roleName: 'CAPTURISTA' | 'JEFEDEPARTAMENTO'; passwordEnv: string }[];
}

const ENTIDADES: readonly EntidadUsuarios[] = [
  {
    codigo: 'AGEEA', nombre: 'AGENCIA DE ENERGIA', org1: 'B0',
    users: [
      { username: 'Responsable_AGEEA', displayName: 'USUARIO RESPONSABLE AGEEA', email: 'responsable.ageea@temporal.invalid', roleName: 'JEFEDEPARTAMENTO', passwordEnv: 'USER_RESPONSABLE_AGEEA_PASSWORD' },
      { username: 'Captura_AGEEA', displayName: 'USUARIO CAPTURA AGEEA', email: 'captura.ageea@temporal.invalid', roleName: 'CAPTURISTA', passwordEnv: 'USER_CAPTURA_AGEEA_PASSWORD' },
    ],
  },
  {
    codigo: 'SESA', nombre: 'SRIA. EJECUTIVA SISTEMA ANTICORRUPCION', org1: '56',
    users: [
      { username: 'Responsable_SESA', displayName: 'USUARIO RESPONSABLE SESA', email: 'responsable.sesa@temporal.invalid', roleName: 'JEFEDEPARTAMENTO', passwordEnv: 'USER_RESPONSABLE_SESA_PASSWORD' },
      { username: 'Captura_SESA', displayName: 'USUARIO CAPTURA SESA', email: 'captura.sesa@temporal.invalid', roleName: 'CAPTURISTA', passwordEnv: 'USER_CAPTURA_SESA_PASSWORD' },
    ],
  },
  {
    codigo: 'UTC', nombre: 'UNIVERSIDAD TECNOLOGICA DE CALVILLO', org1: '26',
    users: [
      { username: 'Responsable_UTC', displayName: 'USUARIO RESPONSABLE UTC', email: 'responsable.utc@temporal.invalid', roleName: 'JEFEDEPARTAMENTO', passwordEnv: 'USER_RESPONSABLE_UTC_PASSWORD' },
      { username: 'Captura_UTC', displayName: 'USUARIO CAPTURA UTC', email: 'captura.utc@temporal.invalid', roleName: 'CAPTURISTA', passwordEnv: 'USER_CAPTURA_UTC_PASSWORD' },
    ],
  },
  {
    codigo: 'UTMA', nombre: 'UNIVERSIDAD TEC. METROPOLITANA DE AGS.', org1: '57',
    users: [
      { username: 'Responsable_UTMA', displayName: 'USUARIO RESPONSABLE UTMA', email: 'responsable.utma@temporal.invalid', roleName: 'JEFEDEPARTAMENTO', passwordEnv: 'USER_RESPONSABLE_UTMA_PASSWORD' },
      { username: 'Captura_UTMA', displayName: 'USUARIO CAPTURA UTMA', email: 'captura.utma@temporal.invalid', roleName: 'CAPTURISTA', passwordEnv: 'USER_CAPTURA_UTMA_PASSWORD' },
    ],
  },
];

const TODOS = ENTIDADES.flatMap((entidad) =>
  entidad.users.map((user) => ({ ...user, org0: '04', org1: entidad.org1, org2: '01', org3: '01' })),
);

if (EXECUTE && !CONFIRMED) {
  throw new Error('CONFIRMACION_REQUERIDA:--confirm-quality=SII-ISSSSPEA');
}
if (EXECUTE) {
  for (const user of TODOS) {
    const password = process.env[user.passwordEnv];
    if (!password || password.length < 8) {
      throw new Error(`PASSWORD_REQUERIDO_MIN_8:${user.passwordEnv}`);
    }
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

  const usernames = TODOS.map((u) => u.username.toUpperCase());
  const emails = TODOS.map((u) => u.email.toUpperCase());
  const inUsuarios = usernames.map((_, i) => `@u${i}`).join(',');
  const inEmails = emails.map((_, i) => `@e${i}`).join(',');

  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const preflight = new sql.Request(transaction).input(
      'LockResource',
      sql.NVarChar(255),
      'BICSN:CALIDAD:USUARIOS:04:ENTIDADES-AGEEA-SESA-UTC-UTMA',
    );
    usernames.forEach((value, i) => preflight.input(`u${i}`, sql.NVarChar(150), value));
    emails.forEach((value, i) => preflight.input(`e${i}`, sql.NVarChar(320), value));
    const resultado = await preflight.query(`
        SET NOCOUNT ON;
        DECLARE @LockResult INT;
        EXEC @LockResult=sys.sp_getapplock
          @Resource=@LockResource,@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
        IF @LockResult<0 THROW 51901,'USUARIOS_ENTIDADES_CALIDAD_LOCK_UNAVAILABLE',1;

        SELECT CAST(id AS NVARCHAR(50)) id, normalizedName, isEntidad
        FROM auth.role WHERE normalizedName IN ('JEFEDEPARTAMENTO','CAPTURISTA');

        SELECT CAST(id AS NVARCHAR(50)) id, normalizedUsername, normalizedEmail,
          idOrganica0, idOrganica1, idOrganica2, idOrganica3
        FROM auth.[user]
        WHERE normalizedUsername IN (${inUsuarios}) OR normalizedEmail IN (${inEmails});
      `);

    const roles = resultado.recordsets[0] as { id: string; normalizedName: string; isEntidad: boolean }[];
    assert.equal(roles.length, 2, 'ROLES_REQUERIDOS_INCOMPLETOS');
    for (const role of roles) {
      assert.equal(Boolean(role.isEntidad), true, `ROL_NO_ES_ENTIDAD:${role.normalizedName}`);
    }

    const existing = resultado.recordsets[1] as {
      id: string; normalizedUsername: string; normalizedEmail: string;
      idOrganica0: string; idOrganica1: string; idOrganica2: string; idOrganica3: string;
    }[];

    for (const row of existing) {
      const target = TODOS.find((user) => user.username.toUpperCase() === row.normalizedUsername);
      assert.ok(target, `USUARIO_O_CORREO_EN_CONFLICTO:${row.normalizedUsername || row.normalizedEmail}`);
      assert.equal(row.normalizedEmail, target.email.toUpperCase(), `CORREO_EN_CONFLICTO:${target.username}`);
      assert.equal(
        `${row.idOrganica0}/${row.idOrganica1}/${row.idOrganica2}/${row.idOrganica3}`,
        `${target.org0}/${target.org1}/${target.org2}/${target.org3}`,
        `ORGANICA_EN_CONFLICTO:${target.username}`,
      );
    }

    const operations: { username: string; organica: string; rol: string; operation: 'INSERT' | 'UPDATE' }[] = [];
    for (const user of TODOS) {
      const current = existing.find((row) => row.normalizedUsername === user.username.toUpperCase());
      operations.push({
        username: user.username,
        organica: `${user.org0}/${user.org1}/${user.org2}/${user.org3}`,
        rol: user.roleName,
        operation: current ? 'UPDATE' : 'INSERT',
      });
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
        .input('Org0', sql.NVarChar(2), user.org0)
        .input('Org1', sql.NVarChar(2), user.org1)
        .input('Org2', sql.NVarChar(2), user.org2)
        .input('Org3', sql.NVarChar(2), user.org3);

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
        .input('RoleId', sql.UniqueIdentifier, roleId).query(`
          DELETE FROM auth.userRole WHERE userId=@UserId AND roleId<>@RoleId;
          IF NOT EXISTS (SELECT 1 FROM auth.userRole WHERE userId=@UserId AND roleId=@RoleId)
            INSERT INTO auth.userRole (userId,roleId) VALUES (@UserId,@RoleId);
        `);
    }

    const post = new sql.Request(transaction);
    usernames.forEach((value, i) => post.input(`u${i}`, sql.NVarChar(150), value));
    const postState = await post.query(`
      SELECT u.username, u.idOrganica0, u.idOrganica1, u.idOrganica2, u.idOrganica3,
        r.normalizedName AS rol, r.isEntidad
      FROM auth.[user] u
      JOIN auth.userRole ur ON ur.userId=u.id
      JOIN auth.role r ON r.id=ur.roleId
      WHERE u.normalizedUsername IN (${inUsuarios})
      ORDER BY u.username;
    `);

    if (EXECUTE) await transaction.commit();
    else await transaction.rollback();
    console.log(JSON.stringify({
      mode: EXECUTE ? 'EXECUTE' : 'PREVIEW',
      database,
      entidades: ENTIDADES.map((e) => ({ codigo: e.codigo, organica: `04/${e.org1}/01/01`, nombre: e.nombre })),
      rolesEntidad: roles.map((role) => ({ rol: role.normalizedName, isEntidad: Boolean(role.isEntidad) })),
      operations,
      persisted: EXECUTE ? postState.recordset : null,
    }, null, 2));
    console.log(`CREATE_USUARIOS_ENTIDADES_CALIDAD_${EXECUTE ? 'OK' : 'PREVIEW_OK'}`);
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  }
} finally {
  await closeDatabaseConnection();
}
