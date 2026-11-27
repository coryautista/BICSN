import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  mapearPolizas,
  PolizaAportacionRetencionQnaRepository,
} from '../src/modules/reportes/polizaAportacionRetencionQna/infrastructure/persistence/PolizaAportacionRetencionQnaRepository.js';
import { GetPolizaAportacionRetencionQnaQuery } from '../src/modules/reportes/polizaAportacionRetencionQna/application/queries/GetPolizaAportacionRetencionQnaQuery.js';
import { PolizaAportacionRetencionQnaParamsSchema } from '../src/modules/reportes/polizaAportacionRetencionQna/polizaAportacionRetencionQna.schemas.js';

const rows = [
  {
    MOVCUENTA: '1122-01-150-04024',
    MOVCARGO: 101608.65,
    MOVABONO: 0,
    MOVCONCEPTO: 'FONDO DE AHORRO',
  },
  {
    MOVCUENTA: '1122-02-150-04024',
    MOVCARGO: 59564.95,
    MOVABONO: 0,
    MOVCONCEPTO: 'CAPITAL - PCP',
  },
  {
    MOVCUENTA: '1122-03-150-04024',
    MOVCARGO: 8577.62,
    MOVABONO: 0,
    MOVCONCEPTO: 'INTERES - PCP',
  },
  {
    MOVCUENTA: '2255-20-150-04024',
    MOVCARGO: 0,
    MOVABONO: 101608.65,
    MOVCONCEPTO: 'FONDO DE AHORRO',
  },
  {
    MOVCUENTA: '1126-01-150-04024',
    MOVCARGO: 0,
    MOVABONO: 59564.95,
    MOVCONCEPTO: 'CAPITAL - PCP',
  },
  {
    MOVCUENTA: '2191-150-04-04024',
    MOVCARGO: 0,
    MOVABONO: 8577.62,
    MOVCONCEPTO: 'INTERES - PCP',
  },
  { MOVCUENTA: null, MOVCARGO: null, MOVABONO: null, MOVCONCEPTO: null },
  {
    MOVCUENTA: '1122-01-212-04024',
    MOVCARGO: 374215.95,
    MOVABONO: 0,
    MOVCONCEPTO: 'F.PRESTACIONES ECONOMICAS',
  },
  {
    MOVCUENTA: '2255-20-212-04024',
    MOVCARGO: 0,
    MOVABONO: 374215.95,
    MOVCONCEPTO: 'F.PRESTACIONES ECONOMICAS',
  },
  { MOVCUENTA: null, MOVCARGO: null, MOVABONO: null, MOVCONCEPTO: null },
  {
    MOVCUENTA: '1122-01-012-04024',
    MOVCARGO: 27095.79,
    MOVABONO: 0,
    MOVCONCEPTO: 'C.A.I.R.',
  },
  {
    MOVCUENTA: '2255-20-012-04024',
    MOVCARGO: 0,
    MOVABONO: 27095.79,
    MOVCONCEPTO: 'C.A.I.R.',
  },
  { MOVCUENTA: null, MOVCARGO: null, MOVABONO: null, MOVCONCEPTO: null },
  {
    MOVCUENTA: '1122-01-276-04024',
    MOVCARGO: 23708.59,
    MOVABONO: 0,
    MOVCONCEPTO: 'FONDO DE VIVIENDA',
  },
  {
    MOVCUENTA: '2255-20-276-04024',
    MOVCARGO: 0,
    MOVABONO: 23708.59,
    MOVCONCEPTO: 'FONDO DE VIVIENDA',
  },
  { MOVCUENTA: null, MOVCARGO: null, MOVABONO: null, MOVCONCEPTO: null },
  {
    MOVCUENTA: '1122-02-221-04024',
    MOVCARGO: 40637.08,
    MOVABONO: 0,
    MOVCONCEPTO: 'CAPITAL - PMP',
  },
  {
    MOVCUENTA: '1224-221-01-04024',
    MOVCARGO: 0,
    MOVABONO: 2347.74,
    MOVCONCEPTO: 'GASTO MEDICO - PMP',
  },
];

const polizas = mapearPolizas(rows);

assert.deepEqual(
  polizas.map((poliza) => poliza.clave),
  ['FONDO_AHORRO', 'FONDO_PRESTACIONES', 'FONDO_VIVIENDA', 'SAR', 'PMP'],
);
assert.equal(polizas[0].totalCargo, 169751.22);
assert.equal(polizas[0].totalAbono, 169751.22);
assert.equal(polizas[1].totalCargo, 374215.95);
assert.equal(polizas[2].totalCargo, 23708.59);
assert.equal(polizas[2].totalAbono, 23708.59);
assert.equal(polizas[3].totalCargo, 27095.79);
assert.equal(polizas[4].totalCargo, 40637.08);
assert.equal(polizas[4].totalAbono, 2347.74);
assert.equal(polizas[0].partidas[0].cuentas[0], '1122-01-150-04024');
assert.equal(polizas[0].partidas[0].cargo, 101608.65);
assert.equal(polizas[0].partidas[0].abono, 0);

