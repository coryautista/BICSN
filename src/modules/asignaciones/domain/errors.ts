import {
  NotFoundError,
  ValidationError,
  BusinessRuleViolationError,
  DatabaseError
} from '../../../utils/errors.js';

export class AsignacionNotFoundError extends NotFoundError {
  constructor(id: string | number, details?: any) {
    super('Asignación de puesto', id);
    (this as any).details = details;
  }
}

export class AsignacionValidationError extends ValidationError {
  constructor(field: string, reason: string, details?: any) {
    super(`Campo ${field} inválido: ${reason}`, { field, reason, ...details });
  }
}

export class AsignacionConflictError extends BusinessRuleViolationError {
  constructor(message: string, details?: any) {
    super(message, details);
  }
}

export class AsignacionQueryError extends DatabaseError {
  constructor(message: string = 'Error en consulta de asignaciones', details?: any) {
    super(message, details);
  }
}

export class AsignacionCommandError extends DatabaseError {
  constructor(message: string = 'Error al asignar categoría de puesto', details?: any) {
    super(message, details);
  }
}
