import {
  NotFoundError,
  ValidationError,
  BusinessRuleViolationError,
  DatabaseError,
  DomainError
} from '../../../utils/errors.js';

export class AsignacionCredencialOrganicaError extends DomainError {
  constructor(org0: string, org1: string, sinCredencial: boolean) {
    super(sinCredencial
      ? `La orgánica ${org0}/${org1} no tiene credencial Firebird configurada; contacte al DBA`
      : `La configuración de credenciales Firebird para la orgánica ${org0}/${org1} no está disponible; contacte al DBA`,
    'ASIGNACION_CREDENCIAL_ORGANICA', 503);
  }
}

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
 * La base calculada es menor que la base vigente en Firebird. Solo se permite
 * continuar en un alta por cambio de entidad explícita.
 */
export class AsignacionSueldoNoConcuerdaError extends AsignacionConflictError {
  constructor(sueldoCategoria: number, sueldoDelphi: number | null, details?: any) {
    super(
      'El sueldo de la categoría no coincide con el sueldo de Delphi; no se puede asignar la relación.',
      { sueldoCategoria, sueldoDelphi, ...details }
    );
    this.name = 'AsignacionSueldoNoConcuerdaError';
  }
}

export class AsignacionSueldoMenorBloqueadoError extends AsignacionConflictError {
  constructor(message: string, baseActual: number | null, baseNueva: number | null) {
    super(message, { baseActual, baseNueva });
    this.name = 'AsignacionSueldoMenorBloqueadoError';
  }
}

/** Ya existe una categoría capturada como PENDIENTE para la relación vigente. */
export class AsignacionCategoriaPendienteError extends AsignacionConflictError {
  constructor(message: string, details?: any) {
    super(message, details);
    this.name = 'AsignacionCategoriaPendienteError';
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

/**
 * Firebird difiere de SQL Server pero no existe ningún cambio de valores que
 * registrar. El detalle violaría los checks de "cambio real"; se requiere
 * regularización o un alta por cambio de entidad.
 */
export class AsignacionDriftFirebirdError extends AsignacionConflictError {
  constructor(message: string, details?: any) {
    super(message, details);
    this.name = 'AsignacionDriftFirebirdError';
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
