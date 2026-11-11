import { FastifyReply } from 'fastify';
import { DomainError } from '../../../utils/errors.js';
import { fail } from '../../../utils/http.js';
import pino from 'pino';
import {
  AsignacionNotFoundError,
  AsignacionValidationError,
  AsignacionConflictError,
  AsignacionConfirmacionRequeridaError,
  AsignacionSueldoMenorBloqueadoError,
  AsignacionSueldoNoConcuerdaError,
  AsignacionCategoriaPendienteError,
  AsignacionQueryError,
  AsignacionCommandError,
  AsignacionCredencialOrganicaError,
  AsignacionDriftFirebirdError
} from '../domain/errors.js';

const logger = pino({
  name: 'asignaciones-errorHandler',
  level: process.env.LOG_LEVEL || 'info'
});

export function handleAsignacionesError(error: any, reply: FastifyReply): FastifyReply {
  const logContext = {
    module: 'asignaciones',
    errorType: error?.constructor?.name,
    code: error?.code || 'UNKNOWN_ERROR'
  };

  // I4: el módulo depende del esquema de relación vigente. Sin las tablas de
  // las migraciones 39/40 el error nativo de SQL Server es "Invalid object
  // name"; se traduce a un 503 accionable en lugar de un 500 genérico.
  const mensajeSql = String(error?.message ?? '');
  const esquemaAusente =
    Number(error?.number) === 208 &&
    /afi\.AfiliadoOrgVigente(CategoriaHistorico)?/i.test(mensajeSql);
  if (esquemaAusente) {
    logger.error({ ...logContext, errorMessage: mensajeSql }, 'Falta el esquema de relación vigente');
    return reply.code(503).send(
      fail(
        'El esquema de relación vigente no está desplegado en la base de datos. ' +
        'Ejecute las migraciones 20261104_39 → 40 → 41 → 42 antes de desplegar el backend.',
        'ESQUEMA_RELACION_VIGENTE_AUSENTE',
      ),
    );
  }

  if (error instanceof AsignacionCredencialOrganicaError) {
    logger.error({ ...logContext }, 'Credencial Firebird no disponible');
    return reply.code(503).send(fail(error.message, error.code));
  }

  if (error instanceof AsignacionNotFoundError) {
    logger.warn({ ...logContext }, 'Relación no encontrada');
    return reply.code(404).send(fail(error.message, 'ASIGNACION_NOT_FOUND'));
  }

  if (error instanceof AsignacionValidationError) {
    logger.warn({ ...logContext }, 'Datos inválidos');
    return reply.code(400).send(fail(error.message, 'ASIGNACION_INVALID_DATA'));
  }

  if (error instanceof AsignacionSueldoNoConcuerdaError) {
    logger.warn({ ...logContext }, 'Sueldo de categoria no coincide con Delphi');
    return reply.code(409).send(fail(error.message, 'SUELDO_NO_CONCUERDA', error.details));
  }

  if (error instanceof AsignacionSueldoMenorBloqueadoError) {
    logger.warn({ ...logContext }, 'Base propuesta menor bloqueada');
    return reply.code(409).send(fail(error.message, 'SUELDO_MENOR_BLOQUEADO', error.details));
  }

  if (error instanceof AsignacionCategoriaPendienteError) {
    logger.warn({ ...logContext }, 'Existe una categoría pendiente de aplicación');
    return reply.code(409).send(fail(error.message, 'CATEGORIA_PENDIENTE', error.details));
  }

  if (error instanceof AsignacionConfirmacionRequeridaError) {
    logger.warn({ ...logContext }, 'Confirmación de movimiento requerida');
    return reply.code(409).send(fail(error.message, 'ASIGNACION_CONFIRMACION_REQUERIDA', error.details));
  }

  if (error instanceof AsignacionDriftFirebirdError) {
    logger.warn({ ...logContext }, 'Firebird difiere sin cambios registrables');
    return reply.code(409).send(fail(error.message, 'ASIGNACION_DRIFT_FIREBIRD', error.details));
  }

  if (error instanceof AsignacionConflictError) {
    logger.warn({ ...logContext }, 'Regla de negocio violada');
    return reply.code(409).send(fail(error.message, 'ASIGNACION_CONFLICT', error.details));
  }

  if (error instanceof AsignacionQueryError) {
    logger.error({ ...logContext, stack: error.stack }, 'Error de consulta');
    return reply.code(500).send(fail(error.message, 'ASIGNACION_QUERY_ERROR'));
  }

  if (error instanceof AsignacionCommandError) {
    logger.error({ ...logContext, stack: error.stack }, 'Error de comando');
    return reply.code(500).send(fail(error.message, 'ASIGNACION_COMMAND_ERROR'));
  }

  if (error instanceof DomainError) {
    logger.error({ ...logContext, stack: error.stack }, 'Error de dominio');
    return reply.code(500).send(fail(error.message, error.code));
  }

  logger.error({ ...logContext, errorMessage: error?.message, stack: error?.stack }, 'Error inesperado');
  return reply.code(500).send(fail('Error interno del servidor', 'ASIGNACION_INTERNAL_ERROR'));
}
