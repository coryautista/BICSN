import { FastifyReply } from 'fastify';
import { DomainError } from '../../../utils/errors.js';
import pino from 'pino';
import { fail } from '../../../utils/http.js';
import {
  CategoriaPuestoOrgNotFoundError,
  InvalidCategoriaPuestoOrgDataError,
  InvalidOrgHierarchyError,
  InvalidNivelError,
  InvalidIngresoBrutoError,
  InvalidVigenciaDatesError,
  DuplicateCategoriaPuestoOrgError,
  CategoriaPuestoOrgInUseError,
  CategoriaPuestoOrgRegistrationError,
  CategoriaPuestoOrgUpdateError,
  CategoriaPuestoOrgDeletionError,
  CategoriaPuestoOrgQueryError,
  CategoriaPuestoOrgVersionedError
} from '../domain/errors.js';

// Verificar si es un error de mssql
function isMssqlError(error: any): boolean {
  return error && (
    error.name === 'RequestError' ||
    error.code === 'EREQUEST' ||
    error.code === 'ETIMEOUT' ||
    error.code === 'ECONNRESET' ||
    error.code === 'ESOCKET'
  );
}

const logger = pino({
  name: 'categoriaPuestoOrg-errorHandler',
  level: process.env.LOG_LEVEL || 'info'
});

/**
 * Handler centralizado para errores del mÃ³dulo CategoriaPuestoOrg
 * Mapea errores de dominio a respuestas HTTP apropiadas con logging estructurado
 */
