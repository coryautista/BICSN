import { FastifyInstance } from 'fastify';
import { requireAuth, requireRole } from '../auth/auth.middleware.js';
import { ok, validationError } from '../../utils/http.js';
import {
  BuscarAfiliadosQuerySchema,
  RelacionActualQuerySchema,
  AsignarCategoriaSchema
} from './asignaciones.schemas.js';
import { handleAsignacionesError } from './infrastructure/errorHandler.js';
import type { BuscarAfiliadosAsignacionQuery } from './application/queries/BuscarAfiliadosAsignacionQuery.js';
import type { GetRelacionActualAsignacionQuery } from './application/queries/GetRelacionActualAsignacionQuery.js';
import type { AsignarCategoriaCommand } from './application/commands/AsignarCategoriaCommand.js';

function getTokenUser(user: any): { userId: number | null; userUid: string | null } {
  const userUid = user?.sub ? String(user.sub) : null;
  const userId = userUid && /^\d+$/.test(userUid) ? Number(userUid) : null;
  return { userId, userUid };
}

export default async function asignacionesRoutes(app: FastifyInstance) {
  const buscarAfiliadosQuery = app.diContainer.resolve<BuscarAfiliadosAsignacionQuery>('buscarAfiliadosAsignacionQuery');
  const getRelacionActualQuery = app.diContainer.resolve<GetRelacionActualAsignacionQuery>('getRelacionActualAsignacionQuery');
  const asignarCategoriaCommand = app.diContainer.resolve<AsignarCategoriaCommand>('asignarCategoriaCommand');

  // GET /asignaciones/afiliados - búsqueda en Firebird por orgánica
  app.get('/asignaciones/afiliados', {
    preHandler: [requireAuth, requireRole('admin')],
    schema: {
      description: 'Busca afiliados en Firebird (PERSONAL + ORG_PERSONAL activo) por interno/CURP/RFC/nombre dentro de la orgánica',
      summary: 'Buscar afiliados para asignación de puesto',
      tags: ['asignaciones'],
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        required: ['org0', 'org1'],
        properties: {
          q: { type: 'string', maxLength: 100, description: 'Interno, CURP, RFC o nombre (vacío = todos)' },
          org0: { type: 'string', minLength: 2, maxLength: 2 },
          org1: { type: 'string', minLength: 2, maxLength: 2 },
          limite: { type: 'integer', minimum: 1, maximum: 200 }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  interno: { type: 'number' },
                  curp: { type: 'string', nullable: true },
                  rfc: { type: 'string', nullable: true },
                  noEmpleado: { type: 'string', nullable: true },
                  nombre: { type: 'string', nullable: true },
                  sueldo: { type: 'number', nullable: true },
                  porcentaje: { type: 'number', nullable: true },
                  bc: { type: 'string', nullable: true }
                }
              }
            }
          }
        },
        400: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              properties: { code: { type: 'string' }, message: { type: 'string' } }
            }
          }
        },
        500: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              properties: { code: { type: 'string' }, message: { type: 'string' } }
            }
          }
        }
      }
    }
  }, async (req, reply) => {
    try {
      const parsed = BuscarAfiliadosQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return reply.code(400).send(validationError(parsed.error.issues));
      }
      const resultado = await buscarAfiliadosQuery.execute(
        parsed.data.q,
        parsed.data.org0,
        parsed.data.org1,
        parsed.data.limite
      );
      return reply.send(ok(resultado));
    } catch (error: any) {
      return handleAsignacionesError(error, reply);
    }
  });

  // GET /asignaciones/relacion-actual - relación SQL vs Firebird
  app.get('/asignaciones/relacion-actual', {
    preHandler: [requireAuth, requireRole('admin')],
    schema: {
      description: 'Devuelve la relación afiliado-puesto vigente en SQL Server, los datos de Firebird ORG_PERSONAL, el diff y el histórico',
      summary: 'Relación actual SQL vs Firebird',
      tags: ['asignaciones'],
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        required: ['interno', 'org0', 'org1'],
        properties: {
          interno: { type: 'number' },
          org0: { type: 'string', minLength: 2, maxLength: 2 },
          org1: { type: 'string', minLength: 2, maxLength: 2 },
          curp: { type: 'string', maxLength: 20 },
          rfc: { type: 'string', maxLength: 20 }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: { type: 'object', additionalProperties: true }
          }
        },
        404: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              properties: { code: { type: 'string' }, message: { type: 'string' } }
            }
          }
        },
        400: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              properties: { code: { type: 'string' }, message: { type: 'string' } }
            }
          }
        },
        500: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              properties: { code: { type: 'string' }, message: { type: 'string' } }
            }
          }
        }
      }
    }
  }, async (req, reply) => {
    try {
      const parsed = RelacionActualQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return reply.code(400).send(validationError(parsed.error.issues));
      }
      const resultado = await getRelacionActualQuery.execute(
        parsed.data.interno,
        parsed.data.org0,
        parsed.data.org1,
        parsed.data.curp ?? null,
        parsed.data.rfc ?? null
      );
      return reply.send(ok(resultado));
    } catch (error: any) {
      return handleAsignacionesError(error, reply);
    }
  });

  // POST /asignaciones/asignar - asignar/cambiar categoría de puesto
  app.post('/asignaciones/asignar', {
    preHandler: [requireAuth, requireRole('admin')],
    schema: {
      description:
        'Asigna o cambia la categoría de puesto de un afiliado. Actualiza SQL Server (relación + histórico + snapshot). ' +
        'Si los datos difieren de Firebird genera un movimiento CS para el flujo existente; si todo es igual solo asocia en SQL Server.',
      summary: 'Asignar categoría de puesto a afiliado',
      tags: ['asignaciones'],
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: [
          'interno', 'org0', 'org1', 'categoriaPuestoOrgId',
          'aplicarSueldoCategoria', 'periodo', 'fechaMovimiento', 'motivo'
        ],
        properties: {
          interno: { type: 'number' },
          org0: { type: 'string', minLength: 2, maxLength: 2 },
          org1: { type: 'string', minLength: 2, maxLength: 2 },
          curp: { type: 'string', maxLength: 20, nullable: true },
          rfc: { type: 'string', maxLength: 20, nullable: true },
          categoriaPuestoOrgId: { type: 'number' },
          aplicarSueldoCategoria: { type: 'boolean' },
          sueldoManual: { type: 'number', nullable: true },
          periodo: { type: 'string', pattern: '^[0-9]{4}$' },
          fechaMovimiento: { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
          motivo: { type: 'string', minLength: 5, maxLength: 500 }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: { type: 'object', additionalProperties: true }
          }
        },
        400: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              properties: { code: { type: 'string' }, message: { type: 'string' } }
            }
          }
        },
        409: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              properties: { code: { type: 'string' }, message: { type: 'string' } }
            }
          }
        },
        500: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              properties: { code: { type: 'string' }, message: { type: 'string' } }
            }
          }
        }
      }
    }
  }, async (req, reply) => {
    try {
      const parsed = AsignarCategoriaSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send(validationError(parsed.error.issues));
      }
      const { userId, userUid } = getTokenUser(req.user);
      const resultado = await asignarCategoriaCommand.execute({
        ...parsed.data,
        userId,
        userUid
      });
      return reply.send(ok(resultado));
    } catch (error: any) {
      return handleAsignacionesError(error, reply);
    }
  });
}
