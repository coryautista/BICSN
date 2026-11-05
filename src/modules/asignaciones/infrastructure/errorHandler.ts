import { FastifyReply } from 'fastify';
import { DomainError } from '../../../utils/errors.js';
import { fail } from '../../../utils/http.js';
import pino from 'pino';
import {
  AsignacionNotFoundError,
  AsignacionValidationError,
  AsignacionConflictError,
  AsignacionConfirmacionRequeridaError,
  AsignacionQueryError,
  AsignacionCommandError,
  AsignacionCredencialOrganicaError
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

  if (error instanceof AsignacionCredencialOrganicaError) {
    logger.error({ ...logContext }, 'Credencial Firebird no disponible');
    return reply.code(503).send(fail(error.message, error.code));
  }

  if (error instanceof AsignacionNotFoundError) {
    logger.warn({ ...logContext }, 'RelaciÃ³n no encontrada');
    return reply.code(404).send(fail(error.message, 'ASIGNACION_NOT_FOUND'));
  }

  if (error instanceof AsignacionValidationError) {
    logger.warn({ ...logContext }, 'Datos invÃ¡lidos');
    return reply.code(400).send(fail(error.message, 'ASIGNACION_INVALID_DATA'));
  }

  if (error instanceof AsignacionConfirmacionRequeridaError) {
    logger.warn({ ...logContext }, 'Confirmación de movimiento requerida');
    return reply.code(409).send(fail(error.message, 'ASIGNACION_CONFIRMACION_REQUERIDA', error.details));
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