// Intereses moratorios: se agregan aunque el procedimiento no los devuelva en cero.
const moratoriosAhorro = polizas[0].partidas.filter((partida) => /MORATOR/i.test(partida.nombre));
assert.deepEqual(
  moratoriosAhorro.map((partida) => partida.cuentas[0]),
  ['1122-05-150-04024', '2191-150-01-04024'],
);
assert.deepEqual(
  moratoriosAhorro.map((partida) => [partida.cargo, partida.abono]),
  [
    [0, 0],
    [0, 0],
  ],
);
const moratoriosVivienda = polizas[2].partidas.filter((partida) => /MORATOR/i.test(partida.nombre));
assert.deepEqual(
  moratoriosVivienda.map((partida) => partida.cuentas[0]),
  ['1122-05-276-04024', '2191-276-02-04024'],
);
// No se duplican los totales con las filas en cero.
assert.equal(polizas[0].totalCargo, 169751.22);
assert.equal(polizas[0].totalAbono, 169751.22);
assert.equal(polizas[2].totalCargo, 23708.59);
assert.equal(polizas[2].totalAbono, 23708.59);

// La cuenta de moratorios se deriva de la poliza: otra entidad conserva su sufijo.
{
  const otraEntidad = mapearPolizas([
    { MOVCUENTA: '1122-01-150-0B2X', MOVCARGO: 10, MOVABONO: 0, MOVCONCEPTO: 'FONDO DE AHORRO' },
    { MOVCUENTA: null, MOVCARGO: null, MOVABONO: null, MOVCONCEPTO: null },
    { MOVCUENTA: '1122-01-212-0B2X', MOVCARGO: 5, MOVABONO: 0, MOVCONCEPTO: 'F.PRESTACIONES ECONOMICAS' },
    { MOVCUENTA: null, MOVCARGO: null, MOVABONO: null, MOVCONCEPTO: null },
    { MOVCUENTA: '1122-01-012-0B2X', MOVCARGO: 2, MOVABONO: 0, MOVCONCEPTO: 'C.A.I.R.' },
    { MOVCUENTA: null, MOVCARGO: null, MOVABONO: null, MOVCONCEPTO: null },
    { MOVCUENTA: '1122-01-276-0B2X', MOVCARGO: 3, MOVABONO: 0, MOVCONCEPTO: 'FONDO DE VIVIENDA' },
  ]);
  const ahorro = otraEntidad.find((poliza) => poliza.clave === 'FONDO_AHORRO');
  const moratoriosAhorro = ahorro?.partidas.filter((partida) => /MORATOR/i.test(partida.nombre)) ?? [];
  assert.deepEqual(
    moratoriosAhorro.map((partida) => partida.cuentas[0]),
    ['1122-05-150-0B2X', '2191-150-01-0B2X'],
  );
  const vivienda = otraEntidad.find((poliza) => poliza.clave === 'FONDO_VIVIENDA');
  const moratoriosVivienda = vivienda?.partidas.filter((partida) => /MORATOR/i.test(partida.nombre)) ?? [];
  assert.deepEqual(
    moratoriosVivienda.map((partida) => partida.cuentas[0]),
    ['1122-05-276-0B2X', '2191-276-02-0B2X'],
  );
}

// Sin cuentas de origen no se inventan cuentas de moratorios.
{
  const sinCuentas = mapearPolizas([
    { MOVCUENTA: null, MOVCARGO: 0, MOVABONO: 0, MOVCONCEPTO: 'FONDO DE AHORRO' },
    { MOVCUENTA: null, MOVCARGO: null, MOVABONO: null, MOVCONCEPTO: null },
    { MOVCUENTA: null, MOVCARGO: 0, MOVABONO: 0, MOVCONCEPTO: 'F.PRESTACIONES ECONOMICAS' },
    { MOVCUENTA: null, MOVCARGO: null, MOVABONO: null, MOVCONCEPTO: null },
    { MOVCUENTA: null, MOVCARGO: 0, MOVABONO: 0, MOVCONCEPTO: 'C.A.I.R.' },
    { MOVCUENTA: null, MOVCARGO: null, MOVABONO: null, MOVCONCEPTO: null },
    { MOVCUENTA: null, MOVCARGO: 0, MOVABONO: 0, MOVCONCEPTO: 'FONDO DE VIVIENDA' },
  ]);
  for (const poliza of sinCuentas) {
    assert.equal(
      poliza.partidas.filter((partida) => /MORATOR/i.test(partida.nombre)).length,
      0,
      'no debe inventar cuentas de moratorios',
    );
  }
}

