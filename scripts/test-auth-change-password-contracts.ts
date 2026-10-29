import assert from "node:assert/strict";
import { ChangePasswordSchema } from "../src/modules/auth/auth.schemas.js";
import { ChangePasswordCommand } from "../src/modules/auth/application/commands/ChangePasswordCommand.js";
import {
  AccountLockedError,
  InvalidCurrentPasswordError,
  PasswordReuseError,
  WeakPasswordError,
} from "../src/modules/auth/domain/errors.js";
import type { IAuthRepository } from "../src/modules/auth/domain/repositories/IAuthRepository.js";
import type {
  User,
  UserRole,
  CreateUserData,
} from "../src/modules/auth/domain/entities/User.js";
import { hashPassword } from "../src/modules/auth/infrastructure/security/crypto.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const CURRENT_PASSWORD = "ActualSegura1";
const NEW_PASSWORD = "NuevaSegura2";

class FakeAuthRepository implements IAuthRepository {
  failedLoginCalls = 0;
  updateCalls: Array<{
    userId: string;
    passwordHash: string;
    passwordAlgo: string;
  }> = [];
  user: User | undefined;

  constructor(user: User | undefined) {
    this.user = user;
  }

  async findUserByUsernameOrEmail(): Promise<User | undefined> {
    return this.user;
  }
  async findUserById(): Promise<User | undefined> {
    return this.user;
  }
  async createUser(): Promise<User> {
    throw new Error("not used");
  }
  async updatePassword(
    userId: string,
    passwordHash: string,
    passwordAlgo: string,
  ): Promise<boolean> {
    this.updateCalls.push({ userId, passwordHash, passwordAlgo });
    return true;
  }
  async getUserRoles(): Promise<UserRole[]> {
    return [];
  }
  async registerFailedLogin(): Promise<void> {
    this.failedLoginCalls += 1;
  }
  async registerSuccessfulLogin(): Promise<void> {}
  async issueRefreshToken(): Promise<void> {}
  async rotateRefreshToken(): Promise<void> {}
  async revokeAllRefreshTokensForUser(): Promise<void> {}
  async denylistJwt(): Promise<void> {}
  async isJtiDenylisted(): Promise<boolean> {
    return false;
  }
}

function buildUser(passwordHash: string, overrides: Partial<User> = {}): User {
  return {
    id: USER_ID,
    username: "usuario.prueba",
    email: null,
    passwordHash,
    passwordAlgo: "argon2id",
    isLockedOut: false,
    lockoutEndAt: null,
    accessFailedCount: 0,
    displayName: null,
    photoPath: null,
    idOrganica0: "04",
    idOrganica1: "24",
    idOrganica2: "00",
    idOrganica3: "00",
    ...overrides,
  };
}

async function expectRejects(
  run: () => Promise<unknown>,
  expected: new (...args: never[]) => Error,
): Promise<void> {
  await assert.rejects(run, (error) => error instanceof expected);
}

