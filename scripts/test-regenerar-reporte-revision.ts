import assert from 'node:assert/strict';
import {
  RegenerarReporteRevisionService,
  CONCEPTOS_MOVIMIENTOS,
} from '../src/modules/reportes/revision/application/RegenerarReporteRevisionService.js';
import { crearImportesRevision } from '../src/modules/reportes/revision/domain/Revision.types.js';

const params = {
  org0: '04', org1: 'A2', org2: '01', org3: '01', periodo: '2026', usuarioId: 'test',
};

function repoStub(existentes: number[], opts: { fallar?: boolean } = {}) {
  const llamadas: string[] = [];
  const guardados: any[] = [];
  const repo: any = {
    obtenerConceptosVigentes: async () => [
      ...existentes.map((numero) => ({ numeroConcepto: numero, liquidacionSnapshotId: numero === 12 ? '10008' : null })),
    ],
    calcularSaldoAnterior: async () => {
      llamadas.push('saldo');
      if (opts.fallar) throw new Error('FIREBIRD_CAIDO');
      return { importes: crearImportesRevision(), registros: 0, provisional: true };
    },
    calcularAltasBajas: async (_tarea: unknown, movimiento: string) => {
      llamadas.push(`altasBajas:${movimiento}`);
      return { importes: crearImportesRevision(), registros: 0 };
    },
    guardarRevisiones: async (items: any[]) => {
      guardados.push(...items);
      return items.map((item, index) => ({ operacion: 'INSERT', idRevision: 900 + index }));
    },
  };
  return { repo, llamadas, guardados };
}

// 1) Solo completa los faltantes (caso real de IAPEMI: faltan 1, 3, 4 y 5).
{
  const { repo, llamadas, guardados } = repoStub([2, 6, 7, 8, 9, 10, 11, 12, 13]);
  const servicio = new RegenerarReporteRevisionService(repo);
  const resultado = await servicio.ejecutar(params);
  assert.deepEqual(resultado.generados.map((g: any) => g.numeroConcepto), [...CONCEPTOS_MOVIMIENTOS]);
  assert.deepEqual(llamadas, ['saldo', 'altasBajas:AL', 'altasBajas:BA', 'altasBajas:LB']);
  assert.equal(guardados.length, 4);
  assert.equal(guardados[0].tarea.liquidacionSnapshotId, '10008', 'debe reutilizar el snapshot existente');
}

// 2) No reemplaza conceptos existentes.
{
  const { repo, llamadas, guardados } = repoStub([1, 3, 4, 5, 12]);
  const servicio = new RegenerarReporteRevisionService(repo);
  const resultado = await servicio.ejecutar(params);
  assert.deepEqual(resultado.generados, []);
  assert.deepEqual(resultado.yaExistian.sort((a: number, b: number) => a - b), [...CONCEPTOS_MOVIMIENTOS]);
  assert.deepEqual(llamadas, []);
  assert.equal(guardados.length, 0);
}

// 3) Completa solo lo ausente.
{
  const { repo, guardados } = repoStub([1, 12]);
  const servicio = new RegenerarReporteRevisionService(repo);
  const resultado = await servicio.ejecutar(params);
  assert.deepEqual(resultado.generados.map((g: any) => g.numeroConcepto), [3, 4, 5]);
  assert.equal(guardados.length, 3);
}

// 4) Propaga el error de calculo sin guardar.
{
  const { repo, guardados } = repoStub([12], { fallar: true });
  const servicio = new RegenerarReporteRevisionService(repo);
  await assert.rejects(servicio.ejecutar(params), /FIREBIRD_CAIDO/);
  assert.equal(guardados.length, 0);
}

console.log('REGENERAR_REPORTE_REVISION_OK');