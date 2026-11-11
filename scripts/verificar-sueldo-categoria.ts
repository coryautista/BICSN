import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import sql from 'mssql';

/**
 * Verifica la regla de negocio "sueldo de categoria = ingreso bruto x porcentaje"
 * en el backend de Calidad (busqueda de asignaciones y relacion-actual).
 *
 *   npx tsx scripts/verificar-sueldo-categoria.ts
 */
const arg = (name: string): string | undefined =>
  process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const BASE_URL = arg('base-url') ?? 'http://10.20.1.92:8080';

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const casosFormula: [number, number, number][] = [
  [24765.9, 60, 14859.54],
  [24765.9, 65, 16097.84],
  [12705.81, 75, 9529.36],
  [11156.13, 86, 9594.27]
];
for (const [bruto, porcentaje, esperado] of casosFormula) {
  assert.equal(round2(bruto * porcentaje / 100), esperado, `FORMULA:${bruto}x${porcentaje}%`);
}

const pool = await new sql.ConnectionPool({
  server: process.env.SQLSERVER_SERVER,
  user: process.env.SQLSERVER_USER,
  password: process.env.SQLSERVER_PASSWORD,
  database: 'SII-ISSSSPEA',
  options: { trustServerCertificate: true, encrypt: false }
}).connect();

try {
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
      idOrganica1: 'A2',
      idOrganica2: '01',
      idOrganica3: '01'
    },
    String(process.env.JWT_ACCESS_SECRET),
    { issuer: process.env.JWT_ISS, audience: process.env.JWT_AUD, expiresIn: '15m' }
  );
  const headers = { Authorization: `Bearer ${token}` };
  const fallos: string[] = [];

  const casos: { interno: number; esperado: number; porcentaje: number }[] = [
    { interno: 64839, esperado: 16097.84, porcentaje: 65 },
    { interno: 80414, esperado: 9529.36, porcentaje: 75 }
  ];
  const resultados: any[] = [];
  for (const caso of casos) {
    const response = await fetch(`${BASE_URL}/v1/asignaciones/afiliados?q=${caso.interno}&org0=04&org1=A2&limite=10`, { headers });
    const payload: any = await response.json();
    if (!response.ok) throw new Error(`HTTP_${response.status}:${JSON.stringify(payload).slice(0, 300)}`);
    const fila = (payload.data ?? []).find((item: any) => Number(item.interno) === caso.interno);
    if (!fila) { fallos.push(`interno ${caso.interno}: no encontrado en la busqueda`); continue; }
    if (typeof fila.sueldoCategoria !== 'number') fallos.push(`interno ${caso.interno}: sueldoCategoria ${typeof fila.sueldoCategoria}`);
    if (Math.abs(Number(fila.sueldoCategoria) - caso.esperado) > 0.01) fallos.push(`interno ${caso.interno}: sueldoCategoria ${fila.sueldoCategoria} != ${caso.esperado}`);
    if (Math.abs(Number(fila.categoriaPorcentaje) - caso.porcentaje) > 0.01) fallos.push(`interno ${caso.interno}: porcentaje ${fila.categoriaPorcentaje} != ${caso.porcentaje}`);
    resultados.push({ interno: caso.interno, categoria: fila.categoria, categoriaPorcentaje: fila.categoriaPorcentaje, sueldoCategoria: fila.sueldoCategoria, sueldoDelphi: fila.sueldo });
  }

  const relacion = await fetch(`${BASE_URL}/v1/asignaciones/relacion-actual?interno=64839&org0=04&org1=A2`, { headers });
  const relacionPayload: any = await relacion.json();
  if (!relacion.ok) throw new Error(`HTTP_${relacion.status}:${JSON.stringify(relacionPayload).slice(0, 300)}`);
  const catalogoId = relacionPayload.data?.categoria?.categoriaPuestoCatalogoId;
  if (typeof catalogoId !== 'number') fallos.push(`relacion-actual.categoria.categoriaPuestoCatalogoId: ${typeof catalogoId}`);

  console.log(JSON.stringify({ formula: 'OK', casos: resultados, catalogoId, fallos }, null, 2));
  if (fallos.length > 0) {
    console.log('SUELDO_CATEGORIA_ERROR');
    process.exitCode = 1;
  } else {
    console.log('SUELDO_CATEGORIA_OK');
  }
} finally {
  await pool.close();
}
