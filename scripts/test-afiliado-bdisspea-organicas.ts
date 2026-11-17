import assert from 'node:assert/strict';
import { normalizarOrganicaEntrada } from '../src/modules/afiliado/infrastructure/services/AfiliadoBdiSspeaFirebirdService.js';
import { BadRequestError } from '../src/utils/errors.js';

function es400(error: unknown): boolean {
  return error instanceof BadRequestError && error.statusCode === 400;
}

// 1) Organicas validas: numericas, alfanumericas y con espacios.
assert.equal(normalizarOrganicaEntrada('04', 'org0'), '04');
assert.equal(normalizarOrganicaEntrada('4', 'org0'), '04');
assert.equal(normalizarOrganicaEntrada('A2', 'org1'), 'A2');
assert.equal(normalizarOrganicaEntrada(' a2 ', 'org1'), 'A2');
assert.equal(normalizarOrganicaEntrada('b0', 'org1'), 'B0');

// 2) Organicas invalidas -> BadRequestError (400), nunca 500.
for (const invalida of ['ZZZ', 'A2B', '', '  ']) {
  assert.throws(() => normalizarOrganicaEntrada(invalida as string, 'org1'), es400);
}

// 3) Contrato del patron usado por la ruta aplicar-bdisssspea-qna.
const patronRuta = /^[A-Za-z0-9]{1,2}$/;
assert.ok(patronRuta.test('A2'));
assert.ok(patronRuta.test('B0'));
assert.ok(patronRuta.test('04'));
assert.ok(!patronRuta.test('ZZZ'));
assert.ok(!patronRuta.test('A-'));

console.log('AFILIADO_BDISSPEA_ORGANICAS_OK');