import { FastifyReply } from 'fastify';
import { DomainError } from '../../../utils/errors.js';
import { fail } from '../../../utils/http.js';
import pino from 'pino';
import {
  CatalogoPuestoNotFoundError,
  CatalogoPuestoValidationError,
  CatalogoPuestoConflictError,
  CatalogoPuestoQueryError,
  CatalogoPuestoCommandError
} from '../domain/errors.js';

const logger = pino({
  name: 'categoriaPuestoCatalogo-errorHandler',
  level: process.env.LOG_LEVEL || 'info'
});

export function handleCatalogoPuestoError(error: any, reply: FastifyReply): FastifyReply {
  const logContext = {
    module: 'categoriaPuestoCatalogo',
    errorType: error?.constructor?.name,
    code: error?.code || 'UNKNOWN_ERROR',
  };

  if (error instanceof CatalogoPuestoNotFoundError) {
    logger.warn({ ...logContext }, 'Catálogo de puestos no encontrado');
    return reply.code(404).send(fail(error.message, 'CATALOGO_PUESTO_NOT_FOUND'));
  }

  if (error instanceof CatalogoPuestoValidationError) {
    logger.warn({ ...logContext, field: (error as any).details?.field }, 'Datos inválidos');
    return reply.code(400).send(fail(error.message, 'CATALOGO_PUESTO_INVALID_DATA'));
  }

  if (error instanceof CatalogoPuestoConflictError) {
    logger.warn({ ...logContext }, 'Regla de negocio violada');
    return reply.code(409).send(fail(error.message, 'CATALOGO_PUESTO_CONFLICT'));
  }

  if (error instanceof CatalogoPuestoQueryError) {
    logger.error({ ...logContext, stack: error.stack }, 'Error de consulta');
    return reply.code(500).send(fail(error.message, 'CATALOGO_PUESTO_QUERY_ERROR'));
  }

  if (error instanceof CatalogoPuestoCommandError) {
    logger.error({ ...logContext, stack: error.stack }, 'Error de comando');
    return reply.code(500).send(fail(error.message, 'CATALOGO_PUESTO_COMMAND_ERROR'));
  }

  if (error instanceof DomainError) {
    logger.error({ ...logContext, stack: error.stack }, 'Error de dominio');
    return reply.code(500).send(fail(error.message, error.code));
  }

  logger.error({ ...logContext, errorMessage: error?.message, stack: error?.stack }, 'Error inesperado');
  return reply.code(500).send(fail(error?.message || 'Error interno del servidor', 'CATALOGO_PUESTO_INTERNAL_ERROR'));
}
