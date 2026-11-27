import { FIREBIRD_TIMEOUTS, executeSelectableProcedure } from '../../../../../db/firebird.js';
import { IPolizaAportacionRetencionQnaRepository } from '../../domain/repositories/IPolizaAportacionRetencionQnaRepository.js';
import {
  PolizaPartida,
  PolizaSeccion,
  PolizaSeccionClave,
} from '../../domain/entities/PolizaAportacionRetencionQna.js';
import { PolizaAportacionRetencionQnaError } from '../../domain/errors.js';
import pino from 'pino';

const logger = pino({
  name: 'PolizaAportacionRetencionQnaRepository',
  level: process.env.LOG_LEVEL || 'info',
});

const PROCEDURE_NAME = 'AQ_POL_APORTACION_RETENCION_QNA';

interface RawPolizaRow {
  MOVCUENTA: string | null;
  MOVCARGO: number | string | null;
  MOVABONO: number | string | null;
  MOVCONCEPTO: string | null;
}

const SECCIONES: Record<number, { clave: PolizaSeccionClave; titulo: string }> = {
  0: { clave: 'FONDO_AHORRO', titulo: 'FONDO DE AHORRO' },
  1: {
    clave: 'FONDO_PRESTACIONES',
    titulo: 'FONDO DE PRESTACIONES ECONOMICAS',
  },
  2: { clave: 'SAR', titulo: 'CUENTA DE AHORRO INDIVIDUAL PARA EL RETIRO' },
  3: { clave: 'FONDO_VIVIENDA', titulo: 'FONDO DE VIVIENDA' },
  4: { clave: 'PMP', titulo: 'PRESTAMOS A MEDIANO PLAZO' },
};

const ORDEN_PRESENTACION = [0, 1, 3, 2, 4];

/**
 * Cuentas contables de intereses moratorios. El procedimiento no las
 * devuelve cuando el importe es cero y la poliza debe mostrarlas igualmente
 * (mismo criterio del sistema anterior).
 */
const SEGMENTO_ABONO_MORATORIOS: Record<number, string> = { 0: '01', 3: '02' };

/**
 * Deriva la cuenta de moratorios de las cuentas de la propia poliza:
 *   cargo : 1122-05-<fondo>-<entidad>
 *   abono : 2191-<fondo>-<segmento>-<entidad>
 * Asi no se fija el sufijo de una entidad concreta (antes 04024 de ISSSSPEA).
 */
function cuentasMoratorios(
  index: number,
  partidas: PolizaPartida[],
): { cargo: string; abono: string } | null {
  const segmentoAbono = SEGMENTO_ABONO_MORATORIOS[index];
  if (!segmentoAbono) return null;
  for (const partida of partidas) {
    const partes = String(partida.cuentas?.[0] ?? '').trim().split('-');
    if (partes.length !== 4) continue;
    const fondo = partes[2];
    const entidad = partes[3];
    if (!fondo || !entidad) continue;
    return {
      cargo: `1122-05-${fondo}-${entidad}`,
      abono: `2191-${fondo}-${segmentoAbono}-${entidad}`,
    };
  }
  return null;
}

function agregarMoratorios(index: number, partidas: PolizaPartida[]): void {
  if (partidas.some((partida) => /MORATOR/i.test(partida.nombre))) return;
  const cuentas = cuentasMoratorios(index, partidas);
  if (!cuentas) return;
  partidas.push(
    { orden: partidas.length + 1, cuentas: [cuentas.cargo], nombre: 'INTERESES MORATORIOS', cargo: 0, abono: 0 },
    { orden: partidas.length + 2, cuentas: [cuentas.abono], nombre: 'MORATORIOS', cargo: 0, abono: 0 },
  );
}

function toNumber(value: number | string | null): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toMonto(value: number | string | null): number {
  // La poliza muestra cero en las columnas sin importe (no se dejan vacias).
  return redondear(toNumber(value));
}

