import assert from 'node:assert/strict';
import Fastify from 'fastify';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { env } from '../src/config/env.js';
import { connectDatabase, closeDatabaseConnection, getPool } from '../src/db/mssql.js';
import { polizaAportacionRetencionQnaRoutes } from '../src/modules/reportes/polizaAportacionRetencionQna/polizaAportacionRetencionQna.routes.js';
import { GetPolizaAportacionRetencionQnaQuery } from '../src/modules/reportes/polizaAportacionRetencionQna/application/queries/GetPolizaAportacionRetencionQnaQuery.js';
import { PolizaAportacionRetencionQnaRepository } from '../src/modules/reportes/polizaAportacionRetencionQna/infrastructure/persistence/PolizaAportacionRetencionQnaRepository.js';

async function findTestUsers(): Promise<{ adminId: string; nonAdminId: string }> {
  const pool = getPool();
  const admin = await pool.request().query(`
    SELECT TOP (1) u.id
    FROM auth.[user] u
    JOIN auth.userRole ur ON ur.userId = u.id
    JOIN auth.[role] r ON r.id = ur.roleId
    WHERE LOWER(r.name) = 'admin'
    ORDER BY u.username
  `);
  const nonAdmin = await pool.request().query(`
    SELECT TOP (1) u.id
    FROM auth.[user] u
    WHERE NOT EXISTS (
      SELECT 1
      FROM auth.userRole ur
      JOIN auth.[role] r ON r.id = ur.roleId
      WHERE ur.userId = u.id AND LOWER(r.name) = 'admin'
    )
    ORDER BY u.username
  `);

  const adminId = admin.recordset[0]?.id;
  const nonAdminId = nonAdmin.recordset[0]?.id;
  if (!adminId || !nonAdminId) {
    throw new Error('No hay usuarios admin y no-admin para ejecutar la prueba HTTP.');
  }

  return { adminId: String(adminId), nonAdminId: String(nonAdminId) };
}

function createToken(userId: string, roles: string[]): string {
  return jwt.sign(
    {
      sub: userId,
      roles,
      entidades: [false],
      jti: uuidv4(),
      iss: env.jwt.iss,
      aud: env.jwt.aud,
      idOrganica0: '04',
      idOrganica1: '24',
    },
    env.jwt.accessSecret,
    { expiresIn: '5m' },
  );
}

await connectDatabase();
const { adminId, nonAdminId } = await findTestUsers();

const app = Fastify({ logger: false });
const repo = new PolizaAportacionRetencionQnaRepository();
const query = new GetPolizaAportacionRetencionQnaQuery(repo);

app.decorateRequest('user', null);
app.decorateRequest('diScope', null);
app.addHook('onRequest', async (request) => {
  (request as any).diScope = {
    resolve: () => query,
  };
});

await app.register(polizaAportacionRetencionQnaRoutes, {
  prefix: '/v1/reportes/poliza-aportacion-retencion-qna',
});

try {
  const sinToken = await app.inject({
    method: 'GET',
    url: '/v1/reportes/poliza-aportacion-retencion-qna?periodo=1726&org0=04&org1=24',
  });
  assert.equal(sinToken.statusCode, 401);

  const sinRol = await app.inject({
    method: 'GET',
    url: '/v1/reportes/poliza-aportacion-retencion-qna?periodo=1726&org0=04&org1=24',
    headers: { authorization: `Bearer ${createToken(nonAdminId, ['Capturista'])}` },
  });
  assert.equal(sinRol.statusCode, 403);

  const invalido = await app.inject({
    method: 'GET',
    url: '/v1/reportes/poliza-aportacion-retencion-qna?periodo=2526&org0=04&org1=24',
    headers: { authorization: `Bearer ${createToken(adminId, ['admin'])}` },
  });
  assert.equal(invalido.statusCode, 400);

  const ok = await app.inject({
    method: 'GET',
    url: '/v1/reportes/poliza-aportacion-retencion-qna?periodo=1726&org0=04&org1=24',
    headers: { authorization: `Bearer ${createToken(adminId, ['admin'])}` },
  });
  assert.equal(ok.statusCode, 200);

  const body = ok.json();
  assert.equal(body.ok, true);
  assert.equal(body.data.periodo.clave, '1726');
  assert.equal(body.data.periodo.descripcion, '1a. Quincena de Septiembre de 2026');
  assert.equal(body.data.organica.org0, '04');
  assert.equal(body.data.organica.org1, '24');
  assert.deepEqual(
    body.data.polizas.map((poliza: { clave: string }) => poliza.clave),
    ['FONDO_AHORRO', 'FONDO_PRESTACIONES', 'FONDO_VIVIENDA', 'SAR', 'PMP'],
  );
  assert.equal(body.data.polizas[0].totalCargo, 169751.22);
  assert.equal(body.data.polizas[0].totalAbono, 169751.22);
  assert.equal(body.data.polizas[4].totalCargo, 54170.72);

  console.log(
    JSON.stringify({
      check: 'POLIZA_APORTACION_RETENCION_QNA_HTTP',
      statuses: {
        sinToken: sinToken.statusCode,
        sinRol: sinRol.statusCode,
        invalido: invalido.statusCode,
        ok: ok.statusCode,
      },
      sections: body.data.polizas.length,
    }),
  );
} finally {
  await app.close();
  await closeDatabaseConnection();
}

console.log('POLIZA_APORTACION_RETENCION_QNA_HTTP_OK');
