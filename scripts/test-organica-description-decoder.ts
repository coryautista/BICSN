import assert from 'node:assert/strict';
import { decodeOrganicaDescription } from '../src/utils/organicaDescription.js';

const verifiedDos850Rows = [
  ['02', '01', '06', '10', 'DELEGACION RURAL PE¥UELAS (NO)', 'DELEGACION RURAL PEÑUELAS (NO)'],
  ['02', '01', '06', '60', 'DELEGACION RURAL CA¥ADA H (NO)', 'DELEGACION RURAL CAÑADA H (NO)'],
  ['02', '02', '01', '15', 'DEPTO. EVAL AL DESEMPE¥O (NO)', 'DEPTO. EVAL AL DESEMPEÑO (NO)'],
  ['02', '02', '01', '27', 'DEPTO  IMPLEMENT Y SE¥ALIZACIO', 'DEPTO  IMPLEMENT Y SEÑALIZACIO'],
  ['02', '10', '09', '50', 'DELEG RURAL CA¥ADA HONDA', 'DELEG RURAL CAÑADA HONDA'],
] as const;

for (const [org0, org1, org2, org3, source, expected] of verifiedDos850Rows) {
  assert.equal(decodeOrganicaDescription('ORGANICA_3', {
    CLAVE_ORGANICA_0: org0,
    CLAVE_ORGANICA_1: org1,
    CLAVE_ORGANICA_2: org2,
    CLAVE_ORGANICA_3: org3,
    DESCRIPCION: source,
  }), expected);
}

assert.equal(decodeOrganicaDescription('ORGANICA_3', {
  CLAVE_ORGANICA_0: '02',
  CLAVE_ORGANICA_1: '01',
  CLAVE_ORGANICA_2: '06',
  CLAVE_ORGANICA_3: '11',
  DESCRIPCION: 'OTRO ¥ TEXTO',
}), 'OTRO ¥ TEXTO');

assert.equal(decodeOrganicaDescription('ORGANICA_1', {
  CLAVE_ORGANICA_0: '04',
  CLAVE_ORGANICA_1: '16',
  DESCRIPCION: 'FONDO ASUNCIÓN',
}), 'FONDO ASUNCIÓN');

console.log('ORGANICA_DESCRIPTION_DECODER_OK');
