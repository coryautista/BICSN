import { AsignacionesRepository } from '../../infrastructure/persistence/AsignacionesRepository.js';
import { AsignacionesFirebirdService } from '../../infrastructure/firebird/AsignacionesFirebirdService.js';
import {
  RelacionActualResultado,
  DiferenciaCampo
} from '../../domain/entities/Asignacion.js';
import {
  AsignacionValidationError,
  AsignacionNotFoundError,
  AsignacionQueryError
} from '../../domain/errors.js';
import pino from 'pino';

const logger = pino({
  name: 'getRelacionActualAsignacionQuery',
  level: process.env.LOG_LEVEL || 'info'
});

const TOLERANCIA = 0.01;

function comparar(
  campo: DiferenciaCampo['campo'],
  sql: number | string | null,
  firebird: number | string | null
): boolean {
  if (typeof sql === 'number' && typeof firebird === 'number') {
    return Math.abs(sql - firebird) <= TOLERANCIA;
  }
  return String(sql ?? '').trim().toUpperCase() === String(firebird ?? '').trim().toUpperCase();
}

export class GetRelacionActualAsignacionQuery {
  constructor(
    private asignacionesRepo: AsignacionesRepository,
    private asignacionesFirebirdService: AsignacionesFirebirdService
  ) {}

  async execute(
    interno: number,
    org0: string,
    org1: string,
    curp?: string | null,
    rfc?: string | null
  ): Promise<RelacionActualResultado> {
    if (!Number.isInteger(interno) || interno <= 0) {
      throw new AsignacionValidationError('interno', 'Debe ser un entero positivo');
    }
    if (!org0 || !org1) {
      throw new AsignacionValidationError('organica', 'org0 y org1 son requeridos');
    }

    const logContext = { operation: 'getRelacionActualAsignacion', interno, org0, org1 };
    logger.info(logContext, 'Consultando relación actual');

    try {
      const org0Padded = org0.trim().padStart(2, '0');
      const org1Padded = org1.trim().padStart(2, '0');

      const relacionRow = await this.asignacionesRepo.findRelacionActiva(
        interno,
        org0Padded,
        org1Padded,
        curp ?? null,
        rfc ?? null
      );
      if (!relacionRow) {
        throw new AsignacionNotFoundError(`interno=${interno} ${org0Padded}/${org1Padded}`);
      }

      const hoy = new Date().toISOString().split('T')[0];
      const [historico, firebird, categoriasDisponibles] = await Promise.all([
        this.asignacionesRepo.findHistorico(relacionRow.relacion.afiliadoOrgId),
        this.asignacionesFirebirdService.getOrgPersonalActual(interno, org0Padded, org1Padded),
        this.asignacionesRepo.findCategoriasDisponibles(
          relacionRow.relacion.claveOrganica0 ?? org0Padded,
          relacionRow.relacion.claveOrganica1 ?? org1Padded,
          relacionRow.relacion.claveOrganica2 ?? null,
          relacionRow.relacion.claveOrganica3 ?? null,
          hoy
        )
      ]);

      let diferencias: DiferenciaCampo[] = [];
      let estado: RelacionActualResultado['estado'] = 'CONSISTENTE';

      if (!firebird) {
        estado = 'SIN_FIREBIRD';
      } else {
        const candidatos: DiferenciaCampo[] = [
          { campo: 'sueldo', sql: relacionRow.relacion.sueldo, firebird: firebird.sueldo },
          { campo: 'porcentaje', sql: relacionRow.relacion.porcentaje, firebird: firebird.porcentaje },
          { campo: 'bc', sql: relacionRow.relacion.bc, firebird: firebird.bc },
        ];
        diferencias = candidatos.filter((d) => !comparar(d.campo, d.sql, d.firebird));

        if (diferencias.length > 0) estado = 'DIFERENTE';
      }

      logger.info({ ...logContext, estado }, 'Relación actual obtenida');

      return {
        relacion: relacionRow.relacion,
        categoria: relacionRow.categoria,
        historico,
        firebird,
        diferencias,
        estado,
        categoriasDisponibles
      };
    } catch (error: any) {
      if (error instanceof AsignacionNotFoundError ||
          error instanceof AsignacionValidationError) {
        throw error;
      }
      logger.error({ ...logContext, error: error.message }, 'Error al consultar relación actual');
      throw new AsignacionQueryError('Error al consultar relación actual', { originalError: error.message });
    }
  }
}
