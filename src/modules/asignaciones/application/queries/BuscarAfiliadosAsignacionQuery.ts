import { AsignacionesFirebirdService } from '../../infrastructure/firebird/AsignacionesFirebirdService.js';
import { AfiliadoBusqueda } from '../../domain/entities/Asignacion.js';
import { AsignacionValidationError, AsignacionQueryError } from '../../domain/errors.js';
import { AsignacionCredencialOrganicaError } from '../../domain/errors.js';
import { normalizarOrganica } from '../../domain/organica.js';
import { AsignacionesRepository, RelacionBusquedaRow } from '../../infrastructure/persistence/AsignacionesRepository.js';
import pino from 'pino';

const logger = pino({
  name: 'buscarAfiliadosAsignacionQuery',
  level: process.env.LOG_LEVEL || 'info'
});

export class BuscarAfiliadosAsignacionQuery {
  constructor(private asignacionesFirebirdService: AsignacionesFirebirdService, private asignacionesRepo: AsignacionesRepository) {}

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
      const clave0 = normalizarOrganica(org0);
      const clave1 = normalizarOrganica(org1);
      const afiliados = await this.asignacionesFirebirdService.buscarAfiliados(
        q,
        clave0,
        clave1,
        limite
      );
      const relaciones = await this.asignacionesRepo.findRelacionesBusqueda(afiliados.map(a => a.interno), clave0, clave1);
      const porInterno = new Map<number, RelacionBusquedaRow[]>();
      for (const fila of relaciones) {
        const filas = porInterno.get(fila.interno) ?? [];
        filas.push(fila);
        porInterno.set(fila.interno, filas);
      }
      return afiliados.map((afiliado): AfiliadoBusqueda => {
        const filas = porInterno.get(afiliado.interno) ?? [];
        const conCategoria = filas.filter(f => f.categoriaPuestoOrgId != null);
        const elegida = conCategoria[0] ?? filas[0];
        const estadoRelacion = filas.length === 0 ? 'SIN_RELACION'
          : conCategoria.length === 0 ? 'SIN_CATEGORIA'
          : conCategoria.length === 1 ? 'CON_CATEGORIA' : 'MULTIPLE';
        const bruto = elegida?.categoriaIngresoBrutoMensual == null ? null : Number(elegida.categoriaIngresoBrutoMensual);
        const categoriaPorcentaje = elegida?.categoriaPorcentaje == null ? null : Number(elegida.categoriaPorcentaje);
        const sueldoCategoria = bruto !== null && categoriaPorcentaje !== null && categoriaPorcentaje > 0 && categoriaPorcentaje <= 100
          ? Math.round((bruto * categoriaPorcentaje / 100 + Number.EPSILON) * 100) / 100
          : null;
        return {
          ...afiliado,
          afiliadoOrgId: elegida?.afiliadoOrgId == null ? null : Number(elegida.afiliadoOrgId),
          afiliadoId: elegida?.afiliadoId == null ? null : Number(elegida.afiliadoId),
          folio: elegida?.folio == null ? null : Number(elegida.folio),
          tieneRelacion: filas.length > 0,
          categoriaPuestoOrgId: elegida?.categoriaPuestoOrgId == null ? null : Number(elegida.categoriaPuestoOrgId),
          categoria: elegida?.categoria ?? null,
          nombreCategoria: elegida?.nombreCategoria ?? null,
          categoriaPorcentaje,
          sueldoCategoria,
          estadoRelacion,
          puedeAsignar:
            estadoRelacion === 'SIN_RELACION' ||
            estadoRelacion === 'SIN_CATEGORIA' ||
            estadoRelacion === 'CON_CATEGORIA'
        };
      });
    } catch (error: any) {
      if (error instanceof AsignacionValidationError || error instanceof AsignacionCredencialOrganicaError) throw error;
      logger.error({ ...logContext, error: error.message }, 'Error al buscar afiliados');
      throw new AsignacionQueryError('Error al buscar afiliados', { originalError: error.message });
    }
  }
}