export function handleCategoriaPuestoOrgError(error: any, reply: FastifyReply): FastifyReply {
  const logContext = {
    module: 'categoriaPuestoOrg',
    errorType: error.constructor.name,
    errorCode: error.code || 'UNKNOWN_ERROR',
    timestamp: new Date().toISOString()
  };

  // Logging estructurado segÃºn tipo de error
  if (error instanceof CategoriaPuestoOrgNotFoundError) {
    logger.warn({ ...logContext, categoriaPuestoOrgId: (error as any).details?.categoriaPuestoOrgId }, 'CategorÃ­a de puesto orgÃ¡nico no encontrada');
    return reply.code(404).send(fail(error.message, 'CATEGORIA_PUESTO_ORG_NOT_FOUND'));
  }

  if (error instanceof InvalidCategoriaPuestoOrgDataError) {
    logger.warn({
      ...logContext,
      field: (error as any).details?.field,
      reason: (error as any).details?.reason
    }, 'Datos de categorÃ­a de puesto orgÃ¡nico invÃ¡lidos');
    return reply.code(400).send(fail(error.message, 'INVALID_CATEGORIA_PUESTO_ORG_DATA'));
  }

  if (error instanceof InvalidOrgHierarchyError) {
    logger.warn({ ...logContext }, 'JerarquÃ­a orgÃ¡nica invÃ¡lida');
    return reply.code(400).send(fail(error.message, 'INVALID_ORG_HIERARCHY'));
  }

  if (error instanceof InvalidNivelError) {
    logger.warn({ ...logContext, nivel: (error as any).details?.nivel }, 'Nivel invÃ¡lido');
    return reply.code(400).send(fail(error.message, 'INVALID_NIVEL'));
  }

  if (error instanceof InvalidIngresoBrutoError) {
    logger.warn({ ...logContext, ingreso: (error as any).details?.ingreso }, 'Ingreso bruto invÃ¡lido');
    return reply.code(400).send(fail(error.message, 'INVALID_INGRESO_BRUTO'));
  }

  if (error instanceof InvalidVigenciaDatesError) {
    logger.warn({
      ...logContext,
      vigenciaInicio: (error as any).details?.vigenciaInicio,
      vigenciaFin: (error as any).details?.vigenciaFin
    }, 'Fechas de vigencia invÃ¡lidas');
    return reply.code(400).send(fail(error.message, 'INVALID_VIGENCIA_DATES'));
  }

  if (error instanceof DuplicateCategoriaPuestoOrgError) {
    logger.warn({
      ...logContext,
      categoria: (error as any).details?.categoria,
      org0: (error as any).details?.org0,
      org1: (error as any).details?.org1
    }, 'CategorÃ­a de puesto orgÃ¡nico duplicada');
    return reply.code(409).send(fail(error.message, 'DUPLICATE_CATEGORIA_PUESTO_ORG'));
  }

  if (error instanceof CategoriaPuestoOrgInUseError) {
    logger.warn({ ...logContext, categoriaPuestoOrgId: (error as any).details?.categoriaPuestoOrgId }, 'CategorÃ­a de puesto orgÃ¡nico en uso');
    return reply.code(409).send(fail(error.message, 'CATEGORIA_PUESTO_ORG_IN_USE'));
  }

  if (error instanceof CategoriaPuestoOrgVersionedError) {
    logger.warn({ ...logContext, categoriaPuestoOrgId: (error as any).details?.categoriaPuestoOrgId }, 'CategorÃ­a de puesto orgÃ¡nico versionada');
    return reply.code(409).send(fail(error.message, 'CATEGORIA_PUESTO_ORG_VERSIONED'));
  }

  if (error instanceof CategoriaPuestoOrgRegistrationError) {
    logger.error({
      ...logContext,
      stack: error.stack
    }, 'Error al registrar categorÃ­a de puesto orgÃ¡nico');
    return reply.code(500).send(fail(error.message, 'CATEGORIA_PUESTO_ORG_REGISTRATION_ERROR'));
  }

  if (error instanceof CategoriaPuestoOrgUpdateError) {
    logger.error({
      ...logContext,
      categoriaPuestoOrgId: (error as any).details?.categoriaPuestoOrgId,
      stack: error.stack
    }, 'Error al actualizar categorÃ­a de puesto orgÃ¡nico');
    return reply.code(500).send(fail(error.message, 'CATEGORIA_PUESTO_ORG_UPDATE_ERROR'));
  }

  if (error instanceof CategoriaPuestoOrgDeletionError) {
    logger.error({
      ...logContext,
      categoriaPuestoOrgId: (error as any).details?.categoriaPuestoOrgId,
      stack: error.stack
    }, 'Error al eliminar categorÃ­a de puesto orgÃ¡nico');
    return reply.code(500).send(fail(error.message, 'CATEGORIA_PUESTO_ORG_DELETION_ERROR'));
  }

  if (error instanceof CategoriaPuestoOrgQueryError) {
    logger.error({
      ...logContext,
      operation: (error as any).details?.operation,
      stack: error.stack
    }, 'Error en consulta de categorÃ­as de puesto orgÃ¡nico');
    return reply.code(500).send(fail(error.message, 'CATEGORIA_PUESTO_ORG_QUERY_ERROR'));
  }

  // Errores de dominio genÃ©ricos
  if (error instanceof DomainError) {
    logger.error({
      ...logContext,
      stack: error.stack
    }, 'Error de dominio no manejado especÃ­ficamente');
    return reply.code(500).send(fail(error.message, error.code));
  }

  // Errores de base de datos mssql
  if (isMssqlError(error)) {
    const dbError = error as any;
    logger.error({
      ...logContext,
      sqlError: dbError.message,
      sqlCode: dbError.code,
      sqlNumber: dbError.number,
      stack: error.stack
    }, 'Error de base de datos en mÃ³dulo categoriaPuestoOrg');

    // Mensajes mÃ¡s descriptivos segÃºn el tipo de error SQL
    let errorMessage = 'Error de base de datos';
    if (dbError.message) {
      if (dbError.message.includes('Invalid column name')) {
        errorMessage = 'Error en la estructura de la base de datos: columna no encontrada';
      } else if (dbError.message.includes('Violation of PRIMARY KEY') || dbError.message.includes('duplicate key')) {
        errorMessage = 'Ya existe un registro con estos datos';
      } else if (dbError.message.includes('Violation of FOREIGN KEY')) {
        errorMessage = 'Los datos referenciados no existen';
      } else if (dbError.message.includes('Cannot insert NULL')) {
        errorMessage = 'No se puede insertar un valor nulo en un campo requerido';
      } else if (dbError.message.includes('requiere contexto autorizado')) {
        errorMessage = 'La actualizaciÃ³n de categorÃ­as versionadas requiere autorizaciÃ³n';
      } else if (dbError.message.includes('No se puede eliminar una categoria')) {
        errorMessage = 'No se puede eliminar una categorÃ­a que pertenece a un catÃ¡logo versionado';
      } else if (dbError.message.includes('catalogo inactivo')) {
        errorMessage = 'No se pueden modificar categorÃ­as de un catÃ¡logo cerrado';
      } else if (dbError.message.includes('ambito organico')) {
        errorMessage = 'La categorÃ­a no pertenece al Ã¡mbito orgÃ¡nico del catÃ¡logo';
      } else if (dbError.message.includes('el target table')) {
        errorMessage = 'Conflicto interno de versiÃ³n de fila, reintente';
      } else {
        errorMessage = `Error de base de datos: ${dbError.message}`;
      }
    }

    return reply.code(500).send(fail(errorMessage, 'DATABASE_ERROR'));
  }

  // Errores genÃ©ricos no tipados
  logger.error({
    ...logContext,
    errorMessage: error.message,
    stack: error.stack
  }, 'Error inesperado en mÃ³dulo categoriaPuestoOrg');

  return reply.code(500).send(fail(error.message || 'Error interno del servidor', 'CATEGORIA_PUESTO_ORG_INTERNAL_ERROR'));
}