function redondear(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function esSeparador(row: RawPolizaRow): boolean {
  return !row.MOVCUENTA && toNumber(row.MOVCARGO) === 0 && toNumber(row.MOVABONO) === 0;
}

export function mapearPolizas(rows: RawPolizaRow[]): PolizaSeccion[] {
  const grupos = new Map<number, PolizaPartida[]>();
  for (const index of Object.keys(SECCIONES).map(Number)) {
    grupos.set(index, []);
  }

  let grupoActual = 0;

  for (const row of rows) {
    if (esSeparador(row)) {
      grupoActual = Math.min(grupoActual + 1, 4);
      continue;
    }

    const cuenta = String(row.MOVCUENTA ?? '').trim();
    if (!cuenta) continue;

    const partidas = grupos.get(grupoActual) ?? [];
    partidas.push({
      orden: partidas.length + 1,
      cuentas: [cuenta],
      nombre: String(row.MOVCONCEPTO ?? '').trim(),
      cargo: toMonto(row.MOVCARGO),
      abono: toMonto(row.MOVABONO),
    });
    grupos.set(grupoActual, partidas);
  }

  const secciones: PolizaSeccion[] = [];

  for (const index of ORDEN_PRESENTACION) {
    const definicion = SECCIONES[index];
    const partidas = grupos.get(index) ?? [];
    agregarMoratorios(index, partidas);

    if (index === 4 && partidas.length === 0) continue;

    const totalCargo = redondear(partidas.reduce((sum, partida) => sum + partida.cargo, 0));
    const totalAbono = redondear(partidas.reduce((sum, partida) => sum + partida.abono, 0));

    secciones.push({
      clave: definicion.clave,
      titulo: definicion.titulo,
      numeroPoliza: null,
      partidas,
      totalCargo,
      totalAbono,
    });
  }

  return secciones;
}

export class PolizaAportacionRetencionQnaRepository implements IPolizaAportacionRetencionQnaRepository {
  async obtenerPolizas(
    periodo: string,
    scope: { org0: string; org1: string },
  ): Promise<PolizaSeccion[]> {
    const startTime = Date.now();

    try {
      const rows = await executeSelectableProcedure(
        PROCEDURE_NAME,
        [scope.org0, scope.org1, periodo],
        {
          alias: 'p',
          columns: ['p.MOVCUENTA', 'p.MOVCARGO', 'p.MOVABONO', 'p.MOVCONCEPTO'],
          timeoutMs: FIREBIRD_TIMEOUTS.HEAVY_SP,
          scope: { org0: scope.org0, org1: scope.org1 },
        },
      );

      const polizas = mapearPolizas(rows as RawPolizaRow[]);

      logger.info(
        {
          operation: 'GET_POLIZA_APORTACION_RETENCION_QNA',
          periodo,
          org0: scope.org0,
          org1: scope.org1,
          rowCount: rows.length,
          sectionCount: polizas.length,
          durationMs: Date.now() - startTime,
        },
        'POLIZA_QUERY_SUCCESS',
      );

      return polizas;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error desconocido';
      const normalized = message.toLowerCase();

      logger.error(
        {
          operation: 'GET_POLIZA_APORTACION_RETENCION_QNA',
          periodo,
          org0: scope.org0,
          org1: scope.org1,
          durationMs: Date.now() - startTime,
          error: message,
        },
        'POLIZA_QUERY_ERROR',
      );

      if (normalized.includes('tiempo de espera')) {
        throw new PolizaAportacionRetencionQnaError(
          'El reporte de póliza excedió el tiempo de espera.',
          'POLIZA_REPORT_TIMEOUT',
          504,
        );
      }

      if (normalized.includes('no permission')) {
        throw new PolizaAportacionRetencionQnaError(
          'La cuenta configurada no tiene permiso para consultar la póliza.',
          'POLIZA_REPORT_FORBIDDEN',
          403,
        );
      }

      if (
        normalized.includes('unknown procedure') ||
        normalized.includes('procedure unknown') ||
        normalized.includes('not found')
      ) {
        throw new PolizaAportacionRetencionQnaError(
          'El procedimiento de póliza no está disponible en el ambiente.',
          'POLIZA_NO_DISPONIBLE',
          404,
        );
      }

      throw new PolizaAportacionRetencionQnaError(
        'No fue posible generar la póliza.',
        'POLIZA_REPORT_ERROR',
        500,
      );
    }
  }
}
