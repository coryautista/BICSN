import assert from 'node:assert/strict';
import { AportacionesMonetaryKernel } from '../src/modules/aportacionesFondos/domain/services/AportacionesMonetaryKernel.js';
import type { FormulaCalculoParametros } from '../src/modules/aportacionesFondos/domain/entities/FormulaCalculo.js';

/**
 * Paridad de redondeo de Vivienda con la fórmula legacy de Firebird
 * (FONDOS_ACT_CALC): FH se redondea por separado, la vivienda se redondea
 * como total combinado y FV = vivienda redondeada − FH redondeado.
 *
 * Casos y totales verificados en Producción (Q20/2026, órgano 04-24-01-01).
 */
const parametros: FormulaCalculoParametros = {
  DIAS_MES: '30',
  DIAS_DEFAULT_SIN_TXT: '15',
  DIAS_MIN: '1',
  DIAS_MAX: '15',
  CAIR_SUELDO: '0.0200',
  FRA_SUELDO: '0.1425',
  FRA_OTRAS: '0.1425',
  FRA_QUINQUENIOS: '0.1425',
  FRE_SUELDO: '0.0450',
  FRE_OTRAS: '0.0450',
  FRE_QUINQUENIOS: '0.0450',
  FH_SUELDO: '0.0035',
  FV_SUELDO: '0.0140',
  FAA_SUELDO: '0.0250',
  FAE_SUELDO: '0.0500'
};

const kernel = new AportacionesMonetaryKernel();

function calcularVivienda(baseCotizacionSueldo: string) {
  const resultado = kernel.calcularProporcionales({
    diasLaborados: '15',
    sueldoMensual: baseCotizacionSueldo,
    baseCotizacionSueldo,
    otrasPrestacionesMensuales: '0',
    baseCotizacionQuinquenios: '0',
    parametros
  });
  return {
    fh: Number(resultado.fhD6),
    fv: Number(resultado.fvD6)
  };
}

const casos = [
  { base: '6410.38', fh: 22.44, fv: 89.74 },
  { base: '23154.72', fh: 81.04, fv: 324.17 },
  { base: '3512.50', fh: 12.29, fv: 49.18 },
  { base: '6400.35', fh: 22.4, fv: 89.61 }
];

for (const caso of casos) {
  const { fh, fv } = calcularVivienda(caso.base);
  assert.equal(fh, caso.fh, `FH inesperado para base ${caso.base}`);
  assert.equal(fv, caso.fv, `FV inesperado para base ${caso.base}`);
}

// Regresión explícita: el empleado 13678 (SBC 6410.38) antes daba 89.75.
assert.equal(calcularVivienda('6410.38').fv, 89.74, 'FV debe ser 89.74, no 89.75');

// Invariante: FH + FV por empleado == redondeo de la vivienda combinada (1.75%).
const muestras = ['6410.38', '23154.72', '3512.50', '6400.35', '100.43', '100.39', '4794.35', '5033.78'];
for (const base of muestras) {
  const { fh, fv } = calcularVivienda(base);
  const combinada = Math.round(Number(base) * 0.0175 * 100) / 100;
  assert.ok(
    Math.abs(fh + fv - combinada) < 0.005,
    `FH+FV (${fh + fv}) debe igualar la vivienda combinada (${combinada}) para ${base}`
  );
}

console.log('APORTACIONES_VIVIENDA_REDONDEO_LEGACY_OK');
console.log(`Casos validados: ${casos.length}; invariante FH+FV sobre ${muestras.length} bases.`);
