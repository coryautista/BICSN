import { executeSafeQuery } from '../../../../db/firebird.js';
import { FirebirdOrganicaCredentialError } from '../../../../db/firebirdCatalog.js';
import { AsignacionCredencialOrganicaError } from '../../domain/errors.js';
import {
  AfiliadoFirebirdBusqueda,
  DatosFirebird
} from '../../domain/entities/Asignacion.js';
import pino from 'pino';

const logger = pino({
  name: 'asignaciones-firebird',
  level: process.env.LOG_LEVEL || 'info'
});

function numero(valor: unknown): number | null {
  if (valor === null || valor === undefined || valor === '') return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

function texto(valor: unknown): string | null {
  if (valor === null || valor === undefined) return null;
  const s = String(valor).trim();
  return s === '' ? null : s;
}

/**
 * Lecturas de Firebird para el módulo de asignación de puestos.
 * Firebird solo aporta datos operativos (sueldo/porcentaje/BC); la relación
 * puesto-afiliado y su histórico viven en SQL Server.
 */
export class AsignacionesFirebirdService {
  private async consultar(sql: string, params: unknown[], org0: string, org1: string): Promise<any[]> {
    try {
      return await executeSafeQuery(sql, params, undefined, { org0, org1 });
    } catch (error) {
      if (error instanceof FirebirdOrganicaCredentialError) {
        logger.error({ code: error.code, org0, org1 }, 'Error de credencial Firebird');
        throw new AsignacionCredencialOrganicaError(org0, org1, error.code === 'FIREBIRD_CREDENCIAL_ORGANICA_NO_CONFIGURADA');
      }
      throw error;
    }
  }

  async buscarAfiliados(q: string, org0: string, org1: string, limite = 50): Promise<AfiliadoFirebirdBusqueda[]> {
    const limiteSeguro = Number.isFinite(limite) ? Math.max(1, Math.min(200, Math.trunc(limite))) : 50;
    const filtro = q.trim();
    const where = filtro
      ? `AND (
           CAST(p.INTERNO AS VARCHAR(10)) STARTING ?
           OR p.CURP CONTAINING ?
           OR p.RFC CONTAINING ?
           OR p.NOMBRE CONTAINING ?
           OR p.APELLIDO_PATERNO CONTAINING ?
           OR p.APELLIDO_MATERNO CONTAINING ?
         )`
      : '';
    const params: unknown[] = [org0, org1];
    if (filtro) params.push(filtro, filtro, filtro, filtro, filtro, filtro);

    const rows = await this.consultar(
      `SELECT FIRST ${limiteSeguro}
         p.INTERNO, p.CURP, p.RFC, p.NOEMPLEADO,
         p.NOMBRE, p.APELLIDO_PATERNO, p.APELLIDO_MATERNO,
         o.SUELDO, o.PORCENTAJE, o.BC, o.ACTIVO
       FROM PERSONAL p
       INNER JOIN (
         SELECT op.*, ROW_NUMBER() OVER (PARTITION BY op.INTERNO ORDER BY op.FECHA_MOV_ALT DESC) AS rn
         FROM ORG_PERSONAL op
         WHERE op.CLAVE_ORGANICA_0 = ? AND op.CLAVE_ORGANICA_1 = ? AND op.ACTIVO = 'A'
       ) o
         ON o.INTERNO = p.INTERNO
         AND o.rn = 1
       ${where}
       ORDER BY p.APELLIDO_PATERNO, p.APELLIDO_MATERNO, p.NOMBRE`,
      params, org0, org1
    );

    return rows.map((row: any) => ({
      interno: numero(row.INTERNO) ?? 0,
      curp: texto(row.CURP),
      rfc: texto(row.RFC),
      noEmpleado: texto(row.NOEMPLEADO),
      nombre: texto(`${row.APELLIDO_PATERNO ?? ''} ${row.APELLIDO_MATERNO ?? ''} ${row.NOMBRE ?? ''}`.replace(/\s+/g, ' ')),
      sueldo: numero(row.SUELDO),
      porcentaje: numero(row.PORCENTAJE),
      bc: texto(row.BC),
      activoFirebird: texto(row.ACTIVO)
    }));
  }

  async getOrgPersonalActual(interno: number, org0: string, org1: string): Promise<DatosFirebird | null> {
    const rows = await this.consultar(
      `SELECT FIRST 1
         INTERNO, SUELDO, PORCENTAJE, BC, ACTIVO, FECHA_MOV_ALT
       FROM ORG_PERSONAL
       WHERE INTERNO = ?
         AND CLAVE_ORGANICA_0 = ?
         AND CLAVE_ORGANICA_1 = ?
         AND ACTIVO IN ('A', 'L')
       ORDER BY FECHA_MOV_ALT DESC`,
      [interno, org0, org1], org0, org1
    );

    const row = rows[0];
    if (!row) return null;

    logger.debug({ interno, org0, org1 }, 'ORG_PERSONAL actual obtenido');

    return {
      interno: numero(row.INTERNO) ?? interno,
      sueldo: numero(row.SUELDO),
      porcentaje: numero(row.PORCENTAJE),
      bc: texto(row.BC),
      activo: texto(row.ACTIVO),
      fechaMovAlt: row.FECHA_MOV_ALT ? new Date(row.FECHA_MOV_ALT).toISOString().split('T')[0] : null
    };
  }

}
