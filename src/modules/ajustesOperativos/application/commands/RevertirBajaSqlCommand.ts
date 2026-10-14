import type { RevertirBajaParams } from '../../infrastructure/persistence/AjustesOperativosRepository.js';
import { AjustesOperativosRepository } from '../../infrastructure/persistence/AjustesOperativosRepository.js';

export class RevertirBajaSqlCommand {
  constructor(private ajustesOperativosRepo: AjustesOperativosRepository) {}

  async execute(params: RevertirBajaParams): Promise<Record<string, unknown>> {
    return this.ajustesOperativosRepo.revertirBajaSql(params);
  }
}
