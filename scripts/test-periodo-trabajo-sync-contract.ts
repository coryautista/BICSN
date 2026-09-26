import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(
  new URL('../src/modules/reportes/aplicacionesQNA/aplicacionesQNA.routes.ts', import.meta.url),
  'utf8'
);

const start = source.indexOf('WITH UltimaQnaAnterior AS');
const end = source.indexOf('`);', start);
assert.ok(start >= 0 && end > start, 'No se encontro la consulta de la ultima QNA anterior');

const query = source.slice(start, end);
const latestSelectionEnd = query.indexOf(')\n              SELECT AfectacionId');
assert.ok(latestSelectionEnd > 0, 'La consulta debe evaluar la ultima QNA despues de seleccionarla');

const latestSelection = query.slice(0, latestSelectionEnd);
assert.match(latestSelection, /SELECT TOP 1/);
assert.match(latestSelection, /ORDER BY Anio DESC, Quincena DESC, CreatedAt DESC/);
assert.doesNotMatch(latestSelection, /Accion <> 'TERMINADO'/);

const pendingValidation = query.slice(latestSelectionEnd);
assert.match(pendingValidation, /FROM UltimaQnaAnterior b/);
assert.match(pendingValidation, /b\.Accion <> 'TERMINADO'/);
assert.match(pendingValidation, /pagos\.LineaCapturaPeriodo/);
assert.match(pendingValidation, /b\.Quincena/);
assert.match(pendingValidation, /b\.Anio/);

process.stdout.write('PERIODO_TRABAJO_SYNC_CONTRACT_OK\n');
