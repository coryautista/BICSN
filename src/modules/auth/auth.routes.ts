import { FastifyInstance } from 'fastify';
import { ok, fail } from '../../utils/http.js';
import { RegisterSchema, LoginSchema, ChangePasswordSchema } from './auth.schemas.js';
import { denylistAccessToken } from './infrastructure/security/AuthTokenService.js';
import { requireAuth } from './auth.middleware.js';
import type { RegisterCommand } from './application/commands/RegisterCommand.js';
import type { LoginCommand } from './application/commands/LoginCommand.js';
import type { RefreshTokenCommand } from './application/commands/RefreshTokenCommand.js';
import type { ChangePasswordCommand } from './application/commands/ChangePasswordCommand.js';
import type { IAuthRepository } from './domain/repositories/IAuthRepository.js';
import { handleAuthError } from './infrastructure/errorHandler.js';
function setCookie(reply: any, name: string, value: string, path: string) {
  const host = reply.request.hostname;
  const isLocalhost = host === 'localhost' || host === '127.0.0.1';
  const isDevTunnel = host.endsWith('.devtunnels.ms');

  reply.setCookie(name, value, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path,
    domain: (isLocalhost || isDevTunnel) ? undefined : process.env.COOKIE_DOMAIN,
    ...(name === 'access_token' && { maxAge: 15 * 60 * 1000 })
  });
}

function clearAuthCookies(app: FastifyInstance, reply: any) {
  const clearOptions: any = { path: '/v1/auth' };
  if (app.config.cookie.domain && app.config.cookie.domain !== 'localhost') {
    clearOptions.domain = app.config.cookie.domain;
  }
  reply.clearCookie('refresh_token', clearOptions);
  reply.clearCookie('access_token', { path: '/' });
}

