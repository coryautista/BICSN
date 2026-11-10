import {
  NotFoundError,
  ValidationError,
  BusinessRuleViolationError,
  DatabaseError,
  DomainError
} from '../../../utils/errors.js';

/**
 * Errores específicos del dominio de Afiliado
 */

export class AfiliadoNotFoundError extends NotFoundError {
  constructor(filters: Record<string, any>) {
    super('Afiliado', JSON.stringify(filters));
  }
}

export class AfiliadoAlreadyExistsError extends BusinessRuleViolationError {
  constructor(details: Record<string, any>) {
    super('El afiliado ya está registrado con estos datos', details);
  }
}

export class InvalidAfiliadoDataError extends ValidationError {
  constructor(field: string, reason: string) {
    super(`Datos de afiliado inválidos: ${field} - ${reason}`, { field, reason });
  }
}

export class InvalidCurpError extends ValidationError {
  constructor(curp: string) {
    super(`La CURP '${curp}' no tiene un formato válido`, { curp });
  }
}

export class InvalidRfcError extends ValidationError {
  constructor(rfc: string) {
    super(`El RFC '${rfc}' no tiene un formato válido`, { rfc });
  }
}

export class InvalidNumeroSeguroSocialError extends ValidationError {
  constructor(nss: string) {
    super(`El número de seguro social '${nss}' no tiene un formato válido`, { nss });
  }
}

export class InvalidFechaNacimientoError extends ValidationError {
  constructor(fecha: string) {
    super(`La fecha de nacimiento '${fecha}' no es válida`, { fecha });
  }
}

export class InvalidInternoError extends ValidationError {
  constructor(interno: number) {
    super(`El número interno '${interno}' no es válido o no existe en el sistema`, { interno });
  }
}

export class InternoNotFoundInFirebirdError extends ValidationError {
  constructor(interno: number) {
    super(`El interno '${interno}' no existe en las tablas PERSONAL u ORG_PERSONAL de Firebird`, { interno });
  }
}

export class AfiliadoPermissionError extends BusinessRuleViolationError {
  constructor(operation: string, reason: string) {
    super(`No tiene permisos para realizar la operación '${operation}': ${reason}`, { operation, reason });
  }
}

export class AfiliadoRegistrationError extends DatabaseError {
  constructor(message: string, details?: any) {
    super(`Error al registrar afiliado: ${message}`, details);
  }
}

export class AfiliadoUpdateError extends DatabaseError {
  constructor(message: string, details?: any) {
    super(`Error al actualizar afiliado: ${message}`, details);
  }
}

export class AfiliadoDeletionError extends DatabaseError {
  constructor(message: string, details?: any) {
    super(`Error al eliminar afiliado: ${message}`, details);
  }
}

export class AfiliadoQueryError extends DatabaseError {
  constructor(message: string, details?: any) {
    super(`Error al consultar afiliado: ${message}`, details);
  }
}

export class CambioSueldoError extends BusinessRuleViolationError {
  constructor(reason: string, details?: any) {
    super(`Error en cambio de sueldo: ${reason}`, details);
  }
}

export class BajaPermanenteError extends BusinessRuleViolationError {
  constructor(reason: string, details?: any) {
    super(`Error en baja permanente: ${reason}`, details);
  }
}

export class BajaSuspensionError extends BusinessRuleViolationError {
  constructor(reason: string, details?: any) {
    super(`Error en suspensión: ${reason}`, details);
  }
}

export class TerminarSuspensionError extends BusinessRuleViolationError {
  constructor(reason: string, details?: any) {
    super(`Error al terminar suspensión: ${reason}`, details);
  }
}

export class MovimientosQuincenalesQueryError extends DatabaseError {
  constructor(message: string, details?: any) {
    super(`Error al obtener movimientos quincenales: ${message}`, details);
  }
}

export class AfiliadoValidationError extends ValidationError {
  constructor(message: string, details?: any) {
    super(`Error de validación de afiliado: ${message}`, details);
  }
}

export class AplicarBDIsspeaError extends DatabaseError {
  constructor(message: string, details?: any) {
    super(`Error al aplicar BDISSPEA en lote: ${message}`, details);
  }
}

