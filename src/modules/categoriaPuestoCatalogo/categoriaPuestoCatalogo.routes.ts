import { FastifyInstance } from 'fastify';
import { requireAuth, requireRole } from '../auth/auth.middleware.js';
import { ok, fail, validationError } from '../../utils/http.js';
import { handleCatalogoPuestoError } from './infrastructure/errorHandler.js';
import {
  GenerarVersionCatalogoSchema,
  PreviewLoteSchema,
  AplicarLoteSchema,
  CatalogoPuestoIdParamSchema
} from './categoriaPuestoCatalogo.schemas.js';
import type { CatalogoPuestoRepository } from './infrastructure/persistence/CatalogoPuestoRepository.js';
import type { CatalogoVersionService } from './application/services/CatalogoVersionService.js';
import type { LoteCambiosService } from './application/services/LoteCambiosService.js';

const ERROR_RESPONSE = {
  400: {
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      error: {
        type: 'object',
        properties: { code: { type: 'string' }, message: { type: 'string' } },
      },
    },
  },
  404: {
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      error: {
        type: 'object',
        properties: { code: { type: 'string' }, message: { type: 'string' } },
      },
    },
  },
  409: {
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      error: {
        type: 'object',
        properties: { code: { type: 'string' }, message: { type: 'string' } },
      },
    },
  },
  500: {
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      error: {
        type: 'object',
        properties: { code: { type: 'string' }, message: { type: 'string' } },
      },
    },
  },
};

function getTokenUser(user: any): { userId: number | null; userUid: string | null } {
  const userUid = user?.sub ? String(user.sub) : null;
  const userId = userUid && /^\d+$/.test(userUid) ? Number(userUid) : null;
  return { userId, userUid };
}

