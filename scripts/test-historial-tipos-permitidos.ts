import assert from 'node:assert/strict';
import {
  TIPOS_MOVIMIENTO_HISTORIAL,
  esTipoHistorialPermitido,
} from '../src/modules/afiliado/application/queries/GetHistorialMovimientosQuincenaFirebirdQuery.js';

// Solo AL, BA y CS se muestran en el historial.
assert.deepEqual([...TIPOS_MOVIMIENTO_HISTORIAL], ['AL', 'BA', 'CS']);

for (const permitido of ['AL', 'BA', 'CS', ' al ', 'ba', 'Cs']) {
  assert.equal(esTipoHistorialPermitido(permitido), true, `debe permitir ${permitido}`);
}
for (const excluido of ['AS', 'TC', 'RE', '', null, undefined, 'ALTA', 'BAJA']) {
  assert.equal(esTipoHistorialPermitido(excluido), false, `debe excluir ${String(excluido)}`);
}

console.log('HISTORIAL_TIPOS_AL_BA_CS_OK');