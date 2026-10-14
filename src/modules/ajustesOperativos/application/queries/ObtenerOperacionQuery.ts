import { AjustesOperativosRepository } from '../../infrastructure/persistence/AjustesOperativosRepository.js';

export class ObtenerOperacionQuery {
  constructor(private ajustesOperativosRepo: AjustesOperativosRepository) {}

  async execute(uuid: string): Promise<unknown> {
    return this.ajustesOperativosRepo.obtenerOperacion(uuid);
  }
}
