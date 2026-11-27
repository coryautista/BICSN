import { IAfiliadoRepository, AplicarBDIsspeaLoteResult } from '../../domain/repositories/IAfiliadoRepository.js';
import pino from 'pino';
import {
  AplicarBDIsspeaError,
  OrganicaNoConfiguradaError
} from '../../domain/errors.js';
import {
  GenerarRevisionMovimientosService,
  RevisionMovimientosGeneracionError,
  RevisionMovimientosQnaNoDisponibleError
} from '../../../reportes/revision/application/GenerarRevisionMovimientosService.js';

const logger = pino({
  name: 'aplicarBDIsspeaLoteCommand',
  level: process.env.LOG_LEVEL || 'info'
});

export interface AplicarBDIsspeaLoteData {
  org0: string;
  org1: string;
  usuarioId: string;
  motivo?: string;
  observaciones?: string;
  ipAddress?: string;
  userAgent?: string;
}

export class AplicarBDIsspeaLoteCommand {
  constructor(
    private afiliadoRepo: IAfiliadoRepository,
    private generarRevisionMovimientosService: GenerarRevisionMovimientosService
  ) {}

  async execute(data: AplicarBDIsspeaLoteData): Promise<AplicarBDIsspeaLoteResult> {
    const logContext = {
      operation: 'aplicarBDIsspeaLote',
      org0: data.org0,
      org1: data.org1,
      usuarioId: data.usuarioId
    };

    logger.info(logContext, 'Iniciando aplicación de BDISSPEA en lote');

    // Validar orgánica
    if (!data.org0 || !data.org1) {
      logger.warn(logContext, 'Orgánica no configurada para el usuario');
      throw new OrganicaNoConfiguradaError();
    }

    try {
      // Ejecutar el procesamiento en lote. El repositorio resuelve la QNA desde
      // BitacoraAfectacionOrg y filtra afiliados/movimientos de esa quincena.
      const resultado = await this.afiliadoRepo.aplicarBDIsspeaLote(
        data.org0,
        data.org1,
        data.usuarioId,
        data.motivo,
        data.observaciones,
        data.ipAddress,
        data.userAgent
      );

      if (resultado.aplicacionMovimientosFinalizada) {
        try {
          resultado.revisionMovimientos = await this.generarRevisionMovimientosService.ejecutar({
            entidadId: resultado.entidadId,
            org0: data.org0,
            org1: data.org1,
            org2: resultado.organica2,
            org3: resultado.organica3,
            periodo: resultado.periodo,
            usuarioId: data.usuarioId
          });
        } catch (errorRevision) {
          // Los movimientos YA quedaron aplicados: se informa el reporte de revision
          // pendiente sin inducir a repetir la aplicacion.
          const noDisponible = errorRevision instanceof RevisionMovimientosQnaNoDisponibleError;
          resultado.reporteRevisionPendiente = noDisponible ? 'NO_DISPONIBLE' : 'ERROR';
          resultado.reporteRevisionMensaje = noDisponible
            ? 'Los movimientos se aplicaron. El reporte de revision no se genero porque la QNA ya se encuentra en una etapa posterior. No vuelvas a aplicar los movimientos.'
            : 'Los movimientos se aplicaron. El reporte de revision quedo pendiente por un error tecnico. No vuelvas a aplicar los movimientos; solicita la recuperacion del reporte.';
          logger.error({
            ...logContext,
            step: 'reporteRevisionPendiente',
            estado: resultado.reporteRevisionPendiente,
            error: {
              message: errorRevision instanceof Error ? errorRevision.message : String(errorRevision),
              name: errorRevision instanceof Error ? errorRevision.name : undefined,
              code: (errorRevision as any)?.code,
              cause: (errorRevision as any)?.cause instanceof Error
                ? (errorRevision as any).cause.message
                : undefined
            }
          }, 'El reporte de revision quedo pendiente despues de aplicar movimientos');
        }
      }

      logger.info({
        ...logContext,
        afiliadosProcesados: resultado.afiliadosCambiadosEstado,
        afiliadosCompletos: resultado.afiliadosCompletos,
        bitacoraActualizada: resultado.bitacoraActualizada
      }, 'Proceso de aplicación BDISSPEA en lote completado exitosamente');

      return resultado;

    } catch (error: any) {
      // Re-lanzar errores del dominio sin modificar
      if (
        error instanceof OrganicaNoConfiguradaError
        || error instanceof RevisionMovimientosGeneracionError
        || error instanceof RevisionMovimientosQnaNoDisponibleError
      ) {
        throw error;
      }

      const errorMessage = error instanceof Error ? error.message : 'Error desconocido';
      logger.error({
        operation: 'AplicarBDIsspeaLoteCommand',
        step: 'errorDuranteProcesamiento',
        org0: data.org0,
        org1: data.org1,
        usuarioId: data.usuarioId,
        error: {
          message: errorMessage,
          stack: error instanceof Error ? error.stack : undefined,
          name: error instanceof Error ? error.name : undefined,
          code: (error as any)?.code
        },
        resumenProcesamiento: {
          // Aquí podríamos agregar información sobre lo que se procesó antes del error
          // si tuviéramos acceso a esa información en este punto
        },
        timestamp: new Date().toISOString()
      }, 'Error detallado durante procesamiento de BDISSPEA en lote');

      throw new AplicarBDIsspeaError('Error durante el procesamiento en lote', {
        originalError: errorMessage,
        org0: data.org0,
        org1: data.org1
      });
    }
  }
}

