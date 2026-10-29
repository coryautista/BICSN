import { IPolizaAportacionRetencionQnaRepository } from '../../domain/repositories/IPolizaAportacionRetencionQnaRepository.js';
import { PolizaAportacionRetencionQna } from '../../domain/entities/PolizaAportacionRetencionQna.js';
import pino from 'pino';

const logger = pino({
  name: 'GetPolizaAportacionRetencionQnaQuery',
  level: process.env.LOG_LEVEL || 'info',
});

const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

function describirPeriodo(periodo: string) {
  const quincena = Number(periodo.slice(0, 2));
  const anio = 2000 + Number(periodo.slice(2));
  const mes = MESES[Math.ceil(quincena / 2) - 1] ?? '';
  const ordinal = quincena % 2 === 1 ? '1a.' : '2a.';

  return {
    anio,
    quincena,
    clave: periodo,
    descripcion: `${ordinal} Quincena de ${mes} de ${anio}`,
  };
}

export class GetPolizaAportacionRetencionQnaQuery {
  constructor(private polizaAportacionRetencionQnaRepo: IPolizaAportacionRetencionQnaRepository) {}

  async execute(
    periodo: string,
    scope: { org0: string; org1: string },
    generadoPor: string,
    generadoEn: Date = new Date(),
  ): Promise<PolizaAportacionRetencionQna> {
    const startedAt = Date.now();

    logger.info(
      {
        operation: 'GET_POLIZA_APORTACION_RETENCION_QNA',
        periodo,
        org0: scope.org0,
        org1: scope.org1,
        generadoPor,
      },
      'POLIZA_QUERY',
    );

    const polizas = await this.polizaAportacionRetencionQnaRepo.obtenerPolizas(periodo, scope);

    logger.info(
      {
        operation: 'GET_POLIZA_APORTACION_RETENCION_QNA',
        periodo,
        org0: scope.org0,
        org1: scope.org1,
        generadoPor,
        sectionCount: polizas.length,
        durationMs: Date.now() - startedAt,
      },
      'POLIZA_QUERY_COMPLETED',
    );

    return {
      periodo: describirPeriodo(periodo),
      organica: {
        org0: scope.org0,
        org1: scope.org1,
      },
      generadoPor,
      generadoEn: generadoEn.toISOString(),
      polizas,
    };
  }
}
