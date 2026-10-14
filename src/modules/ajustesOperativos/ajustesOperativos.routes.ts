import type { FastifyInstance } from 'fastify';
import { requireAuth, requireRole } from '../auth/auth.middleware.js';
import { fail, ok } from '../../utils/http.js';
import {
  BuscarBajasQuerySchema,
  PreviewReversionBodySchema,
  RevertirBajaBodySchema
} from './ajustesOperativos.schemas.js';
import { AjustesDomainError } from './domain/errors.js';

const RESPUESTA_ERROR = {
  type: 'object',
  required: ['ok', 'error'],
  properties: {
    ok: { type: 'boolean' },
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'string' },
        message: { type: 'string' }
      }
    }
  }
} as const;

export async function ajustesOperativosRoutes(fastify: FastifyInstance) {
  const auth = { preHandler: [requireAuth, requireRole('ajustes_sistemas')] };

  fastify.get('/ajustes/bajas', {
    ...auth,
    schema: {
      description: 'Busca bajas permanentes activas aplicadas (numValidacion=7) como candidatas a reversion SQL. Los datos personales se devuelven enmascarados.',
      summary: 'Buscar bajas candidatas a ajuste',
      tags: ['ajustes'],
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          org0: { type: 'string', pattern: '^\\d{1,2}$' },
          org1: { type: 'string', pattern: '^\\d{1,2}$' },
          org2: { type: 'string', pattern: '^\\d{1,2}$' },
          org3: { type: 'string', pattern: '^\\d{1,2}$' },
          movimientoId: { type: 'integer' },
          afiliadoId: { type: 'integer' },
          interno: { type: 'integer' },
          rfc: { type: 'string', minLength: 10, maxLength: 13 }
        }
      },
      response: {
        200: { type: 'object' },
        400: RESPUESTA_ERROR,
        401: RESPUESTA_ERROR,
        403: RESPUESTA_ERROR,
        404: RESPUESTA_ERROR,
        409: RESPUESTA_ERROR
      }
    }
  }, async (request, reply) => {
    const parsed = BuscarBajasQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send(fail('Parametros de busqueda invalidos.', 'VALIDATION_ERROR', parsed.error.issues));
    }
    try {
      const query = request.diScope.resolve('buscarBajasAjusteQuery') as any;
      const resultado = await query.execute({
        entidadId: 1,
        org0: parsed.data.org0,
        org1: parsed.data.org1,
        org2: parsed.data.org2 ?? '01',
        org3: parsed.data.org3 ?? '01',
        movimientoId: parsed.data.movimientoId,
        afiliadoId: parsed.data.afiliadoId,
        interno: parsed.data.interno,
        rfc: parsed.data.rfc
      });
      return reply.send(ok(resultado));
    } catch (error) {
      return responderError(error, reply, request.log);
    }
  });

  fastify.post('/ajustes/bajas/:movimientoId/preview', {
    ...auth,
    schema: {
      description: 'Genera un preview read-only de la reversion SQL de una baja permanente aplicada. Devuelve el estado actual, las acciones propuestas y el hash de evidencia requerido por la ejecucion.',
      summary: 'Preview de reversion de baja',
      tags: ['ajustes'],
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['movimientoId'],
        properties: { movimientoId: { type: 'integer', minimum: 1 } }
      },
      body: {
        type: 'object',
        required: ['org0', 'org1'],
        properties: {
          org0: { type: 'string', pattern: '^\\d{1,2}$' },
          org1: { type: 'string', pattern: '^\\d{1,2}$' },
          org2: { type: 'string', pattern: '^\\d{1,2}$', default: '01' },
          org3: { type: 'string', pattern: '^\\d{1,2}$', default: '01' }
        },
        additionalProperties: false
      },
      response: {
        200: { type: 'object' },
        400: RESPUESTA_ERROR,
        401: RESPUESTA_ERROR,
        403: RESPUESTA_ERROR,
        404: RESPUESTA_ERROR,
        409: RESPUESTA_ERROR
      }
    }
  }, async (request, reply) => {
    const parsed = PreviewReversionBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send(fail('Cuerpo del preview invalido.', 'VALIDATION_ERROR', parsed.error.issues));
    }
    try {
      const query = request.diScope.resolve('previewReversionBajaQuery') as any;
      const { movimientoId } = request.params as { movimientoId: number };
      const resultado = await query.execute({
        scope: {
          entidadId: 1,
          org0: parsed.data.org0,
          org1: parsed.data.org1,
          org2: parsed.data.org2,
          org3: parsed.data.org3
        },
        movimientoId
      });
      return reply.send(ok(resultado));
    } catch (error) {
      return responderError(error, reply, request.log);
    }
  });

  fastify.post('/ajustes/bajas/:movimientoId/revertir-sql', {
    ...auth,
    schema: {
      description: 'Ejecuta la reversion SQL transaccional de la baja: cancela afiliado y movimiento, retira la nomina sintetica, ajusta la bitacora y abre el expediente en estado SQL_REVERTIDO_FIREBIRD_PENDIENTE. Requiere hash de preview vigente, idempotency key, ticket y AJUSTES_OPERATIVOS_EXECUTE_ENABLED=true.',
      summary: 'Revertir SQL de baja aplicada',
      tags: ['ajustes'],
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['movimientoId'],
        properties: { movimientoId: { type: 'integer', minimum: 1 } }
      },
      body: {
        type: 'object',
        required: ['org0', 'org1', 'motivo', 'ticket', 'evidenciaHash', 'idempotencyKey', 'confirmacionBaseSql'],
        properties: {
          org0: { type: 'string', pattern: '^\\d{1,2}$' },
          org1: { type: 'string', pattern: '^\\d{1,2}$' },
          org2: { type: 'string', pattern: '^\\d{1,2}$', default: '01' },
          org3: { type: 'string', pattern: '^\\d{1,2}$', default: '01' },
          motivo: { type: 'string', minLength: 10, maxLength: 500 },
          ticket: { type: 'string', minLength: 3, maxLength: 100 },
          evidenciaHash: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
          idempotencyKey: { type: 'string', minLength: 8, maxLength: 100 },
          confirmacionBaseSql: { type: 'string', minLength: 1, maxLength: 100 }
        },
        additionalProperties: false
      },
      response: {
        200: { type: 'object' },
        400: RESPUESTA_ERROR,
        401: RESPUESTA_ERROR,
        403: RESPUESTA_ERROR,
        404: RESPUESTA_ERROR,
        409: RESPUESTA_ERROR,
        500: RESPUESTA_ERROR
      }
    }
  }, async (request, reply) => {
    const parsed = RevertirBajaBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send(fail('Cuerpo de reversion invalido.', 'VALIDATION_ERROR', parsed.error.issues));
    }
    if (parsed.data.confirmacionBaseSql !== String(process.env.SQLSERVER_DB ?? '').trim()) {
      return reply.code(409).send(fail('La confirmacion de base SQL no coincide con el ambiente activo.', 'AJUSTE_BASE_NO_COINCIDE'));
    }
    try {
      const command = request.diScope.resolve('revertirBajaSqlCommand') as any;
      const { movimientoId } = request.params as { movimientoId: number };
      const user = (request as any).user;
      const actor = `${String(user?.sub ?? 'desconocido').slice(0, 60)}`;
      const resultado = await command.execute({
        scope: {
          entidadId: 1,
          org0: parsed.data.org0,
          org1: parsed.data.org1,
          org2: parsed.data.org2,
          org3: parsed.data.org3
        },
        movimientoId,
        periodo: '',
        motivo: parsed.data.motivo,
        ticket: parsed.data.ticket,
        actor,
        idempotencyKey: parsed.data.idempotencyKey,
        evidenciaHash: parsed.data.evidenciaHash.toUpperCase(),
        ipAddress: request.ip,
        userAgent: String(request.headers['user-agent'] ?? '')
      });
      return reply.send(ok(resultado));
    } catch (error) {
      return responderError(error, reply, request.log);
    }
  });

  fastify.get('/ajustes/operaciones/:uuid', {
    ...auth,
    schema: {
      description: 'Consulta un expediente de ajuste por UUID con su estado actual derivado de eventos inmutables.',
      summary: 'Consultar operacion de ajuste',
      tags: ['ajustes'],
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['uuid'],
        properties: { uuid: { type: 'string', format: 'uuid' } }
      },
      response: {
        200: { type: 'object' },
        401: RESPUESTA_ERROR,
        403: RESPUESTA_ERROR,
        404: RESPUESTA_ERROR
      }
    }
  }, async (request, reply) => {
    const { uuid } = request.params as { uuid: string };
    const query = request.diScope.resolve('obtenerOperacionQuery') as any;
    const resultado = await query.execute(uuid);
    if (!resultado) {
      return reply.code(404).send(fail('No existe la operacion de ajuste indicada.', 'AJUSTE_OPERACION_NO_ENCONTRADA'));
    }
    return reply.send(ok(resultado));
  });

  function responderError(error: unknown, reply: any, log: any) {
    if (error instanceof AjustesDomainError) {
      return reply.code(error.statusCode).send(fail(error.message, error.code));
    }
    log.error({ err: error }, 'Error en ajustesOperativos');
    return reply.code(500).send(fail('Error interno del servicio de ajustes.', 'AJUSTE_ERROR_INTERNO'));
  }
}
