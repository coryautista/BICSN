import { FastifyReply } from 'fastify';
import { DomainError } from '../../../utils/errors.js';
import { fail } from '../../../utils/http.js';
import pino from 'pino';
import {
  AsignacionNotFoundError,
  AsignacionValidationError,
  AsignacionConflictError,
  AsignacionQueryError,
  AsignacionCommandError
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

  if (error instanceof AsignacionNotFoundError) {
    logger.warn({ ...logContext }, 'Relación no encontrada');
    return reply.code(404).send(fail('ASIGNACION_NOT_FOUND', error.message));
  }

  if (error instanceof AsignacionValidationError) {
    logger.warn({ ...logContext }, 'Datos inválidos');
    return reply.code(400).send(fail('ASIGNACION_INVALID_DATA', error.message));
  }

  if (error instanceof AsignacionConflictError) {
    logger.warn({ ...logContext }, 'Regla de negocio violada');
    return reply.code(409).send(fail('ASIGNACION_CONFLICT', error.message));
  }

  if (error instanceof AsignacionQueryError) {
    logger.error({ ...logContext, stack: error.stack }, 'Error de consulta');
    return reply.code(500).send(fail('ASIGNACION_QUERY_ERROR', error.message));
  }

  if (error instanceof AsignacionCommandError) {
    logger.error({ ...logContext, stack: error.stack }, 'Error de comando');
    return reply.code(500).send(fail('ASIGNACION_COMMAND_ERROR', error.message));
  }

  if (error instanceof DomainError) {
    logger.error({ ...logContext, stack: error.stack }, 'Error de dominio');
    return reply.code(500).send(fail(error.code, error.message));
  }

  logger.error({ ...logContext, errorMessage: error?.message, stack: error?.stack }, 'Error inesperado');
  return reply.code(500).send(fail('ASIGNACION_INTERNAL_ERROR', error?.message || 'Error interno del servidor'));
}
