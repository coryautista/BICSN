import { IAuthRepository } from "../../domain/repositories/IAuthRepository.js";
import {
  AccountLockedError,
  AuthSystemError,
  InvalidCurrentPasswordError,
  PasswordReuseError,
  WeakPasswordError,
} from "../../domain/errors.js";
import {
  hashPassword,
  verifyPassword,
} from "../../infrastructure/security/crypto.js";
import pino from "pino";

const logger = pino({
  name: "ChangePasswordCommand",
  level: process.env.LOG_LEVEL || "info",
});

export interface ChangePasswordInput {
  userId: string;
  currentPassword: string;
  newPassword: string;
}

export interface ChangePasswordOutput {
  changed: true;
}

export class ChangePasswordCommand {
  constructor(private authRepo: IAuthRepository) {}

  async execute(input: ChangePasswordInput): Promise<ChangePasswordOutput> {
    const user = await this.authRepo.findUserById(input.userId);
    if (!user) {
      throw new AuthSystemError("No fue posible actualizar la contraseña.");
    }

    const now = new Date();
    if (user.isLockedOut && user.lockoutEndAt && user.lockoutEndAt > now) {
      throw new AccountLockedError(user.id, user.lockoutEndAt);
    }

    const currentIsValid = await verifyPassword(
      user.passwordHash,
      input.currentPassword,
      user.passwordAlgo,
    );

    if (!currentIsValid) {
      await this.authRepo.registerFailedLogin(user.id);
      logger.warn(
        { userId: user.id, result: "invalid_current_password" },
        "Cambio de contraseña rechazado",
      );
      throw new InvalidCurrentPasswordError();
    }

    const reusesCurrentPassword = await verifyPassword(
      user.passwordHash,
      input.newPassword,
      user.passwordAlgo,
    );

    if (reusesCurrentPassword) {
      throw new PasswordReuseError();
    }

    if (input.newPassword.length < 8 || input.newPassword.length > 128) {
      throw new WeakPasswordError({ passwordLength: input.newPassword.length });
    }

    const { hash, algo } = await hashPassword(input.newPassword);
    const updated = await this.authRepo.updatePassword(user.id, hash, algo);

    if (!updated) {
      throw new AuthSystemError("No fue posible actualizar la contraseña.");
    }

    logger.info(
      { userId: user.id, result: "password_changed" },
      "Contraseña actualizada",
    );

    return { changed: true };
  }
}