export class OrganicaNoConfiguradaError extends ValidationError {
  constructor() {
    super('El usuario no tiene orgánica configurada (idOrganica0 o idOrganica1 faltantes)', {
      field: 'user.organica',
      reason: 'missing_organica'
    });
  }
}

export class NoAfiliadosElegiblesError extends BusinessRuleViolationError {
  constructor(org0: string, org1: string) {
    super(`No se encontraron afiliados elegibles (estados 2 o 3) para la orgánica ${org0}/${org1}`, {
      org0,
      org1,
      estadosRequeridos: [2, 3]
    });
  }
}

/**
 * Errores específicos para carga de semanas extemporáneas
 */

export class FormatoExtemporaneaDuplicadosEnBDError extends BusinessRuleViolationError {
  public readonly duplicados: Array<{ interno: number; qnaAplica: number }>;
  
  constructor(duplicados: Array<{ interno: number; qnaAplica: number }>) {
    super(
      `Los siguientes registros ya existen en la base de datos (${duplicados.length} duplicado(s))`,
      { duplicados }
    );
    this.duplicados = duplicados;
  }
}

export class FormatoExtemporaneaDuplicadosEnLoteError extends ValidationError {
  public readonly duplicados: Array<{ interno: number; qnaAplica: number }>;
  
  constructor(duplicados: Array<{ interno: number; qnaAplica: number }>) {
    super(
      `El lote contiene registros duplicados (mismo Interno y QnaAplica): ${duplicados.length} par(es) repetido(s)`,
      { duplicados }
    );
    this.duplicados = duplicados;
  }
}

export class FormatoExtemporaneaInsertError extends DatabaseError {
  constructor(message: string, details?: any) {
    super(`Error al insertar semanas extemporáneas: ${message}`, details);
  }
}

/**
 * Errores del alta por cambio de entidad (F5). El interno puede estar activo en
 * otra entidad o no ser verificable por falta de credencial Firebird.
 */
export class InternoActivoOtraEntidadError extends DomainError {
  public readonly organicas: Array<{ org0: string; org1: string }>;

  constructor(organicas: Array<{ org0: string; org1: string }>) {
    const lista = organicas.map((organica) => `${organica.org0}/${organica.org1}`).join(', ');
    super(
      `INTERNO_ACTIVO_OTRA_ENTIDAD: el interno ya está activo en ${lista}`,
      'INTERNO_ACTIVO_OTRA_ENTIDAD',
      409,
      { organicas }
    );
    this.organicas = organicas;
  }
}

export class InternoValidacionEntidadIncompletaError extends DomainError {
  public readonly organicas: Array<{ org0: string; org1: string; motivo: string }>;

  constructor(organicas: Array<{ org0: string; org1: string; motivo: string }>) {
    const lista = organicas.map((organica) => `${organica.org0}/${organica.org1}`).join(', ');
    super(
      `INTERNO_VALIDACION_ENTIDAD_INCOMPLETA: no se pudo verificar el interno en ${lista}`,
      'INTERNO_VALIDACION_ENTIDAD_INCOMPLETA',
      503,
      { organicas }
    );
    this.organicas = organicas;
  }
}

/**
 * Guard de duplicidad del alta: ya existe un afiliado con el mismo interno en la
 * orgánica destino (afi.AfiliadoOrg) o una relación ACTIVA en
 * afi.AfiliadoOrgVigente. No se duplica por CURP/RFC.
 */
export class AfiliadoYaExisteError extends DomainError {
  constructor(details: {
    interno: number | null;
    organica: { org0: string; org1: string; org2: string | null; org3: string | null };
    afiliadoIdExistente?: number | null;
    afiliadoOrgIdExistente?: number | null;
    fuente: 'AFILIADO_ORG' | 'AFILIADO_ORG_VIGENTE' | 'AFILIADO_CURP';
    curp?: string;
  }) {
    super(
      details.fuente === 'AFILIADO_CURP'
        ? `AFILIADO_YA_EXISTE: ya existe un afiliado con la CURP ${details.curp ?? ''}`
        : `AFILIADO_YA_EXISTE: ya existe un afiliado con el interno ${details.interno} `
          + `en la orgánica ${details.organica.org0}/${details.organica.org1}`,
      'AFILIADO_YA_EXISTE',
      409,
      details
    );
  }
}