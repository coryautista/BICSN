import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import sql from "mssql";
import {
  DATABASE_ENVIRONMENTS,
  assertDatabaseEnvironment,
} from "../src/config/databaseEnvironments.js";
import { hashPassword } from "../src/modules/auth/auth.crypto.js";

const EXECUTE = process.argv.includes("--execute");
const CONFIRMED = process.argv.includes("--confirm-quality=SII-ISSSSPEA");
const QUALITY = DATABASE_ENVIRONMENTS.CALIDAD;
const ORGANICA = { org0: "04", org1: "B1", org2: "01", org3: "01" };
const USERS = [
  {
    username: "Captura_UNITI",
    displayName: "FRANCISCO JAVIER VALDES REYES",
    email: "administracion2@uniitags.edu.mx",
    roleName: "CAPTURISTA",
    passwordEnv: "USER_CAPTURA_UNITI_PASSWORD",
  },
  {
    username: "Responsable_UNITI",
    displayName: "FRANCISCO JAVIER VALDES REYES",
    email: "administracion@uniitags.edu.mx",
    roleName: "JEFEDEPARTAMENTO",
    passwordEnv: "USER_RESPONSABLE_UNITI_PASSWORD",
  },
] as const;

if (EXECUTE && !CONFIRMED) {
  throw new Error("CONFIRMACION_REQUERIDA:--confirm-quality=SII-ISSSSPEA");
}
if (EXECUTE) {
  for (const user of USERS) {
    if (
      !process.env[user.passwordEnv] ||
      (process.env[user.passwordEnv] as string).length < 8
    ) {
      throw new Error(`PASSWORD_REQUERIDO_MIN_8:${user.passwordEnv}`);
    }
  }
}

process.env.SQLSERVER_DB = QUALITY.sqlDatabase;
process.env.FIREBIRD_DATABASE = QUALITY.firebirdDatabase;
assertDatabaseEnvironment(
  "CALIDAD",
  process.env.SQLSERVER_DB,
  process.env.FIREBIRD_DATABASE,
);

const { connectDatabase, closeDatabaseConnection } =
  await import("../src/db/mssql.js");
const pool = await connectDatabase();

