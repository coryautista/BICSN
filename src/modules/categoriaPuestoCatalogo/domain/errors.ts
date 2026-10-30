import {
  NotFoundError,
  ValidationError,
  BusinessRuleViolationError,
  DatabaseError
} from '../../../utils/errors.js';

export class CatalogoPuestoNotFoundError extends NotFoundError {
  constructor(id: number | string, details?: any) {
    super('Catálogo de puestos', id);
    (this as any).details = details;
  }
}

export class CatalogoPuestoValidationError extends ValidationError {
  constructor(field: string, reason: string, details?: any) {
    super(`Campo ${field} inválido: ${reason}`, { field, reason, ...details });
  }
}

export class CatalogoPuestoConflictError extends BusinessRuleViolationError {
  constructor(message: string, details?: any) {
    super(message, details);
  }
}

export class CatalogoPuestoCommandError extends DatabaseError {
  constructor(message: string = 'Error al operar el catálogo de puestos', details?: any) {
    super(message, details);
  }
}

export class CatalogoPuestoQueryError extends DatabaseError {
  constructor(message: string = 'Error al consultar el catálogo de puestos', details?: any) {
    super(message, details);
  }
}
