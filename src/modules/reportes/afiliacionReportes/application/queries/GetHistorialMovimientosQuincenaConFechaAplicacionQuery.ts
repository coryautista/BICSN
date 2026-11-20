import { connectDatabase, sql } from '../../../../../db/mssql.js';
import { normalizeClaveOrganica } from '../../../../../utils/organica.js';
import type {
  GetHistorialMovimientosQuincenaFirebirdInput,
} from '../../../../afiliado/application/queries/GetHistorialMovimientosQuincenaFirebirdQuery.js';
import { GetHistorialMovimientosQuincenaFirebirdQuery } from '../../../../afiliado/application/queries/GetHistorialMovimientosQuincenaFirebirdQuery.js';

const MESES_DIAS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function ultimoDiaDelMes(anio: number, mes: number): number {
  if (mes === 2) {
    const bisiesto = (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0;
    return bisiesto ? 29 : 28;
  }
  return MESES_DIAS[mes - 1] ?? 30;
}

/** Rango [desde, hasta] (YYYY-MM-DD) de la quincena indicada en QQAA. */
export function rangoQuincena(periodo: string): { desde: string; hasta: string } | null {
  if (!/^\d{4}$/.test(periodo)) return null;
  const quincena = Number(periodo.slice(0, 2));
  const anio = 2000 + Number(periodo.slice(2, 4));
  if (quincena < 1 || quincena > 24) return null;
  const mes = Math.ceil(quincena / 2);
  const mm = String(mes).padStart(2, '0');
  if (quincena % 2 === 1) return { desde: `${anio}-${mm}-01`, hasta: `${anio}-${mm}-15` };
  const ultimo = String(ultimoDiaDelMes(anio, mes)).padStart(2, '0');
  return { desde: `${anio}-${mm}-16`, hasta: `${anio}-${mm}-${ultimo}` };
}

function soloFecha(valor: unknown): string | null {
  if (!valor) return null;
  const texto = String(valor);
  const match = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

/**
 * Fecha visible del historial: se conserva la fecha del movimiento cuando cae
 * dentro de la quincena; si no (por ejemplo BA/CS con fecha real capturada en
 * el sistema legado), se usa la fecha en que se aplico la QNA.
 */
export function resolverFechaMostrada(
  fechaMovAlt: unknown,
  periodo: string,
  fechaAplicacion: string | null,
): string | null {
  const fecha = soloFecha(fechaMovAlt);
  const rango = rangoQuincena(periodo);
  if (!rango) return fecha;
  if (fecha && fecha >= rango.desde && fecha <= rango.hasta) return fecha;
  return soloFecha(fechaAplicacion) ?? fecha;
}

export class GetHistorialMovimientosQuincenaConFechaAplicacionQuery {
  constructor(private readonly getHistorialMovimientosQuincenaFirebirdQuery: GetHistorialMovimientosQuincenaFirebirdQuery) {}

  async execute(input: GetHistorialMovimientosQuincenaFirebirdInput) {
    const resultado = await this.getHistorialMovimientosQuincenaFirebirdQuery.execute(input);
    const org0 = normalizeClaveOrganica(input.org0) ?? '';
    const org1 = normalizeClaveOrganica(input.org1) ?? '';
    const periodo = String(input.periodo ?? '').trim();
    const fechaAplicacion = await this.obtenerFechaAplicacion(org0, org1, periodo);

    const items = (resultado.items ?? []).map((item: any) => ({
      ...item,
      fechaAplicacion,
      fechaMostrada: resolverFechaMostrada(item?.orgPersonal?.fechaMovAlt ?? null, periodo, fechaAplicacion),
    }));

    return { ...resultado, fechaAplicacion, items };
  }

  private async obtenerFechaAplicacion(org0: string, org1: string, periodo: string): Promise<string | null> {
    const rango = rangoQuincena(periodo);
    if (!rango || !org0 || !org1) return null;
    const quincena = Number(periodo.slice(0, 2));
    const anio = 2000 + Number(periodo.slice(2, 4));

    const pool = await connectDatabase();
    const result = await pool
      .request()
      .input('org0', sql.NVarChar(2), org0)
      .input('org1', sql.NVarChar(2), org1)
      .input('anio', sql.Int, anio)
      .input('quincena', sql.Int, quincena)
      .query(`
        SELECT TOP 1 CONVERT(VARCHAR(33), CreatedAt, 126) AS FechaAplicacion
          FROM afec.BitacoraAfectacionOrg
         WHERE Org0 = @org0 AND Org1 = @org1 AND Anio = @anio AND Quincena = @quincena
           AND UPPER(Accion) = 'APLICAR'
           AND UPPER(Resultado) IN ('OK', 'TERMINADO')
         ORDER BY CreatedAt DESC
      `);
    const fecha = resultadoFecha(result.recordset?.[0]?.FechaAplicacion);
    return fecha ? fecha.replace(' ', 'T') : null;
  }
}

function resultadoFecha(valor: unknown): string | null {
  if (!valor) return null;
  const texto = String(valor).replace('T', ' ');
  const match = texto.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z` : null;
}