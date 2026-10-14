export const AJUSTES_ESTADOS = [
  'CREADA',
  'SQL_REVERTIDO_FIREBIRD_PENDIENTE',
  'EJECUTANDO_FIREBIRD',
  'FIREBIRD_CONFIRMADO',
  'REVISA_RECONCILIADA',
  'COMPLETADA',
  'FALLIDA',
  'CANCELADA'
] as const;

export type AjustesEstado = (typeof AJUSTES_ESTADOS)[number];

export const ESTADOS_LIBERAN_QNA: readonly AjustesEstado[] = [
  'FIREBIRD_CONFIRMADO',
  'REVISA_RECONCILIADA',
  'COMPLETADA',
  'CANCELADA',
  'FALLIDA'
];

export interface BajaCandidato {
  afiliadoId: number;
  folio: number | null;
  nombreCompletoEnmascarado: string;
  interno: number;
  noEmpleado: string | null;
  rfcEnmascarado: string | null;
  curpEnmascarado: string | null;
  quincenaAplicacion: number;
  anioAplicacion: number;
  periodo: string;
  numValidacion: number;
  afiliadosComplete: number;
  afiliadoOrgId: number;
  organica0: string;
  organica1: string;
  organica2: string;
  organica3: string;
  movimientoId: number;
  tipoMovimientoId: number;
  movimientoEstatus: string;
  fechaMovimiento: string | null;
  motivoBajaId: number | null;
  observaciones: string | null;
  operacionUuid: string | null;
  operacionEstado: string | null;
}
