import { IAfiliadoOrgRepository } from '../../domain/repositories/IAfiliadoOrgRepository.js';
import { AfiliadoOrg } from '../../domain/entities/AfiliadoOrg.js';
import {
  InvalidAfiliadoOrgDataError,
  AfiliadoOrgQueryError
} from '../../domain/errors.js';
import pino from 'pino';

const logger = pino({
  name: 'getAfiliadoOrgActualPorInternoQuery',
  level: process.env.LOG_LEVEL || 'info'
});

export class GetAfiliadoOrgActualPorInternoQuery {
  constructor(private afiliadoOrgRepo: IAfiliadoOrgRepository) {}

  async execute(interno: number, org0: string, org1: string): Promise<AfiliadoOrg | null> {
    this.validateInput(interno, org0, org1);

    const logContext = {
      operation: 'getAfiliadoOrgActualPorInterno',
      interno,
      org0,
      org1
    };

    logger.info(logContext, 'Consultando relación afiliado-org vigente por interno');

    try {
      const result = await this.afiliadoOrgRepo.findActivoByInterno(interno, org0, org1);

      logger.info({
        ...logContext,
        found: !!result,
        afiliadoOrgId: result?.id ?? null,
        categoriaPuestoOrgId: result?.categoriaPuestoOrgId ?? null
      }, 'Consulta de relación vigente por interno completada');

      return result ?? null;
    } catch (error: any) {
      logger.error({
        ...logContext,
        error: error.message,
        stack: error.stack
      }, 'Error al consultar relación vigente por interno');

      throw new AfiliadoOrgQueryError('Error al consultar relación vigente por interno', {
        originalError: error.message,
        interno
      });
    }
  }

  private validateInput(interno: number, org0: string, org1: string): void {
    if (!Number.isInteger(interno) || interno <= 0) {
      throw new InvalidAfiliadoOrgDataError('interno', 'El interno es requerido y debe ser positivo');
    }
    if (!org0 || org0.trim().length === 0) {
      throw new InvalidAfiliadoOrgDataError('claveOrganica0', 'La clave orgánica 0 es requerida');
    }
    if (!org1 || org1.trim().length === 0) {
      throw new InvalidAfiliadoOrgDataError('claveOrganica1', 'La clave orgánica 1 es requerida');
    }
  }
}
