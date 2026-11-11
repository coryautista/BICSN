import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import sql from 'mssql';

/**
 * Verifica que GET /v1/asignaciones/relacion-actual entregue los IDs como
 * numeros (no strings). Regresion del bug donde categoriaPuestoCatalogoId
 * (bigint) se serializaba como string y rompia el Zod del Administrador.
 *
 *   npx tsx scripts/verificar-relacion-actual-tipos.ts
 *   npx tsx scripts/verificar-relacion-actual-tipos.ts --base-url=http://10.20.1.92:8080
 */
const arg = (name: string): string | undefined =>
  process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const BASE_URL = arg('base-url') ?? 'http://10.20.1.92:8080';

const pool = await new sql.ConnectionPool({
  server: process.env.SQLSERVER_SERVER,
  user: process.env.SQLSERVER_USER,
  password: process.env.SQLSERVER_PASSWORD,
  database: 'SII-ISSSSPEA',
  options: { trustServerCertificate: true, encrypt: false }
}).connect();

try {
  const db = String((await pool.request().query('SELECT DB_NAME() AS Nombre')).recordset[0]?.Nombre ?? '');
  assert.equal(db, 'SII-ISSSSPEA', 'DESTINO_SQL_NO_PERMITIDO');

  const relacion = (await pool.request().query(`
    SELECT TOP 1 v.Interno, v.ClaveOrganica1
    FROM afi.AfiliadoOrgVigente v
    WHERE v.Estado = 'ACTIVA'
      AND v.CategoriaPuestoOrgId IS NOT NULL
      AND v.ClaveOrganica0 = '04'
      AND ISNUMERIC(v.Interno) = 1
    ORDER BY v.AfiliadoOrgVigenteId DESC;
  `)).recordset[0];
  if (!relacion) throw new Error('SIN_RELACION_VIGENTE_PARA_PROBAR');

  const interno = Number(relacion.Interno);
  const org1 = String(relacion.ClaveOrganica1).trim();
  const admin = (await pool.request().query(
    'SELECT TOP 1 u.id FROM auth.[user] u JOIN auth.userRole ur ON ur.userId = u.id JOIN auth.role r ON r.id = ur.roleId WHERE r.name = \'admin\' ORDER BY u.username;'
  )).recordset[0];
  if (!admin) throw new Error('SIN_USUARIO_ADMIN');
  const token = jwt.sign(
    {
      sub: String(admin.id),
      roles: ['admin'],
      entidades: [true],
      jti: randomUUID(),
      idOrganica0: '04',
      idOrganica1: org1,
      idOrganica2: '01',
      idOrganica3: '01'
    },
    String(process.env.JWT_ACCESS_SECRET),
    { issuer: process.env.JWT_ISS, audience: process.env.JWT_AUD, expiresIn: '15m' }
  );

  const url = `${BASE_URL}/v1/asignaciones/relacion-actual?interno=${interno}&org0=04&org1=${encodeURIComponent(org1)}`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const payload: any = await response.json();
  if (!response.ok) throw new Error(`HTTP_${response.status}:${JSON.stringify(payload).slice(0, 400)}`);

  const data = payload.data ?? payload;
  const fallos: string[] = [];
  const esNumero = (valor: unknown) => typeof valor === 'number' && Number.isFinite(valor);
  const revisar = (campo: string, valor: unknown, requerido = true) => {
    if (valor === null || valor === undefined) {
      if (requerido) fallos.push(`${campo}: valor nulo`);
      return;
    }
    if (!esNumero(valor)) fallos.push(`${campo}: ${typeof valor} (${String(valor)})`);
  };

  const r = data.relacion ?? {};
  revisar('relacion.afiliadoOrgVigenteId', r.afiliadoOrgVigenteId);
  revisar('relacion.afiliadoOrgId', r.afiliadoOrgId, false);
  revisar('relacion.afiliadoId', r.afiliadoId, false);
  revisar('relacion.folio', r.folio, false);
  revisar('relacion.interno', r.interno, false);

  if (data.categoria) {
    revisar('categoria.categoriaPuestoOrgId', data.categoria.categoriaPuestoOrgId);
    revisar('categoria.categoriaPuestoCatalogoId', data.categoria.categoriaPuestoCatalogoId);
  }

  const disponibles: any[] = Array.isArray(data.categoriasDisponibles) ? data.categoriasDisponibles : [];
  if (disponibles.length === 0) fallos.push('categoriasDisponibles: lista vacia (no se ejercio el caso)');
  disponibles.forEach((categoria, index) => {
    revisar(`categoriasDisponibles[${index}].categoriaPuestoOrgId`, categoria.categoriaPuestoOrgId);
    revisar(`categoriasDisponibles[${index}].categoriaPuestoCatalogoId`, categoria.categoriaPuestoCatalogoId);
    revisar(`categoriasDisponibles[${index}].anioVigencia`, categoria.anioVigencia, false);
  });

  (data.historico ?? []).forEach((fila: any, index: number) => {
    revisar(`historico[${index}].afiliadoOrgCategoriaHistoricoId`, fila.afiliadoOrgCategoriaHistoricoId);
  });
  if (data.movimientoPendiente) revisar('movimientoPendiente.id', data.movimientoPendiente.id);
  if (data.categoriaPendiente) revisar('categoriaPendiente.categoriaPuestoOrgId', data.categoriaPendiente.categoriaPuestoOrgId);

  console.log(JSON.stringify({
    ambiente: db,
    interno,
    org: `04/${org1}`,
    categoriasDisponibles: disponibles.length,
    categoriaActual: data.categoria ? data.categoria.categoria : null,
    muestraCatalogoId: disponibles[0]?.categoriaPuestoCatalogoId ?? null,
    fallos
  }, null, 2));

  if (fallos.length > 0) {
    console.log('RELACION_ACTUAL_TIPOS_ERROR');
    process.exitCode = 1;
  } else {
    console.log('RELACION_ACTUAL_TIPOS_OK');
  }
} finally {
  await pool.close();
}
