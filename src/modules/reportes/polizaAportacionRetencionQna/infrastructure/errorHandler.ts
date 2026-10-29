import { FastifyReply } from 'fastify';
import { OrganicaScopePolicyError } from '../../../auth/domain/policies/OrganicaScopePolicy.js';
import { PolizaAportacionRetencionQnaError } from '../domain/errors.js';

export function handlePolizaAportacionRetencionQnaError(
  error: unknown,
  reply: FastifyReply,
): FastifyReply {
  if (error instanceof OrganicaScopePolicyError) {
    return reply.code(error.statusCode).send({
      ok: false,
      error: { code: error.code, message: error.message },
    });
  }

  if (error instanceof PolizaAportacionRetencionQnaError) {
    return reply.code(error.statusCode).send({
      ok: false,
      error: { code: error.code, message: error.message },
    });
  }

  if (error instanceof Error && 'validation' in error) {
    return reply.code(400).send({
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Parámetros de consulta inválidos.',
      },
    });
  }

  return reply.code(500).send({
    ok: false,
    error: {
      code: 'POLIZA_REPORT_ERROR',
      message: 'No fue posible generar la póliza.',
    },
  });
}
