import { bajaAmbigua, bajaNoEncontrada } from '../../domain/errors.js';
import type { BuscarBajasCriteria } from '../../infrastructure/persistence/AjustesOperativosRepository.js';
import { AjustesOperativosRepository } from '../../infrastructure/persistence/AjustesOperativosRepository.js';

export class BuscarBajasAjusteQuery {
  constructor(private ajustesOperativosRepo: AjustesOperativosRepository) {}

  async execute(criteria: BuscarBajasCriteria): Promise<unknown> {
    const resultados = await this.ajustesOperativosRepo.buscarBajas(criteria);
    if (resultados.length === 0) throw bajaNoEncontrada();
    if (resultados.length > 1 && !criteria.movimientoId) throw bajaAmbigua();
    return { resultados };
  }
}