async function main() {
  const { hash } = await hashPassword(CURRENT_PASSWORD);

  assert.equal(
    ChangePasswordSchema.safeParse({
      currentPassword: CURRENT_PASSWORD,
      newPassword: NEW_PASSWORD,
    }).success,
    true,
  );
  assert.equal(
    ChangePasswordSchema.safeParse({
      currentPassword: CURRENT_PASSWORD,
      newPassword: NEW_PASSWORD,
      userId: USER_ID,
    }).success,
    false,
    "No debe aceptar userId ni campos extra",
  );
  assert.equal(
    ChangePasswordSchema.safeParse({
      currentPassword: CURRENT_PASSWORD,
      newPassword: "corta",
    }).success,
    false,
    "Debe rechazar nuevas contraseñas menores a 8",
  );
  assert.equal(
    ChangePasswordSchema.safeParse({
      currentPassword: CURRENT_PASSWORD,
      newPassword: CURRENT_PASSWORD,
    }).success,
    false,
    "Debe rechazar reutilización desde el esquema",
  );

  const invalidCurrentRepo = new FakeAuthRepository(buildUser(hash));
  await expectRejects(
    () =>
      new ChangePasswordCommand(invalidCurrentRepo).execute({
        userId: USER_ID,
        currentPassword: "ClaveIncorrecta1",
        newPassword: NEW_PASSWORD,
      }),
    InvalidCurrentPasswordError,
  );
  assert.equal(
    invalidCurrentRepo.failedLoginCalls,
    1,
    "Debe registrar el intento fallido",
  );
  assert.equal(
    invalidCurrentRepo.updateCalls.length,
    0,
    "No debe actualizar la contraseña",
  );

  const reuseRepo = new FakeAuthRepository(buildUser(hash));
  await expectRejects(
    () =>
      new ChangePasswordCommand(reuseRepo).execute({
        userId: USER_ID,
        currentPassword: CURRENT_PASSWORD,
        newPassword: CURRENT_PASSWORD,
      }),
    PasswordReuseError,
  );
  assert.equal(reuseRepo.failedLoginCalls, 0);
  assert.equal(reuseRepo.updateCalls.length, 0);

  const weakRepo = new FakeAuthRepository(buildUser(hash));
  await expectRejects(
    () =>
      new ChangePasswordCommand(weakRepo).execute({
        userId: USER_ID,
        currentPassword: CURRENT_PASSWORD,
        newPassword: "corta",
      }),
    WeakPasswordError,
  );
  assert.equal(weakRepo.updateCalls.length, 0);

  const lockedRepo = new FakeAuthRepository(
    buildUser(hash, {
      isLockedOut: true,
      lockoutEndAt: new Date(Date.now() + 10 * 60 * 1000),
    }),
  );
  await expectRejects(
    () =>
      new ChangePasswordCommand(lockedRepo).execute({
        userId: USER_ID,
        currentPassword: CURRENT_PASSWORD,
        newPassword: NEW_PASSWORD,
      }),
    AccountLockedError,
  );
  assert.equal(lockedRepo.failedLoginCalls, 0);
  assert.equal(lockedRepo.updateCalls.length, 0);

  const successRepo = new FakeAuthRepository(buildUser(hash));
  const originalWrite = process.stdout.write.bind(process.stdout);
  let stdout = "";
  (process.stdout as unknown as { write: (chunk: unknown) => boolean }).write =
    (chunk: unknown) => {
      stdout += String(chunk);
      return true;
    };

  let result: { changed: true };
  try {
    result = await new ChangePasswordCommand(successRepo).execute({
      userId: USER_ID,
      currentPassword: CURRENT_PASSWORD,
      newPassword: NEW_PASSWORD,
    });
  } finally {
    (process.stdout as unknown as { write: typeof originalWrite }).write =
      originalWrite;
  }

  assert.deepEqual(result, { changed: true });
  assert.equal(successRepo.updateCalls.length, 1);
  assert.equal(successRepo.updateCalls[0].passwordAlgo, "argon2id");
  assert.notEqual(successRepo.updateCalls[0].passwordHash, NEW_PASSWORD);
  assert.equal(
    stdout.includes(CURRENT_PASSWORD),
    false,
    "No debe registrar la contraseña actual",
  );
  assert.equal(
    stdout.includes(NEW_PASSWORD),
    false,
    "No debe registrar la contraseña nueva",
  );
  assert.equal(stdout.includes("$argon2"), false, "No debe registrar el hash");

  const missingUserRepo = new FakeAuthRepository(undefined);
  await assert.rejects(
    () =>
      new ChangePasswordCommand(missingUserRepo).execute({
        userId: USER_ID,
        currentPassword: CURRENT_PASSWORD,
        newPassword: NEW_PASSWORD,
      }),
    (error) => error instanceof Error,
  );

  console.log("AUTH_CHANGE_PASSWORD_CONTRACTS_OK");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
