import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  CreateAndPromoteQnaCandidateCommand,
  normalizeOrganica,
} from '../src/modules/liquidacionQna/application/commands/CreateAndPromoteQnaCandidateCommand.js';
import { LiquidacionQnaError } from '../src/modules/liquidacionQna/domain/errors.js';

/** Valida el patron usado por rutas/esquemas para organicas alfanumericas. */
const patronRutas = /^[A-Za-z0-9]{1,2}$/;

function esErrorOrganica(error: unknown): boolean {
  return error instanceof LiquidacionQnaError
    && error.code === 'QNA_ORGANICA_INVALIDA'
    && error.statusCode === 400;
}

async function main(): Promise<void> {
  // 1) Normalizacion: orgánicas numéricas y alfanuméricas.
  assert.equal(normalizeOrganica('04'), '04');
  assert.equal(normalizeOrganica('4'), '04');
  assert.equal(normalizeOrganica('A2'), 'A2');
  assert.equal(normalizeOrganica(' a2 '), 'A2');
  assert.equal(normalizeOrganica('B0'), 'B0');

  // 2) Organicas invalidas -> error controlado 400 (no 500).
  for (const invalida of ['ZZZ', 'A2B', '', '  ']) {
    assert.throws(() => normalizeOrganica(invalida as string), esErrorOrganica);
  }

  // 3) Patron de rutas acepta A2/B0 y rechaza basura.
  assert.ok(patronRutas.test('A2'));
  assert.ok(patronRutas.test('04'));
  assert.ok(!patronRutas.test('ZZZ'));
  assert.ok(!patronRutas.test('A$'));

  // 4) Comando: el scope alfanumerico llega al repositorio sin QNA_ORGANICA_INVALIDA.
  let scopeRecibido: Record<string, unknown> | null = null;
  const sentinela = new Error('SCOPE_CAPTURADO');
  const repo = {
    resolveOfficialByScope: async (scope: Record<string, unknown>) => {
      scopeRecibido = scope;
      return null;
    },
    createOfficialV5FromCapture: async () => { throw sentinela; },
    getById: async () => null,
    resolveOfficialById: async () => null,
    resolveProcessStateByScope: async () => 'FIREBIRD_REVERTIDO',
  };
  const command = new CreateAndPromoteQnaCandidateCommand(
    { execute: async () => { throw new Error('no usado'); } } as never,
    { execute: async () => undefined } as never,
    { execute: async () => ({}) } as never,
    repo as never,
  );

  await assert.rejects(
    command.execute({
      entidadId: 1, anio: 2026, quincena: 20,
      organica0: '04', organica1: 'A2', organica2: '01', organica3: '01',
      usuarioId: 'TEST',
    }),
    (error: unknown) => error === sentinela,
  );
  assert.ok(scopeRecibido, 'el comando debe resolver el scope');
  const scope = scopeRecibido as unknown as Record<string, string>;
  assert.equal(scope.organica1, 'A2');
  assert.equal(scope.organica0, '04');

  // 5) Zod: el esquema base de organicas acepta A2 igual que las rutas.
  const esquema = z.string().regex(patronRutas);
  assert.equal(esquema.parse('A2'), 'A2');

  console.log('QNA_ORGANICAS_ALFANUMERICAS_OK');
}

main().catch((error) => {
  console.error('QNA_ORGANICAS_ALFANUMERICAS_FAIL');
  console.error(error);
  process.exit(1);
});