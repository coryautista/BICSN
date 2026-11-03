import type { ParametrosReporteRevision } from '../../domain/Revision.types.js';
import type { RevisionPorAfiliado } from '../../domain/RevisionPorAfiliado.types.js';
import { RevisionRepository } from '../../infrastructure/persistence/RevisionRepository.js';
import { RevisionPorAfiliadoRepository } from '../../infrastructure/persistence/RevisionPorAfiliadoRepository.js';

export class ObtenerRevisionPorAfiliadoQuery {
  constructor(
    private revisionRepo: RevisionRepository,
    private revisionPorAfiliadoRepo: RevisionPorAfiliadoRepository
  ) {}

  async execute(parametros: ParametrosReporteRevision): Promise<RevisionPorAfiliado | null> {
    const reporte = await this.revisionRepo.obtenerReporte(parametros);
    if (!reporte) return null;

    const detalle = reporte.estatusProceso === 'COMPLETADA'
      ? await this.revisionPorAfiliadoRepo.construir(parametros, reporte.conceptos)
      : { conceptos: [], afiliados: [], advertencias: [] };

    return {
      organica: reporte.organica,
      periodo: reporte.periodo,
      quincena: reporte.quincena,
      anio: reporte.anio,
      estatusProceso: reporte.estatusProceso,
      conceptosRevisa: reporte.conceptos,
      conceptos: detalle.conceptos,
      afiliados: detalle.afiliados,
      advertencias: detalle.advertencias
    };
  }
}