export default async function categoriaPuestoCatalogoRoutes(app: FastifyInstance) {
  const repo = app.diContainer.resolve<CatalogoPuestoRepository>('catalogoPuestoRepo');
  const versionService =
    app.diContainer.resolve<CatalogoVersionService>('catalogoVersionService');
  const loteService = app.diContainer.resolve<LoteCambiosService>('loteCambiosService');

  // GET /categoria-puesto-catalogos?org0&org1 - versiones de una organica
  app.get('/categoria-puesto-catalogos', {
    preHandler: [requireAuth, requireRole('admin')],
    schema: {
      description: 'Lista las versiones del catalogo de puestos de una organica',
      tags: ['categoria-puesto-catalogos'],
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        required: ['org0', 'org1'],
        properties: {
          org0: { type: 'string', minLength: 2, maxLength: 2 },
          org1: { type: 'string', minLength: 2, maxLength: 2 },
        },
      },
      response: {
        ...ERROR_RESPONSE,
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: { type: 'array', items: { type: 'object', additionalProperties: true } },
          },
        },
      },
    },
  }, async (req, reply) => {
    try {
      const { org0, org1 } = req.query as { org0: string; org1: string };
      const data = await repo.findCatalogos(org0, org1);
      return reply.send(ok(data));
    } catch (error: any) {
      return handleCatalogoPuestoError(error, reply);
    }
  });

  // GET /categoria-puesto-catalogos/:catalogoId - cabecera + categorias
  app.get('/categoria-puesto-catalogos/:catalogoId', {
    preHandler: [requireAuth, requireRole('admin')],
    schema: {
      description: 'Detalle de una version del catalogo de puestos',
      tags: ['categoria-puesto-catalogos'],
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['catalogoId'],
        properties: { catalogoId: { type: 'number' } },
      },
      response: {
        ...ERROR_RESPONSE,
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: { type: 'object', additionalProperties: true },
          },
        },
      },
    },
  }, async (req, reply) => {
    try {
      const parsed = CatalogoPuestoIdParamSchema.safeParse(req.params);
      if (!parsed.success) {
        return reply.code(400).send(validationError(parsed.error.issues));
      }
      const { catalogoId } = parsed.data;
      const catalogo = await repo.findCatalogoById(catalogoId);
      if (!catalogo) {
        return reply
          .code(404)
          .send(fail('Catalogo no encontrado', 'CATALOGO_PUESTO_NOT_FOUND'));
      }
      const categorias = await repo.findCategorias(catalogoId);
      return reply.send(ok({ ...catalogo, categorias }));
    } catch (error: any) {
      return handleCatalogoPuestoError(error, reply);
    }
  });

  // POST /categoria-puesto-catalogos/generar-version/preview
  app.post('/categoria-puesto-catalogos/generar-version/preview', {
    preHandler: [requireAuth, requireRole('admin')],
    schema: {
      description:
        'Vista previa de la nueva version: conservadas, modificadas, agregadas, retiradas y bloqueos',
      tags: ['categoria-puesto-catalogos'],
      security: [{ bearerAuth: [] }],
      body: { type: 'object', additionalProperties: true },
      response: {
        ...ERROR_RESPONSE,
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: { type: 'object', additionalProperties: true },
          },
        },
      },
    },
  }, async (req, reply) => {
    try {
      const parsed = GenerarVersionCatalogoSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send(validationError(parsed.error.issues));
      }
      const data = await versionService.calcularVistaPrevia(parsed.data);
      return reply.send(ok(data));
    } catch (error: any) {
      return handleCatalogoPuestoError(error, reply);
    }
  });

  // POST /categoria-puesto-catalogos/generar-version
  app.post('/categoria-puesto-catalogos/generar-version', {
    preHandler: [requireAuth, requireRole('admin')],
    schema: {
      description:
        'Crea y activa la nueva version del catalogo, copiando la anterior y remapeando las afiliaciones',
      tags: ['categoria-puesto-catalogos'],
      security: [{ bearerAuth: [] }],
      body: { type: 'object', additionalProperties: true },
      response: {
        ...ERROR_RESPONSE,
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: { type: 'object', additionalProperties: true },
          },
        },
      },
    },
  }, async (req, reply) => {
    try {
      const parsed = GenerarVersionCatalogoSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send(validationError(parsed.error.issues));
      }
      const { userId, userUid } = getTokenUser(req.user);
      const data = await versionService.aplicarVersion({
        ...parsed.data,
        actor: userUid ?? (userId != null ? String(userId) : 'ADMIN'),
      });
      return reply.send(ok(data));
    } catch (error: any) {
      return handleCatalogoPuestoError(error, reply);
    }
  });

  // GET /categoria-puesto-catalogos/:catalogoId/lote
  app.get('/categoria-puesto-catalogos/:catalogoId/lote', {
    preHandler: [requireAuth, requireRole('admin')],
    schema: {
      description:
        'Cambios pendientes de aplicar en Firebird para los afiliados de la version',
      tags: ['categoria-puesto-catalogos'],
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['catalogoId'],
        properties: { catalogoId: { type: 'number' } },
      },
      response: {
        ...ERROR_RESPONSE,
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: { type: 'array', items: { type: 'object', additionalProperties: true } },
          },
        },
      },
    },
  }, async (req, reply) => {
    try {
      const parsed = CatalogoPuestoIdParamSchema.safeParse(req.params);
      if (!parsed.success) {
        return reply.code(400).send(validationError(parsed.error.issues));
      }
      const data = await loteService.obtenerLote(parsed.data.catalogoId);
      return reply.send(ok(data));
    } catch (error: any) {
      return handleCatalogoPuestoError(error, reply);
    }
  });

  // POST /categoria-puesto-catalogos/lote/preview
  app.post('/categoria-puesto-catalogos/lote/preview', {
    preHandler: [requireAuth, requireRole('admin')],
    schema: {
      description: 'Valida el lote de cambios (contenido del Excel) antes de aplicarlo',
      tags: ['categoria-puesto-catalogos'],
      security: [{ bearerAuth: [] }],
      body: { type: 'object', additionalProperties: true },
      response: {
        ...ERROR_RESPONSE,
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: { type: 'object', additionalProperties: true },
          },
        },
      },
    },
  }, async (req, reply) => {
    try {
      const parsed = PreviewLoteSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send(validationError(parsed.error.issues));
      }
      const data = await loteService.previewLote(
        parsed.data.catalogoId,
        parsed.data.decisiones,
      );
      return reply.send(ok(data));
    } catch (error: any) {
      return handleCatalogoPuestoError(error, reply);
    }
  });

  // POST /categoria-puesto-catalogos/lote/aplicar
  app.post('/categoria-puesto-catalogos/lote/aplicar', {
    preHandler: [requireAuth, requireRole('admin')],
    schema: {
      description:
        'Aplica el lote: actualiza la relacion laboral y genera el movimiento CS hacia Firebird',
      tags: ['categoria-puesto-catalogos'],
      security: [{ bearerAuth: [] }],
      body: { type: 'object', additionalProperties: true },
      response: {
        ...ERROR_RESPONSE,
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: { type: 'object', additionalProperties: true },
          },
        },
      },
    },
  }, async (req, reply) => {
    try {
      const parsed = AplicarLoteSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send(validationError(parsed.error.issues));
      }
      const { userId, userUid } = getTokenUser(req.user);
      const data = await loteService.aplicarLote(
        parsed.data.catalogoId,
        parsed.data.decisiones,
        parsed.data.periodo,
        parsed.data.fechaMovimiento,
        userUid ?? (userId != null ? String(userId) : 'ADMIN'),
        userId,
        userUid,
      );
      return reply.send(ok(data));
    } catch (error: any) {
      return handleCatalogoPuestoError(error, reply);
    }
  });
}