export default async function authRoutes(app: FastifyInstance) {
  app.post('/auth/register', {
    schema: {
      description: 'Register a new user',
      tags: ['auth'],
      body: {
        type: 'object',
        required: ['username', 'password'],
        properties: {
          username: { type: 'string', minLength: 3, maxLength: 100 },
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8 },
          displayName: { type: 'string', maxLength: 255 },
          photoPath: { type: 'string', maxLength: 255 },
          idOrganica0: { type: ['string', 'integer'], pattern: '^[A-Za-z0-9]{1,2}$', minLength: 1, maxLength: 2 },
          idOrganica1: { type: ['string', 'integer'], pattern: '^[A-Za-z0-9]{1,2}$', minLength: 1, maxLength: 2 },
          idOrganica2: { type: ['string', 'integer'], pattern: '^[A-Za-z0-9]{1,2}$', minLength: 1, maxLength: 2 },
          idOrganica3: { type: ['string', 'integer'], pattern: '^[A-Za-z0-9]{1,2}$', minLength: 1, maxLength: 2 }
        }
      },
      response: {
        201: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                username: { type: 'string' },
                email: { type: 'string' },
                displayName: { type: 'string' },
                photoPath: { type: 'string' },
                idOrganica0: { type: ['string', 'null'] },
                idOrganica1: { type: ['string', 'null'] },
                idOrganica2: { type: ['string', 'null'] },
                idOrganica3: { type: ['string', 'null'] }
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
              properties: {
                code: { type: 'string' },
                message: { type: 'string' }
              }
            }
          }
        },
        500: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string' },
                message: { type: 'string' }
              }
            }
          }
        }
      }
    }
  }, async (req, reply) => {
    const parsed = RegisterSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(fail(parsed.error.message));
    try {
      // Resolve RegisterCommand from DI container
      const registerCommand = req.diScope.resolve<RegisterCommand>('registerCommand');
      const u = await registerCommand.execute({
        username: parsed.data.username,
        email: parsed.data.email,
        password: parsed.data.password,
        displayName: parsed.data.displayName,
        photoPath: parsed.data.photoPath,
        idOrganica0: parsed.data.idOrganica0,
        idOrganica1: parsed.data.idOrganica1,
        idOrganica2: parsed.data.idOrganica2,
        idOrganica3: parsed.data.idOrganica3
      });
      return reply.code(201).send(ok({
        id: u.id,
        username: u.username,
        email: u.email,
        displayName: u.displayName,
        photoPath: u.photoPath,
        idOrganica0: u.idOrganica0,
        idOrganica1: u.idOrganica1,
        idOrganica2: u.idOrganica2,
        idOrganica3: u.idOrganica3
      }));
    } catch (error) {
      return handleAuthError(error, reply);
    }
  });

  app.post('/auth/login', {
    schema: {
      description: 'Login user',
      tags: ['auth'],
      body: {
        type: 'object',
        required: ['usernameOrEmail', 'password'],
        properties: {
          usernameOrEmail: { type: 'string', minLength: 3 },
          password: { type: 'string', minLength: 1 }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                userId: { type: 'string' },
                username: { type: 'string' },
                accessToken: { type: 'string' },
                accessExp: { type: 'number' }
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
              properties: {
                code: { type: 'string' },
                message: { type: 'string' }
              }
            }
          }
        },
        401: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string' },
                message: { type: 'string' }
              }
            }
          }
        },
        423: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string' },
                message: { type: 'string' }
              }
            }
          }
        },
        500: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string' },
                message: { type: 'string' }
              }
            }
          }
        }
      }
    }
  }, async (req, reply) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      console.log('Auth login validation error:', parsed.error.issues);
      return reply.code(400).send(fail(parsed.error.message));
    }
    console.log('Auth login attempt for:', parsed.data.usernameOrEmail);
    try {
      const ip = req.ip;
      const ua = req.headers['user-agent'] as string | undefined;
      
      // Resolve LoginCommand from DI container
      const loginCommand = req.diScope.resolve<LoginCommand>('loginCommand');
      const { userId, username, accessToken, accessExp, refreshToken } =
        await loginCommand.execute({
          usernameOrEmail: parsed.data.usernameOrEmail,
          password: parsed.data.password,
          ip,
          userAgent: ua
        });

      console.log('Auth login successful for user:', userId);
      setCookie(reply, 'refresh_token', refreshToken, '/v1/auth');
      setCookie(reply, 'access_token', accessToken, '/');
      return reply.send(ok({ userId, username, accessToken, accessExp }));
    } catch (error) {
      return handleAuthError(error, reply);
    }
  });

  app.post('/auth/admin/login', {
    schema: {
      description: 'Login exclusivo del portal Administrador: exige organica 04-24',
      tags: ['auth'],
      body: {
        type: 'object',
        required: ['usernameOrEmail', 'password'],
        properties: {
          usernameOrEmail: { type: 'string', minLength: 3 },
          password: { type: 'string', minLength: 1 }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                userId: { type: 'string' },
                username: { type: 'string' },
                accessToken: { type: 'string' },
                accessExp: { type: 'number' }
              }
            }
          }
        },
        400: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } } }
          }
        },
        401: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } } }
          }
        },
        403: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } } }
          }
        },
        423: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } } }
          }
        },
        500: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } } }
          }
        }
      }
    }
  }, async (req, reply) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send(fail(parsed.error.message));
    }
    try {
      const ip = req.ip;
      const ua = req.headers['user-agent'] as string | undefined;

      const loginCommand = req.diScope.resolve<LoginCommand>('loginCommand');
      const { userId, username, accessToken, accessExp, refreshToken } =
        await loginCommand.execute({
          usernameOrEmail: parsed.data.usernameOrEmail,
          password: parsed.data.password,
          ip,
          userAgent: ua,
          portal: 'admin'
        });

      setCookie(reply, 'refresh_token', refreshToken, '/v1/auth');
      setCookie(reply, 'access_token', accessToken, '/');
      return reply.send(ok({ userId, username, accessToken, accessExp }));
    } catch (error) {
      return handleAuthError(error, reply);
    }
  });

  app.post('/auth/refresh', {
    schema: {
      description: 'Refresh access token',
      tags: ['auth'],
      response: {
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                rotated: { type: 'boolean' }
              }
            }
          }
        },
        401: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string' },
                message: { type: 'string' }
              }
            }
          }
        }
      }
    }
  }, async (req, reply) => {
    const token = (req.cookies?.refresh_token as string | undefined);
    if (!token) return reply.code(401).send(fail('No refresh token', 'UNAUTHORIZED'));
    try {
      const ip = req.ip;
      const ua = req.headers['user-agent'] as string | undefined;
      
      // Resolve RefreshTokenCommand from DI container
      const refreshTokenCommand = req.diScope.resolve<RefreshTokenCommand>('refreshTokenCommand');
      const { newRefreshToken } = await refreshTokenCommand.execute({
        currentRefreshToken: token,
        ip,
        userAgent: ua
      });
      
      setCookie(reply, 'refresh_token', newRefreshToken, '/v1/auth');
      return reply.send(ok({ rotated: true }));
    } catch (error) {
      return handleAuthError(error, reply);
    }
  });

  app.post('/auth/logout', {
    preHandler: [requireAuth],
    schema: {
      description: 'Logout user',
      tags: ['auth'],
      security: [{ bearerAuth: [] }],
      response: {
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: { type: 'object' }
          }
        }
      }
    }
  }, async (req: any, reply) => {
    if (req.user?.jti && req.user?.exp) {
      await denylistAccessToken(req.user.jti, req.user.sub, req.user.exp);
    }
    clearAuthCookies(app, reply);
    return reply.send(ok({}));
  });

  app.post('/auth/change-password', {
    preHandler: [requireAuth],
    schema: {
      description: 'Cambia la contraseña del usuario autenticado',
      tags: ['auth'],
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['currentPassword', 'newPassword'],
        properties: {
          currentPassword: { type: 'string', minLength: 1, maxLength: 128 },
          newPassword: { type: 'string', minLength: 8, maxLength: 128 }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                changed: { type: 'boolean' },
                sessionsRevoked: { type: 'boolean' }
              }
            }
          }
        },
        400: { type: 'object', additionalProperties: true },
        401: { type: 'object', additionalProperties: true },
        423: { type: 'object', additionalProperties: true },
        500: { type: 'object', additionalProperties: true }
      }
    }
  }, async (req, reply) => {
    const parsed = ChangePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send(fail('Datos de contraseña inválidos.', 'VALIDATION_ERROR'));
    }

    const user = req.user;
    if (!user) {
      return reply.code(401).send(fail('Token requerido', 'UNAUTHORIZED'));
    }

    try {
      const command = req.diScope.resolve<ChangePasswordCommand>('changePasswordCommand');
      await command.execute({
        userId: user.sub,
        currentPassword: parsed.data.currentPassword,
        newPassword: parsed.data.newPassword
      });

      const authRepo = req.diScope.resolve<IAuthRepository>('authRepo');
      await authRepo.revokeAllRefreshTokensForUser(user.sub);

      if (user.jti && user.exp) {
        await denylistAccessToken(user.jti, user.sub, user.exp);
      }

      clearAuthCookies(app, reply);
      return reply.send(ok({ changed: true, sessionsRevoked: true }));
    } catch (error) {
      return handleAuthError(error, reply);
    }
  });

  app.get('/me', {
    preHandler: [requireAuth],
    schema: {
      description: 'Get current user info',
      tags: ['auth'],
      security: [{ bearerAuth: [] }],
      response: {
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                sub: { type: 'string' },
                username: { type: 'string' },
                roles: {
                  type: 'array',
                  items: { type: 'string' }
                }
              }
            }
          }
        }
      }
    }
  }, async (req: any) => {
    return ok({ sub: req.user.sub, username: req.user.username, roles: req.user.roles });
  });
}
// Auth routes
