import { FastifyInstance } from 'fastify';
import { requireAuth, requireRole } from '../../auth/auth.middleware.js';
import { resolveOrganicaScope } from '../../auth/domain/policies/OrganicaScopePolicy.js';
import { GetPolizaAportacionRetencionQnaQuery } from './application/queries/GetPolizaAportacionRetencionQnaQuery.js';
import { handlePolizaAportacionRetencionQnaError } from './infrastructure/errorHandler.js';
import { PolizaAportacionRetencionQnaParamsSchema } from './polizaAportacionRetencionQna.schemas.js';

export async function polizaAportacionRetencionQnaRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/',
    {
      preHandler: [requireAuth, requireRole('admin')],
      schema: {
        description: 'Obtiene la póliza de aportación-retención quincenal desde Firebird.',
        summary: 'Póliza Aportación-Retención QNA',
        tags: ['reportes', 'afiliacion', 'poliza', 'firebird'],
        security: [{ bearerAuth: [] }],
        querystring: {
          type: 'object',
          properties: {
            periodo: {
              type: 'string',
              pattern: '^(0[1-9]|1[0-9]|2[0-4])\\d{2}$',
              description: 'Periodo quincenal en formato QQAA (ej. 1726).',
            },
            org0: { type: 'string', pattern: '^[A-Za-z0-9]{1,2}$' },
            org1: { type: 'string', pattern: '^[A-Za-z0-9]{1,2}$' },
          },
          required: ['periodo', 'org0', 'org1'],
        },
        response: {
          200: {
            description: 'Póliza generada correctamente.',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              data: { type: 'object', additionalProperties: true },
            },
          },
          400: { type: 'object', additionalProperties: true },
          401: { type: 'object', additionalProperties: true },
          403: { type: 'object', additionalProperties: true },
          404: { type: 'object', additionalProperties: true },
          500: { type: 'object', additionalProperties: true },
          504: { type: 'object', additionalProperties: true },
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = PolizaAportacionRetencionQnaParamsSchema.safeParse(request.query);
        if (!parsed.success) {
          return reply.code(400).send({
            ok: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Parámetros de consulta inválidos.',
              details: parsed.error.issues,
            },
          });
        }

        const user = (request as any).user;
        const resolvedScope = resolveOrganicaScope(
          user,
          {
            organica0: parsed.data.org0,
            organica1: parsed.data.org1,
          },
          2,
        );

        const query = request.diScope.resolve<GetPolizaAportacionRetencionQnaQuery>(
          'getPolizaAportacionRetencionQnaQuery',
        );

        const data = await query.execute(
          parsed.data.periodo,
          { org0: resolvedScope.organica0, org1: resolvedScope.organica1 },
          user?.username || user?.sub || 'SISTEMA',
        );

        return reply.code(200).send({ ok: true, data });
      } catch (error) {
        return handlePolizaAportacionRetencionQnaError(error, reply);
      }
    },
  );
}
