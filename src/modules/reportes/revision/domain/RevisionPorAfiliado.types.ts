import type { ConceptoReporteRevision, EstatusProcesoRevision } from './Revision.types.js';

export const FONDOS_AFILIADO = [
  'cair', 'fra', 'fre', 'prestaciones', 'fh', 'fv', 'vivienda', 'faa', 'fae', 'fat', 'fai'
] as const;

export type FondoAfiliado = (typeof FONDOS_AFILIADO)[number];
export type ImportesAfiliado = Record<FondoAfiliado, number>;

export type ProcedenciaDetalle =
  | 'SNAPSHOT_OFICIAL'
  | 'RECONSTRUCCION_ACTUAL'
  | 'NO_ATRIBUIBLE';

export type EstadoDetalleConcepto = 'DISPONIBLE' | 'NO_DISPONIBLE' | 'NO_ATRIBUIBLE';

export interface ResumenConceptoAfiliado {
  numeroConcepto: number;
  concepto: string;
  procedencia: ProcedenciaDetalle;
  estado: EstadoDetalleConcepto;
  motivoNoDisponible: string | null;
  afiliadosConImporte: number;
  /** Suma del detalle reconstruido, por fondo; null cuando no es atribuible. */
  sumaDetalle: ImportesAfiliado | null;
  /** true cuando la suma reconstruida coincide con el importe guardado en REVISA. */
  coincideConRevisa: boolean | null;
}

export interface AfiliadoRevision {
  interno: number;
  nombre: string | null;
  rfc: string | null;
  /** Estatus del saldo actual: A (activo), L (licencia), B (baja) o null. */
  estado: string | null;
  /** Importes por número de concepto; sólo incluye conceptos atribuibles. */
  conceptos: Record<number, ImportesAfiliado>;
}

export interface RevisionPorAfiliado {
  organica: {
    org0: string;
    org1: string;
    org2: string;
    org3: string;
    clave: string;
  };
  periodo: string;
  quincena: number;
  anio: number;
  estatusProceso: EstatusProcesoRevision;
  /** Filas guardadas de REVISA: la fuente autoritativa de los totales. */
  conceptosRevisa: ConceptoReporteRevision[];
  /** Detalle por afiliado y procedencia de cada concepto. */
  conceptos: ResumenConceptoAfiliado[];
  afiliados: AfiliadoRevision[];
  advertencias: string[];
}

export function crearImportesAfiliado(): ImportesAfiliado {
  return {
    cair: 0,
    fra: 0,
    fre: 0,
    prestaciones: 0,
    fh: 0,
    fv: 0,
    vivienda: 0,
    faa: 0,
    fae: 0,
    fat: 0,
    fai: 0
  };
}
