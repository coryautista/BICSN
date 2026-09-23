import type { QnaDomain, QnaSource } from '../entities/LiquidacionQna.js';

const AUTOMATIC_NOT_APPLICABLE_DOMAINS = new Set<QnaDomain>([
  'GUARDERIAS', 'TRANSITORIO', 'AGUINALDO', 'PCP', 'PMP', 'HIP',
]);

export function approveEmptyAuxiliarySource(source: QnaSource, detailCount: number): QnaSource {
  if (!isEmptyAuxiliarySource(source, detailCount)) return { ...source };
  const evidencia = automaticNotApplicableEvidence(source);
  if (!evidencia) return { ...source };
  return {
    ...source,
    estado: 'NOT_APPLICABLE',
    notApplicableAprobado: true,
    aprobadoPor: 'AUTOMATICO',
    evidencia,
  };
}

export function isValidAutomaticNotApplicableSource(source: QnaSource): boolean {
  const evidencia = automaticNotApplicableEvidence(source);
  return evidencia.length > 0
    && source.estado === 'NOT_APPLICABLE'
    && source.notApplicableAprobado
    && source.aprobadoPor === 'AUTOMATICO'
    && source.tipoFuente === 'FIREBIRD'
    && source.requerida
    && AUTOMATIC_NOT_APPLICABLE_DOMAINS.has(source.dominio)
    && source.registros === 0
    && source.hashFuente === null
    && source.errorCode === null
    && source.evidencia === evidencia;
}

function isEmptyAuxiliarySource(source: QnaSource, detailCount: number): boolean {
  return source.estado === 'EMPTY'
    && source.tipoFuente === 'FIREBIRD'
    && source.requerida
    && AUTOMATIC_NOT_APPLICABLE_DOMAINS.has(source.dominio)
    && source.registros === 0
    && detailCount === 0
    && source.hashFuente === null
    && source.errorCode === null;
}

function automaticNotApplicableEvidence(source: QnaSource): string {
  const match = /^FIREBIRD:([^:]+):[^:]+:(.+)$/.exec(source.identificadorFuente);
  if (!match) return '';
  return `Consulta ${match[1]} sin filas para ${match[2]}`;
}