try {
  const database = String(
    (await pool.request().query("SELECT DB_NAME() AS Nombre")).recordset[0]
      ?.Nombre ?? "",
  );
  assert.equal(database, QUALITY.sqlDatabase, "DESTINO_SQL_NO_PERMITIDO");

  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const preflight = await new sql.Request(transaction).input(
      "LockResource",
      sql.NVarChar(255),
      "BICSN:CALIDAD:USUARIOS:04:B1:01:01",
    ).query(`
        SET NOCOUNT ON;
        DECLARE @LockResult INT;
        EXEC @LockResult=sys.sp_getapplock
          @Resource=@LockResource,@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
        IF @LockResult<0 THROW 51901,'USUARIOS_UNITI_CALIDAD_LOCK_UNAVAILABLE',1;

        SELECT CAST(id AS NVARCHAR(50)) id, normalizedName, isEntidad
        FROM auth.role WHERE normalizedName IN ('JEFEDEPARTAMENTO','CAPTURISTA');

        SELECT CAST(id AS NVARCHAR(50)) id, normalizedUsername, normalizedEmail,
          idOrganica0, idOrganica1, idOrganica2, idOrganica3
        FROM auth.[user]
        WHERE normalizedUsername IN ('CAPTURA_UNITI','RESPONSABLE_UNITI')
          OR normalizedEmail IN ('ADMINISTRACION@UNIITAGS.EDU.MX','ADMINISTRACION2@UNIITAGS.EDU.MX');
      `);

    const roles = preflight.recordsets[0] as {
      id: string;
      normalizedName: string;
      isEntidad: boolean;
    }[];
    assert.equal(roles.length, 2, "ROLES_REQUERIDOS_INCOMPLETOS");
    for (const role of roles) {
      assert.equal(
        Boolean(role.isEntidad),
        true,
        `ROL_NO_ES_ENTIDAD:${role.normalizedName}`,
      );
    }
    const existing = preflight.recordsets[1] as {
      id: string;
      normalizedUsername: string;
      normalizedEmail: string;
      idOrganica0: string;
      idOrganica1: string;
      idOrganica2: string;
      idOrganica3: string;
    }[];

    for (const row of existing) {
      const target = USERS.find(
        (user) => user.username.toUpperCase() === row.normalizedUsername,
      );
      assert.ok(
        target,
        `USUARIO_O_CORREO_EN_CONFLICTO:${row.normalizedUsername || row.normalizedEmail}`,
      );
      assert.equal(
        row.normalizedEmail,
        target.email.toUpperCase(),
        `CORREO_EN_CONFLICTO:${target.username}`,
      );
      assert.equal(
        `${row.idOrganica0}/${row.idOrganica1}/${row.idOrganica2}/${row.idOrganica3}`,
        `${ORGANICA.org0}/${ORGANICA.org1}/${ORGANICA.org2}/${ORGANICA.org3}`,
        `ORGANICA_EN_CONFLICTO:${target.username}`,
      );
    }

    const operations: { username: string; operation: "INSERT" | "UPDATE" }[] =
      [];
    for (const user of USERS) {
      const current = existing.find(
        (row) => row.normalizedUsername === user.username.toUpperCase(),
      );
      operations.push({
        username: user.username,
        operation: current ? "UPDATE" : "INSERT",
      });
      if (!EXECUTE) continue;

      const password = process.env[user.passwordEnv] as string;
      const { hash, algo } = await hashPassword(password);
      const userId = current?.id ?? randomUUID().toUpperCase();
      const request = new sql.Request(transaction)
        .input("Id", sql.UniqueIdentifier, userId)
        .input("Username", sql.NVarChar(100), user.username)
        .input("Email", sql.NVarChar(320), user.email)
        .input("PasswordHash", sql.NVarChar(512), hash)
        .input("PasswordAlgo", sql.NVarChar(50), algo)
        .input("DisplayName", sql.NVarChar(255), user.displayName)
        .input("Org0", sql.NVarChar(2), ORGANICA.org0)
        .input("Org1", sql.NVarChar(2), ORGANICA.org1)
        .input("Org2", sql.NVarChar(2), ORGANICA.org2)
        .input("Org3", sql.NVarChar(2), ORGANICA.org3);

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

      const roleId = roles.find(
        (role) => role.normalizedName === user.roleName,
      )?.id;
      assert.ok(roleId, `ROL_NO_ENCONTRADO:${user.roleName}`);
      await new sql.Request(transaction)
        .input("UserId", sql.UniqueIdentifier, userId)
        .input("RoleId", sql.UniqueIdentifier, roleId).query(`
          DELETE FROM auth.userRole WHERE userId=@UserId AND roleId<>@RoleId;
          IF NOT EXISTS (SELECT 1 FROM auth.userRole WHERE userId=@UserId AND roleId=@RoleId)
            INSERT INTO auth.userRole (userId,roleId) VALUES (@UserId,@RoleId);
        `);
    }

    const postState = await new sql.Request(transaction).query(`
      SELECT u.username, u.idOrganica0, u.idOrganica1, u.idOrganica2, u.idOrganica3,
        r.normalizedName AS rol, r.isEntidad
      FROM auth.[user] u
      JOIN auth.userRole ur ON ur.userId=u.id
      JOIN auth.role r ON r.id=ur.roleId
      WHERE u.normalizedUsername IN ('CAPTURA_UNITI','RESPONSABLE_UNITI');
    `);

    if (EXECUTE) await transaction.commit();
    else await transaction.rollback();
    console.log(
      JSON.stringify(
        {
          mode: EXECUTE ? "EXECUTE" : "PREVIEW",
          database,
          organica: "04/B1/01/01",
          rolesEntidad: roles.map((role) => ({
            rol: role.normalizedName,
            isEntidad: Boolean(role.isEntidad),
          })),
          operations,
          persisted: EXECUTE ? postState.recordset : null,
        },
        null,
        2,
      ),
    );
    console.log(
      `CREATE_USUARIOS_UNITI_CALIDAD_${EXECUTE ? "OK" : "PREVIEW_OK"}`,
    );
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  }
} finally {
  await closeDatabaseConnection();
}
