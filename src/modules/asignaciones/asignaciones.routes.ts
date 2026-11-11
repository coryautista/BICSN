import { FastifyInstance } from 'fastify';
import { requireAuth, requireRole } from '../auth/auth.middleware.js';
import { ok, validationError } from '../../utils/http.js';
import {
  BuscarAfiliadosQuerySchema,
  RelacionActualQuerySchema,
  AsignarCategoriaSchema,
  MovimientoIdParamSchema,
  MovimientoDecisionSchema
} from './asignaciones.schemas.js';
import { handleAsignacionesError } from './infrastructure/errorHandler.js';
import type { BuscarAfiliadosAsignacionQuery } from './application/queries/BuscarAfiliadosAsignacionQuery.js';
import type { GetRelacionActualAsignacionQuery } from './application/queries/GetRelacionActualAsignacionQuery.js';
import type { AsignarCategoriaCommand } from './application/commands/AsignarCategoriaCommand.js';
import type { AprobarMovimientoAsignacionCommand } from './application/commands/AprobarMovimientoAsignacionCommand.js';

function getTokenUser(user: any): { userId: number | null; userUid: string | null } {
  const userUid = user?.sub ? String(user.sub) : null;
  const userId = userUid && /^\d+$/.test(userUid) ? Number(userUid) : null;
  return { userId, userUid };
}

