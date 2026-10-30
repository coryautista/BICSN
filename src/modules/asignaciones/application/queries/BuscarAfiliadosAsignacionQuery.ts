import { AsignacionesFirebirdService } from '../../infrastructure/firebird/AsignacionesFirebirdService.js';
import { AfiliadoBusqueda } from '../../domain/entities/Asignacion.js';
import { AsignacionValidationError, AsignacionQueryError } from '../../domain/errors.js';
import pino from 'pino';

const logger = pino({
  name: 'buscarAfiliadosAsignacionQuery',
  level: process.env.LOG_LEVEL || 'info'
});

export class BuscarAfiliadosAsignacionQuery {
  constructor(private asignacionesFirebirdService: AsignacionesFirebirdService) {}

  async execute(q: string, org0: string, org1: string, limite = 50): Promise<AfiliadoBusqueda[]> {
    if (!org0 || org0.trim().length === 0) {
      throw new AsignacionValidationError('org0', 'La clave orgánica 0 es requerida');
    }
    if (!org1 || org1.trim().length === 0) {
      throw new AsignacionValidationError('org1', 'La clave orgánica 1 es requerida');
    }
    if (!Number.isInteger(limite) || limite < 1 || limite > 200) {
      throw new AsignacionValidationError('limite', 'Debe ser un entero entre 1 y 200');
    }

    const logContext = { operation: 'buscarAfiliadosAsignacion', org0, org1, limite };
    logger.info(logContext, 'Buscando afiliados en Firebird para asignación');

    try {
      return await this.asignacionesFirebirdService.buscarAfiliados(
        q,
        org0.trim().padStart(2, '0'),
        org1.trim().padStart(2, '0'),
        limite
      );
    } catch (error: any) {
      if (error instanceof AsignacionValidationError) throw error;
      logger.error({ ...logContext, error: error.message }, 'Error al buscar afiliados');
      throw new AsignacionQueryError('Error al buscar afiliados', { originalError: error.message });
    }
  }
}
