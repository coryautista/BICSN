import type { RevisionRepository } from '../infrastructure/persistence/RevisionRepository.js';
import type { RevisionTarea } from '../domain/Revision.types.js';
import pino from 'pino';

const logger = pino({ name: 'regenerarReporteRevision', level: process.env.LOG_LEVEL || 'info' });

export const CONCEPTOS_MOVIMIENTOS = [1, 3, 4, 5] as const;

export interface RegenerarReporteRevisionParams {
  org0: string;
  org1: string;
  org2: string;
  org3: string;
  periodo: string;
  usuarioId: string;
}

/**
 * Completa los conceptos 1, 3, 4 y 5 faltantes del reporte de revision.
 * Nunca reemplaza conceptos existentes ni aplica movimientos en Firebird.
 */
export class RegenerarReporteRevisionService {
  constructor(private readonly revisionRepo: RevisionRepository) {}

  async ejecutar(params: RegenerarReporteRevisionParams) {
    const vigentes = await this.revisionRepo.obtenerConceptosVigentes(params);
    const existentes = new Set(vigentes.map((fila) => fila.numeroConcepto));
    const faltantes = CONCEPTOS_MOVIMIENTOS.filter((numero) => !existentes.has(numero));

    if (faltantes.length === 0) {
      return { generados: [], yaExistian: [...CONCEPTOS_MOVIMIENTOS], periodo: params.periodo };
    }

    const snapshot = vigentes.find((fila) => fila.liquidacionSnapshotId)?.liquidacionSnapshotId ?? null;
    const tarea: RevisionTarea = {
      idRevisionTarea: 0,
      org0: params.org0,
      org1: params.org1,
      org2: params.org2,
      org3: params.org3,
      periodo: params.periodo,
      usuarioId: params.usuarioId,
      intentos: 0,
      claimToken: '',
      liquidacionSnapshotId: snapshot,
    };

    const calculados: Array<{ numeroConcepto: 1 | 3 | 4 | 5; importes: any }> = [];
    try {
      for (const numero of faltantes) {
        if (numero === 1) {
          const saldo = await this.revisionRepo.calcularSaldoAnterior(tarea);
          calculados.push({ numeroConcepto: 1, importes: saldo.importes });
          continue;
        }
        const movimiento = numero === 3 ? 'AL' : numero === 4 ? 'BA' : 'LB';
        const calculo = await this.revisionRepo.calcularAltasBajas(tarea, movimiento);
        calculados.push({ numeroConcepto: numero, importes: calculo.importes });
      }
    } catch (error) {
      logger.error({ ...params, error: error instanceof Error ? error.message : String(error) }, 'Fallo al calcular conceptos faltantes');
      throw error;
    }

    const guardados = await this.revisionRepo.guardarRevisiones(
      calculados.map((calculo) => ({ tarea, numeroConcepto: calculo.numeroConcepto, importes: calculo.importes })),
    );

    const generados = calculados.map((calculo, index) => ({
      numeroConcepto: calculo.numeroConcepto,
      ...guardados[index],
    }));
    logger.info({ ...params, generados }, 'Reporte de revision completado con conceptos faltantes');
    return { generados, yaExistian: [...existentes], periodo: params.periodo };
  }
}