export default async function asignacionesRoutes(app: FastifyInstance) {
  const buscarAfiliadosQuery = app.diContainer.resolve<BuscarAfiliadosAsignacionQuery>('buscarAfiliadosAsignacionQuery');
  const getRelacionActualQuery = app.diContainer.resolve<GetRelacionActualAsignacionQuery>('getRelacionActualAsignacionQuery');
  const asignarCategoriaCommand = app.diContainer.resolve<AsignarCategoriaCommand>('asignarCategoriaCommand');
  const aprobarMovimientoAsignacionCommand = app.diContainer.resolve<AprobarMovimientoAsignacionCommand>('aprobarMovimientoAsignacionCommand');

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
                  bc: { type: 'string', nullable: true },
                  activoFirebird: { type: 'string', nullable: true },
                  afiliadoOrgId: { type: 'number', nullable: true },
                  afiliadoId: { type: 'number', nullable: true },
                  folio: { type: 'number', nullable: true },
                  tieneRelacion: { type: 'boolean' },
                  categoriaPuestoOrgId: { type: 'number', nullable: true },
                  categoria: { type: 'string', nullable: true },
                  nombreCategoria: { type: 'string', nullable: true },
                  categoriaPorcentaje: { type: 'number', nullable: true },
                  sueldoCategoria: { type: 'number', nullable: true },
                  estadoRelacion: { type: 'string', enum: ['SIN_RELACION', 'SIN_CATEGORIA', 'CON_CATEGORIA', 'MULTIPLE'] },
                  puedeAsignar: { type: 'boolean' }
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
      description: 'Devuelve la relación afiliado-puesto vigente en SQL Server, los datos de Firebird ORG_PERSONAL, el diff informativo, el histórico, el movimiento pendiente y las categorías disponibles. La relación se resuelve solo por interno + orgánica.',
      summary: 'Relación actual SQL vs Firebird',
      tags: ['asignaciones'],
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        required: ['interno', 'org0', 'org1'],
        properties: {
          interno: { type: 'number' },
          org0: { type: 'string', minLength: 2, maxLength: 2 },
          org1: { type: 'string', minLength: 2, maxLength: 2 }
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
        parsed.data.org1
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
        'Asigna o cambia la categoría de puesto de un afiliado. La relación se resuelve solo por interno + orgánica; ' +
        'si no existe relación activa, crea únicamente la relación vigente (sin alta de afiliado ni de AfiliadoOrg). ' +
        'Compara la base de cotización calculada (bruto * porcentaje / 100) contra Firebird (tolerancia de centavos). ' +
        'Si difiere exige confirmarMovimiento=true e inserta un movimiento CS estatus A con histórico PENDIENTE, ' +
        'sin actualizar la relación vigente; si coincide actualiza AfiliadoOrgVigente y el trigger escribe el histórico EFECTIVA.',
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
          categoriaPuestoOrgId: { type: 'number' },
          aplicarSueldoCategoria: { type: 'boolean' },
          sueldoManual: { type: 'number', nullable: true },
          periodo: { type: 'string', pattern: '^[0-9]{4}$' },
          fechaMovimiento: { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
          motivo: { type: 'string', minLength: 5, maxLength: 500 },
          confirmarMovimiento: {
            type: 'boolean',
            description:
              'Confirmación explícita del usuario. Si se requiere movimiento CS y no es true, responde 409 ASIGNACION_CONFIRMACION_REQUERIDA sin escribir.'
          },
          esAltaCambioEntidad: {
            type: 'boolean',
            description:
              'Excepción al bloqueo SUELDO_MENOR_BLOQUEADO, solo para altas por cambio de entidad.'
          }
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

  // POST /asignaciones/movimientos/:movimientoId/aprobar
  app.post('/asignaciones/movimientos/:movimientoId/aprobar', {
    preHandler: [requireAuth, requireRole('admin')],
    schema: {
      description: 'Autoriza un movimiento CS pendiente (tipo 5, estatus A). No modifica Firebird ni la relación vigente: el cambio se aplica al procesar la quincena.',
      summary: 'Aprobar movimiento CS de asignación',
      tags: ['asignaciones'],
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['movimientoId'],
        properties: {
          movimientoId: { type: 'number' }
        }
      },
      body: {
        type: 'object',
        properties: {
          motivo: { type: 'string', maxLength: 500 }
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
      const params = MovimientoIdParamSchema.safeParse(req.params);
      if (!params.success) {
        return reply.code(400).send(validationError(params.error.issues));
      }
      const body = MovimientoDecisionSchema.safeParse(req.body ?? {});
      if (!body.success) {
        return reply.code(400).send(validationError(body.error.issues));
      }
      const { userId, userUid } = getTokenUser(req.user);
      const resultado = await aprobarMovimientoAsignacionCommand.aprobar({
        movimientoId: params.data.movimientoId,
        motivo: body.data.motivo ?? null,
        userId,
        userUid
      });
      return reply.send(ok(resultado));
    } catch (error: any) {
      return handleAsignacionesError(error, reply);
    }
  });

  // POST /asignaciones/movimientos/:movimientoId/rechazar
  app.post('/asignaciones/movimientos/:movimientoId/rechazar', {
    preHandler: [requireAuth, requireRole('admin')],
    schema: {
      description: 'Rechaza un movimiento CS pendiente o autorizado (tipo 5, estatus A): lo marca como C, marca el histórico RECHAZADA y no toca la relación vigente ni Firebird.',
      summary: 'Rechazar movimiento CS de asignación',
      tags: ['asignaciones'],
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['movimientoId'],
        properties: {
          movimientoId: { type: 'number' }
        }
      },
      body: {
        type: 'object',
        properties: {
          motivo: { type: 'string', maxLength: 500 }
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
      const params = MovimientoIdParamSchema.safeParse(req.params);
      if (!params.success) {
        return reply.code(400).send(validationError(params.error.issues));
      }
      const body = MovimientoDecisionSchema.safeParse(req.body ?? {});
      if (!body.success) {
        return reply.code(400).send(validationError(body.error.issues));
      }
      const resultado = await aprobarMovimientoAsignacionCommand.rechazar({
        movimientoId: params.data.movimientoId,
        motivo: body.data.motivo ?? null
      });
      return reply.send(ok(resultado));
    } catch (error: any) {
      return handleAsignacionesError(error, reply);
    }
  });
}