// Si el procedimiento ya trae moratorios con importe, no se agregan filas extra.
const conMoratorios = mapearPolizas([
  { MOVCUENTA: '1122-01-150-04024', MOVCARGO: 100, MOVABONO: 0, MOVCONCEPTO: 'FONDO DE AHORRO' },
  { MOVCUENTA: '1122-05-150-04024', MOVCARGO: 12.5, MOVABONO: 0, MOVCONCEPTO: 'INTERESES MORATORIOS' },
  { MOVCUENTA: null, MOVCARGO: null, MOVABONO: null, MOVCONCEPTO: null },
  { MOVCUENTA: '1122-01-212-04024', MOVCARGO: 50, MOVABONO: 0, MOVCONCEPTO: 'F.PRESTACIONES ECONOMICAS' },
  { MOVCUENTA: null, MOVCARGO: null, MOVABONO: null, MOVCONCEPTO: null },
  { MOVCUENTA: '1122-01-012-04024', MOVCARGO: 25, MOVABONO: 0, MOVCONCEPTO: 'C.A.I.R.' },
  { MOVCUENTA: null, MOVCARGO: null, MOVABONO: null, MOVCONCEPTO: null },
  { MOVCUENTA: '1122-01-276-04024', MOVCARGO: 30, MOVABONO: 0, MOVCONCEPTO: 'FONDO DE VIVIENDA' },
]);
const ahorroConMoratorios = conMoratorios.find((poliza) => poliza.clave === 'FONDO_AHORRO');
assert.equal(
  ahorroConMoratorios?.partidas.filter((partida) => /MORATOR/i.test(partida.nombre)).length,
  1,
);

const sinPmp = mapearPolizas(rows.slice(0, 16));
assert.deepEqual(
  sinPmp.map((poliza) => poliza.clave),
  ['FONDO_AHORRO', 'FONDO_PRESTACIONES', 'FONDO_VIVIENDA', 'SAR'],
);

const parsed = PolizaAportacionRetencionQnaParamsSchema.parse({
  periodo: '1726',
  org0: '4',
  org1: 'b2',
});
assert.deepEqual(parsed, { periodo: '1726', org0: '04', org1: 'B2' });

for (const invalid of [
  { periodo: '2526', org0: '04', org1: '24' },
  { periodo: '1726', org0: '!', org1: '24' },
  { periodo: '1726', org0: '04', org1: '' },
]) {
  assert.equal(PolizaAportacionRetencionQnaParamsSchema.safeParse(invalid).success, false);
}

const fakeRepo = {
  async obtenerPolizas() {
    return polizas;
  },
};
const query = new GetPolizaAportacionRetencionQnaQuery(fakeRepo);
const reporte = await query.execute(
  '1726',
  { org0: '04', org1: '24' },
  'usuario.prueba',
  new Date('2026-09-15T09:01:58.000Z'),
);
assert.equal(reporte.periodo.anio, 2026);
assert.equal(reporte.periodo.quincena, 17);
assert.equal(reporte.periodo.clave, '1726');
assert.equal(reporte.periodo.descripcion, '1a. Quincena de Septiembre de 2026');
assert.equal(reporte.generadoPor, 'usuario.prueba');
assert.equal(reporte.generadoEn, '2026-09-15T09:01:58.000Z');
assert.equal(reporte.polizas.length, 5);

const routesSource = await readFile(
  new URL(
    '../src/modules/reportes/polizaAportacionRetencionQna/polizaAportacionRetencionQna.routes.ts',
    import.meta.url,
  ),
  'utf8',
);
assert.match(routesSource, /requireAuth/);
assert.match(routesSource, /requireRole\(["']admin["']\)/);
assert.match(routesSource, /resolveOrganicaScope\([\s\S]*?,\s*2,?\s*\)/);
assert.doesNotMatch(routesSource, /organica2|organica3/);

if (process.argv.includes('--integration')) {
  const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');

  try {
    await connectDatabase();
    const integrationRepo = new PolizaAportacionRetencionQnaRepository();
    const integracion = await integrationRepo.obtenerPolizas('1726', {
      org0: '04',
      org1: '24',
    });

    assert.deepEqual(
      integracion.map((poliza) => poliza.clave),
      ['FONDO_AHORRO', 'FONDO_PRESTACIONES', 'FONDO_VIVIENDA', 'SAR', 'PMP'],
    );
    assert.equal(integracion[0].totalCargo, 169751.22);
    assert.equal(integracion[0].totalAbono, 169751.22);
    assert.equal(integracion[1].totalCargo, 374215.95);
    assert.equal(integracion[2].totalCargo, 82957.64);
    assert.equal(integracion[2].totalAbono, 82957.64);
    assert.equal(integracion[3].totalCargo, 27095.79);
    assert.equal(integracion[4].totalCargo, 54170.72);
    assert.equal(integracion[4].totalAbono, 54170.72);

    console.log(
      JSON.stringify({
        check: 'POLIZA_APORTACION_RETENCION_QNA_INTEGRATION',
        sections: integracion.map((poliza) => ({
          clave: poliza.clave,
          partidas: poliza.partidas.length,
          totalCargo: poliza.totalCargo,
          totalAbono: poliza.totalAbono,
        })),
      }),
    );
  } finally {
    await closeDatabaseConnection();
  }
}

console.log('POLIZA_APORTACION_RETENCION_QNA_TESTS_OK');
