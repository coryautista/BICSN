import assert from 'node:assert/strict';
import {
  rangoQuincena,
  resolverFechaMostrada,
} from '../src/modules/reportes/afiliacionReportes/application/queries/GetHistorialMovimientosQuincenaConFechaAplicacionQuery.js';

// 1) Rangos de quincena (impar = 1-15, par = 16-fin de mes, con febrero bisiesto).
assert.deepEqual(rangoQuincena('2126'), { desde: '2026-11-01', hasta: '2026-11-15' });
assert.deepEqual(rangoQuincena('2226'), { desde: '2026-11-16', hasta: '2026-11-30' });
assert.deepEqual(rangoQuincena('0424'), { desde: '2024-02-16', hasta: '2024-02-29' });
assert.deepEqual(rangoQuincena('0325'), { desde: '2025-02-01', hasta: '2025-02-15' });
assert.equal(rangoQuincena('9999'), null);
assert.equal(rangoQuincena('abc'), null);

// 2) Fecha del movimiento dentro de la quincena: se conserva.
assert.equal(resolverFechaMostrada('2026-11-10T00:00:00.000Z', '2126', '2026-11-10T18:56:43Z'), '2026-11-10');

// 3) BA/CS con fecha legada fuera de la quincena: se usa la fecha de aplicacion.
assert.equal(resolverFechaMostrada('2025-03-12T00:00:00.000Z', '2126', '2026-11-10T18:56:43Z'), '2026-11-10');
assert.equal(resolverFechaMostrada('2025-04-09T00:00:00.000Z', '2126', '2026-11-10T18:56:43Z'), '2026-11-10');

// 4) Limites inclusivos y fallback cuando no hay fecha de aplicacion.
assert.equal(resolverFechaMostrada('2026-11-15T00:00:00.000Z', '2126', '2026-11-10T18:56:43Z'), '2026-11-15');
assert.equal(resolverFechaMostrada('2026-11-16T00:00:00.000Z', '2126', '2026-11-10T18:56:43Z'), '2026-11-10');
assert.equal(resolverFechaMostrada('2025-03-12T00:00:00.000Z', '2126', null), '2025-03-12');
assert.equal(resolverFechaMostrada(null, '2126', '2026-11-10T18:56:43Z'), '2026-11-10');
assert.equal(resolverFechaMostrada(null, '2126', null), null);

console.log('HISTORIAL_FECHA_APLICACION_OK');