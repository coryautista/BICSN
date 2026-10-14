import type { AjustesScope } from '../../infrastructure/persistence/AjustesOperativosRepository.js';
import {
  AjustesOperativosRepository
} from '../../infrastructure/persistence/AjustesOperativosRepository.js';

export interface PreviewReversionBajaInput {
  scope: AjustesScope;
  movimientoId: number;
}

export class PreviewReversionBajaQuery {
  constructor(private ajustesOperativosRepo: AjustesOperativosRepository) {}

  async execute(input: PreviewReversionBajaInput): Promise<Record<string, unknown>> {
    const { getPool, sql } = await import('../../../../db/mssql.js');
    const pool = await getPool();
    const transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
    try {
      const estado = await this.ajustesOperativosRepo.cargarEstadoPreview(transaction, input.scope, input.movimientoId);
      AjustesOperativosRepository.validarEstadoParaReversion(estado);
      const evidenciaHash = AjustesOperativosRepository.calcularEvidenciaHash(estado);
      await transaction.rollback();
      return {
        estadoActual: estado,
        accionesPropuestas: AjustesOperativosRepository.accionesPropuestas(),
        evidenciaHash,
        advertencias: [
          'La ejecucion SQL deja la baja activa en Firebird hasta integrar el SP autorizado (Fase 3).',
          'El ambito QNA quedara bloqueado para promocion y aplicacion hasta confirmar Firebird.',
          'La ejecucion requiere AJUSTES_OPERATIVOS_EXECUTE_ENABLED=true y permanece deshabilitada por defecto.'
        ]
      };
    } catch (error) {
      await transaction.rollback().catch(() => undefined);
      throw error;
    }
  }
}
