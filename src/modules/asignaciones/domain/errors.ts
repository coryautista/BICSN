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

/**
 * Conflicto específico de doble aprobación: el servidor determinó que se
 * requiere movimiento CS y el cliente no envió `confirmarMovimiento: true`.
 * Se distingue del conflicto genérico para que el front pueda abrir el modal.
 */
export class AsignacionConfirmacionRequeridaError extends AsignacionConflictError {
  constructor(message: string, details?: any) {
    super(message, details);
    this.name = 'AsignacionConfirmacionRequeridaError';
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
