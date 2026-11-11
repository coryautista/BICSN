import { executeSafeQuery } from '../../../../db/firebird.js';
import {
  FirebirdOrganicaCredentialError,
  getFirebirdScopeCredentialLease,
  normalizeFirebirdOrg
} from '../../../../db/firebirdCatalog.js';
import { getPool } from '../../../../db/mssql.js';
import { AsignacionCredencialOrganicaError, AsignacionValidationError } from '../../domain/errors.js';
import {
  AfiliadoFirebirdBusqueda,
  DatosFirebird
} from '../../domain/entities/Asignacion.js';
import pino from 'pino';

export interface OrganicaFirebird {
  org0: string;
  org1: string;
}

export interface OrganicaNoVerificable extends OrganicaFirebird {
  motivo: string;
}

export type InternoEntidadEstado = 'LIBRE' | 'ACTIVO_OTRA_ENTIDAD' | 'INDETERMINADO';

export interface InternoEntidadResultado {
  estado: InternoEntidadEstado;
  destino: OrganicaFirebird;
  activasEnOtras: OrganicaFirebird[];
  noVerificables: OrganicaNoVerificable[];
}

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

  /**
   * Quincena vigente (QQAA) que reporta Firebird para la entidad.
   * AP_G_APLICADO_TIPO devuelve la siguiente quincena a trabajar.
   */
  async getQnaVigente(org0: string, org1: string): Promise<string | null> {
    try {
      const rows = await this.consultar(
        'SELECT QUINCENA FROM AP_G_APLICADO_TIPO(?,?,?,?)',
        [org0, org1, '01', '01'], org0, org1
      );
      const quincena = texto(rows[0]?.QUINCENA);
      if (!quincena) return null;
      const normalizada = quincena.padStart(4, '0');
      if (!/^([0-1]\d|2[0-4])\d{2}$/.test(normalizada)) return null;
      return normalizada;
    } catch (error) {
      logger.warn({ org0, org1, error: error instanceof Error ? error.message : String(error) }, 'No se pudo obtener la QNA vigente de Firebird');
      return null;
    }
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

  /**
   * Verifica si un interno está activo ('A' o 'L') en una orgánica distinta a
   * la destino. Cada orgánica se consulta con su propia credencial; si falta la
   * credencial (o la clave del catálogo es inválida) no se asume inactividad:
   * se reporta INDETERMINADO.
   */
  async internoActivoEnOtraEntidad(
    interno: number,
    org0: string,
    org1: string
  ): Promise<InternoEntidadResultado> {
    // M6: validar la entrada antes de normalizar para responder 400 y no un 500
    // de normalizeFirebirdOrg.
    for (const [campo, valor] of [['org0', org0], ['org1', org1]] as const) {
      const normalizado = String(valor ?? '').trim().toUpperCase();
      if (!/^[A-Z0-9]{1,2}$/.test(normalizado)) {
        throw new AsignacionValidationError(campo, `debe tener 1 o 2 caracteres alfanuméricos (recibido: ${valor})`);
      }
    }

    const destino: OrganicaFirebird = {
      org0: normalizeFirebirdOrg(org0),
      org1: normalizeFirebirdOrg(org1)
    };
    const { validas: configuradas, invalidas } = await this.listarOrganicasConfiguradas();
    const organizaciones = this.deduplicarOrganicas([destino, ...configuradas]);
    const activasEnOtras: OrganicaFirebird[] = [];
    // I4: una clave inválida del catálogo tampoco es verificable; no se ignora.
    const noVerificables: OrganicaNoVerificable[] = [...invalidas];

    for (const organica of organizaciones) {
      try {
        // La credencial se resuelve antes de consultar para distinguir el
        // faltante de credencial de un error operativo de Firebird.
        await getFirebirdScopeCredentialLease(organica.org0, organica.org1, 'OPERATIVO');
        const rows = await executeSafeQuery(
          `SELECT FIRST 1 INTERNO
             FROM ORG_PERSONAL
            WHERE INTERNO = ?
              AND CLAVE_ORGANICA_0 = ?
              AND CLAVE_ORGANICA_1 = ?
              AND ACTIVO IN ('A', 'L')`,
          [interno, organica.org0, organica.org1],
          undefined,
          { org0: organica.org0, org1: organica.org1 }
        );
        const esDestino = organica.org0 === destino.org0 && organica.org1 === destino.org1;
        if (!esDestino && rows.length > 0) {
          activasEnOtras.push(organica);
        }
      } catch (error) {
        logger.warn({ err: error, ...organica }, 'Orgánica no verificable para validación de entidad');
        noVerificables.push({
          ...organica,
          motivo: error instanceof FirebirdOrganicaCredentialError
            ? error.code : 'FIREBIRD_VALIDACION_ENTIDAD_FALLIDA'
        });
      }
    }

    // M1: si hay actividad confirmada en otra entidad, el 409 tiene prioridad
    // sobre los no verificables: la actividad ya está probada.
    if (activasEnOtras.length > 0) {
      return { estado: 'ACTIVO_OTRA_ENTIDAD', destino, activasEnOtras, noVerificables };
    }
    if (noVerificables.length > 0) {
      return { estado: 'INDETERMINADO', destino, activasEnOtras, noVerificables };
    }
    return { estado: 'LIBRE', destino, activasEnOtras: [], noVerificables: [] };
  }

  private async listarOrganicasConfiguradas(): Promise<{
    validas: OrganicaFirebird[];
    invalidas: OrganicaNoVerificable[];
  }> {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT DISTINCT Org0, Org1
      FROM config.FirebirdOrganicaCredential
      WHERE Activo = 1
    `);

    const validas: OrganicaFirebird[] = [];
    const invalidas: OrganicaNoVerificable[] = [];
    for (const row of result.recordset as any[]) {
      const org0 = String(row.Org0 ?? '');
      const org1 = String(row.Org1 ?? '');
      try {
        validas.push({
          org0: normalizeFirebirdOrg(org0),
          org1: normalizeFirebirdOrg(org1)
        });
      } catch (error) {
        // I4: la clave inválida no se ignora; se reporta como no verificable.
        const motivo = error instanceof FirebirdOrganicaCredentialError
          ? error.code
          : 'FIREBIRD_CATALOG_ORGANICA_INVALIDA';
        invalidas.push({ org0, org1, motivo });
      }
    }
    return { validas, invalidas };
  }

  private deduplicarOrganicas(organicas: OrganicaFirebird[]): OrganicaFirebird[] {
    const vistas = new Set<string>();
    return organicas.filter((organica) => {
      const clave = `${organica.org0}|${organica.org1}`;
      if (vistas.has(clave)) return false;
      vistas.add(clave);
      return true;
    });
  }

}
