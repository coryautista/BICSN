import type { ConnectionPool } from 'mssql';
import { executeSafeQuery, FIREBIRD_TIMEOUTS } from '../../../../../db/firebird.js';
import {
  AfiliadoRevision,
  EstadoDetalleConcepto,
  ImportesAfiliado,
  ProcedenciaDetalle,
  ResumenConceptoAfiliado,
  crearImportesAfiliado
} from '../../domain/RevisionPorAfiliado.types.js';
import type { ConceptoReporteRevision, ParametrosReporteRevision } from '../../domain/Revision.types.js';

interface ComponentesRaw {
  cair: number;
  fra: number;
  fre: number;
  fh: number;
  fv: number;
  faa: number;
  fae: number;
  fat: number;
  fai: number;
}

interface FilaDetalle {
  interno: number;
  nombre: string | null;
  rfc: string | null;
  estado?: string | null;
  componentes: Partial<ComponentesRaw>;
}

interface DetalleConcepto {
  filas: FilaDetalle[];
  advertencias: string[];
}

interface AcumuladoAfiliado {
  interno: number;
  nombre: string | null;
  rfc: string | null;
  estado: string | null;
  conceptos: Map<number, ComponentesRaw>;
}

export interface DetalleRevisionPorAfiliado {
  conceptos: ResumenConceptoAfiliado[];
  afiliados: AfiliadoRevision[];
  advertencias: string[];
}

const FONDOS_COMPARACION: Array<keyof ImportesAfiliado> = [
  'cair', 'fra', 'fre', 'fh', 'fv', 'faa', 'fae', 'fat', 'fai'
];

function redondear(valor: unknown): number {
  const numero = Number(valor ?? 0);
  return Number.isFinite(numero) ? Math.round(numero * 100) / 100 : 0;
}

function campo(row: Record<string, unknown>, nombre: string): unknown {
  if (nombre in row) return row[nombre];
  const encontrado = Object.keys(row).find((clave) => clave.toUpperCase() === nombre.toUpperCase());
  return encontrado === undefined ? undefined : row[encontrado];
}

function numero(row: Record<string, unknown>, nombre: string): number {
  return redondear(campo(row, nombre));
}

function texto(row: Record<string, unknown>, nombre: string): string | null {
  const valor = campo(row, nombre);
  if (valor === null || valor === undefined) return null;
  const limpio = String(valor).trim();
  return limpio === '' ? null : limpio;
}

function nuevoDetalle(): DetalleConcepto {
  return { filas: [], advertencias: [] };
}

function vacio(): ComponentesRaw {
  return { cair: 0, fra: 0, fre: 0, fh: 0, fv: 0, faa: 0, fae: 0, fat: 0, fai: 0 };
}

function aImportes(componentes: ComponentesRaw): ImportesAfiliado {
  const importes = crearImportesAfiliado();
  importes.cair = redondear(componentes.cair);
  importes.fra = redondear(componentes.fra);
  importes.fre = redondear(componentes.fre);
  importes.fh = redondear(componentes.fh);
  importes.fv = redondear(componentes.fv);
  importes.faa = redondear(componentes.faa);
  importes.fae = redondear(componentes.fae);
  importes.fat = redondear(componentes.fat);
  importes.fai = redondear(componentes.fai);
  importes.prestaciones = redondear(importes.fra + importes.fre);
  importes.vivienda = redondear(importes.fh + importes.fv);
  return importes;
}

function sumarComponentes(destino: ComponentesRaw, origen: Partial<ComponentesRaw>): void {
  destino.cair += origen.cair ?? 0;
  destino.fra += origen.fra ?? 0;
  destino.fre += origen.fre ?? 0;
  destino.fh += origen.fh ?? 0;
  destino.fv += origen.fv ?? 0;
  destino.faa += origen.faa ?? 0;
  destino.fae += origen.fae ?? 0;
  destino.fat += origen.fat ?? 0;
  destino.fai += origen.fai ?? 0;
}

export class RevisionPorAfiliadoRepository {
  constructor(private mssqlPool: ConnectionPool) {}

  async construir(
    parametros: ParametrosReporteRevision,
    conceptosRevisa: ConceptoReporteRevision[]
  ): Promise<DetalleRevisionPorAfiliado> {
    const scope = { org0: parametros.org0, org1: parametros.org1 };
    const resumen: ResumenConceptoAfiliado[] = [];
    const advertencias: string[] = [];
    const acumulado = new Map<number, AcumuladoAfiliado>();

    for (const concepto of conceptosRevisa) {
      const numeroConcepto = concepto.numeroConcepto;

      if (numeroConcepto === 14) {
        resumen.push(this.resumenNoAtribuible(concepto));
        continue;
      }
      if ((numeroConcepto === 8 || numeroConcepto === 11) && !parametros.periodo.startsWith('01')) {
        continue;
      }

      let detalle: DetalleConcepto | null = null;
      let procedencia: ProcedenciaDetalle = 'RECONSTRUCCION_ACTUAL';
      let motivo: string | null = null;

      try {
        switch (numeroConcepto) {
          case 1:
            detalle = await this.saldoFondo(
              parametros.org0, parametros.org1,
              this.periodoAnterior(parametros.periodo),
              scope,
            );
            break;
          case 2:
            detalle = await this.snapshot(parametros);
            procedencia = 'SNAPSHOT_OFICIAL';
            break;
          case 3:
            detalle = await this.altasBajas(parametros, 'AL', scope);
            break;
          case 4:
            detalle = await this.altasBajas(parametros, 'BA', scope);
            break;
          case 5:
            detalle = await this.altasBajas(parametros, 'LB', scope);
            break;
          case 6:
            detalle = await this.traspasos(parametros, scope);
            break;
          case 7:
            detalle = await this.fondosIniciales(parametros, ['AED'], scope);
            break;
          case 8:
            detalle = await this.rendimientos(parametros, 'B', 'A', scope);
            break;
          case 9:
            detalle = await this.rendimientos(parametros, 'B', 'L', scope);
            break;
          case 10:
            detalle = await this.rendimientos(parametros, 'E', 'L', scope);
            break;
          case 11:
            detalle = await this.rendimientos(parametros, 'E', 'A', scope);
            break;
          case 12:
            detalle = await this.saldoFondo(parametros.org0, parametros.org1, parametros.periodo, scope);
            break;
          case 13:
            detalle = await this.fondosIniciales(parametros, ['LFA', 'LFM', 'LFP'], scope);
            break;
          default:
            motivo = `Concepto ${numeroConcepto} sin fuente de detalle por afiliado.`;
            break;
        }
      } catch (error) {
        motivo = error instanceof Error ? error.message : 'No fue posible reconstruir el detalle.';
      }

      if (!detalle) {
        resumen.push({
          numeroConcepto,
          concepto: concepto.concepto,
          procedencia: 'NO_ATRIBUIBLE',
          estado: 'NO_DISPONIBLE',
          motivoNoDisponible: motivo ?? 'Sin fuente de detalle por afiliado.',
          afiliadosConImporte: 0,
          sumaDetalle: null,
          coincideConRevisa: null
        });
        advertencias.push(`Concepto ${numeroConcepto} (${concepto.concepto}): sin detalle por afiliado.`);
        continue;
      }

      advertencias.push(...detalle.advertencias.map((item) => `Concepto ${numeroConcepto}: ${item}`));

      const componentesConcepto = vacio();
      for (const fila of detalle.filas) {
        if (!Number.isFinite(fila.interno) || fila.interno <= 0) {
          advertencias.push(`Concepto ${numeroConcepto}: fila omitida por interno inválido.`);
          continue;
        }
        const afiliado = acumulado.get(fila.interno) ?? {
          interno: fila.interno,
          nombre: null,
          rfc: null,
          estado: null,
          conceptos: new Map<number, ComponentesRaw>()
        };
        afiliado.nombre = afiliado.nombre ?? fila.nombre;
        afiliado.rfc = afiliado.rfc ?? fila.rfc;
        afiliado.estado = afiliado.estado ?? fila.estado ?? null;
        const actual = afiliado.conceptos.get(numeroConcepto) ?? vacio();
        sumarComponentes(actual, fila.componentes);
        afiliado.conceptos.set(numeroConcepto, actual);
        acumulado.set(fila.interno, afiliado);
        sumarComponentes(componentesConcepto, fila.componentes);
      }

      const sumaDetalle = aImportes(componentesConcepto);
      const estado: EstadoDetalleConcepto = detalle.filas.length === 0 ? 'NO_DISPONIBLE' : 'DISPONIBLE';
      resumen.push({
        numeroConcepto,
        concepto: concepto.concepto,
        procedencia,
        estado,
        motivoNoDisponible: detalle.filas.length === 0
          ? (detalle.advertencias[0] ?? 'La fuente no devolvió registros por afiliado.')
          : null,
        afiliadosConImporte: new Set(detalle.filas.map((fila) => fila.interno)).size,
        sumaDetalle,
        coincideConRevisa: this.coincide(sumaDetalle, concepto)
      });
    }

    const sinEstado = [...acumulado.values()]
      .filter((dato) => !dato.estado)
      .map((dato) => dato.interno);
    if (sinEstado.length > 0) {
      const estados = await this.estadosDesdeOrgPersonal(sinEstado, scope);
      for (const [interno, estado] of estados) {
        const actual = acumulado.get(interno);
        if (actual && !actual.estado) actual.estado = estado;
      }
    }

    const faltanNombre = [...acumulado.values()]
      .filter((dato) => !dato.nombre)
      .map((dato) => dato.interno);
    if (faltanNombre.length > 0) {
      const nombres = await this.nombresDesdePersonal(faltanNombre, scope);
      for (const [interno, datos] of nombres) {
        const actual = acumulado.get(interno);
        if (actual) {
          actual.nombre = actual.nombre ?? datos.nombre;
          actual.rfc = actual.rfc ?? datos.rfc;
        }
      }
    }

    const afiliados: AfiliadoRevision[] = [...acumulado.values()]
      .map((dato) => ({
        interno: dato.interno,
        nombre: dato.nombre,
        rfc: dato.rfc,
        estado: dato.estado,
        conceptos: Object.fromEntries(
          [...dato.conceptos.entries()].map(([numeroConcepto, componentes]) => [
            numeroConcepto,
            aImportes(componentes)
          ])
        )
      }))
      .sort((a, b) => (a.nombre ?? '').localeCompare(b.nombre ?? '', 'es'));

    return { conceptos: resumen, afiliados, advertencias };
  }

  private resumenNoAtribuible(concepto: ConceptoReporteRevision): ResumenConceptoAfiliado {
    return {
      numeroConcepto: concepto.numeroConcepto,
      concepto: concepto.concepto,
      procedencia: 'NO_ATRIBUIBLE',
      estado: 'NO_ATRIBUIBLE',
      motivoNoDisponible: 'Ajuste administrativo agregado; no se reparte entre afiliados.',
      afiliadosConImporte: 0,
      sumaDetalle: null,
      coincideConRevisa: null
    };
  }

  private coincide(sumaDetalle: ImportesAfiliado, concepto: ConceptoReporteRevision): boolean {
    const revisa: Record<string, number> = {
      cair: concepto.cair,
      fra: concepto.fra,
      fre: concepto.fre,
      fh: concepto.fh,
      fv: concepto.fv,
      faa: concepto.faa,
      fae: concepto.fae,
      fat: concepto.fat,
      fai: concepto.fai
    };
    return FONDOS_COMPARACION.every((fondo) => Math.abs(sumaDetalle[fondo] - redondear(revisa[fondo])) <= 0.01);
  }

  private async nombresDesdePersonal(
    internos: number[],
    scope: { org0: string; org1: string }
  ): Promise<Map<number, { nombre: string | null; rfc: string | null }>> {
    const resultado = new Map<number, { nombre: string | null; rfc: string | null }>();
    const LOTE = 400;
    for (let inicio = 0; inicio < internos.length; inicio += LOTE) {
      const lote = internos.slice(inicio, inicio + LOTE);
      const placeholders = lote.map(() => '?').join(', ');
      const rows = await executeSafeQuery(
        `SELECT INTERNO, RFC,
           TRIM(COALESCE(APELLIDO_PATERNO, '') || ' ' || COALESCE(APELLIDO_MATERNO, '') || ' ' || COALESCE(NOMBRE, '')) AS NOMBRE_COMPLETO
         FROM PERSONAL WHERE INTERNO IN (${placeholders})`,
        lote,
        FIREBIRD_TIMEOUTS.BATCH_OPERATION,
        scope,
      );
      for (const row of rows as Array<Record<string, unknown>>) {
        const interno = Number(campo(row, 'INTERNO'));
        if (!Number.isFinite(interno)) continue;
        resultado.set(interno, {
          nombre: texto(row, 'NOMBRE_COMPLETO'),
          rfc: texto(row, 'RFC')
        });
      }
    }
    return resultado;
  }

  private async snapshot(parametros: ParametrosReporteRevision): Promise<DetalleConcepto> {
    const detalle = nuevoDetalle();
    const revision = await this.mssqlPool.request()
      .input('org0', parametros.org0)
      .input('org1', parametros.org1)
      .input('org2', parametros.org2)
      .input('org3', parametros.org3)
      .input('periodo', parametros.periodo)
      .query(`
        SELECT TOP (1) CONVERT(VARCHAR(30), r.LiquidacionSnapshotId) AS LiquidacionSnapshotId,
          s.VersionEsquema
        FROM conciliacion.Revision r
        INNER JOIN reportes.catalogoRevision c ON c.idcatalogoRevision = r.IdCatalogoRevision
        LEFT JOIN liquidacion.QnaSnapshot s ON s.LiquidacionSnapshotId = r.LiquidacionSnapshotId
        WHERE r.Organica0 = @org0 AND r.Organica1 = @org1
          AND r.Organica2 = @org2 AND r.Organica3 = @org3
          AND r.Periodo = @periodo AND c.numeroConcepto = 2 AND c.activo = 1 AND r.Estatus = 'A'
        ORDER BY r.IdRevision DESC;
      `);
    const snapshotId = revision.recordset[0]?.LiquidacionSnapshotId;
    if (!snapshotId) {
      detalle.advertencias.push('REVISA no conserva un snapshot vinculado para el concepto 2.');
      return detalle;
    }
    const version = Number(revision.recordset[0]?.VersionEsquema ?? 0);
    const cairColumn = version >= 5 ? 'CAIRFondoD6' : 'CAIRD6';

    const rows = await this.mssqlPool.request()
      .input('id', snapshotId)
      .query(`
        SELECT Interno, Nombre, Rfc,
          ${cairColumn} AS CAIR,
          FRAD6 AS FRA, FRED6 AS FRE,
          FHD6 AS FH, FVD6 AS FV,
          FAAD6 AS FAA, FAED6 AS FAE,
          FATD6 AS FAT, FAID6 AS FAI
        FROM liquidacion.QnaSnapshotDetalle
        WHERE LiquidacionSnapshotId = @id
        ORDER BY Orden;
      `);
    if (rows.recordset.length === 0) {
      detalle.advertencias.push(
        `El snapshot vinculado (${snapshotId}) no conserva detalle por afiliado.`
      );
    }
    for (const row of rows.recordset as Array<Record<string, unknown>>) {
      detalle.filas.push({
        interno: Number(row.Interno),
        nombre: row.Nombre === null ? null : String(row.Nombre).trim(),
        rfc: row.Rfc === null ? null : String(row.Rfc).trim(),
        componentes: {
          cair: Number(row.CAIR), fra: Number(row.FRA), fre: Number(row.FRE),
          fh: Number(row.FH), fv: Number(row.FV), faa: Number(row.FAA),
          fae: Number(row.FAE), fat: Number(row.FAT), fai: Number(row.FAI)
        }
      });
    }
    return detalle;
  }

  private async altasBajas(
    parametros: ParametrosReporteRevision,
    movimiento: 'AL' | 'BA' | 'LB',
    scope: { org0: string; org1: string }
  ): Promise<DetalleConcepto> {
    const detalle = nuevoDetalle();
    const rows = await executeSafeQuery(
      `SELECT INTERNO, RFC, NOMBRES, CVE_MOVIMIENTO,
         SARE, FRA, FRE, FH, FV, FAA, FAE, FAT, FAI
       FROM AP_G_FONDOS_ALTBAJ(?, ?, ?)
       WHERE CVE_MOVIMIENTO = ?`,
      [parametros.org0, parametros.org1, parametros.periodo, movimiento],
      FIREBIRD_TIMEOUTS.BATCH_OPERATION,
      scope,
    );
    for (const row of rows as Array<Record<string, unknown>>) {
      detalle.filas.push({
        interno: Number(campo(row, 'INTERNO')),
        nombre: texto(row, 'NOMBRES'),
        rfc: texto(row, 'RFC'),
        componentes: {
          cair: numero(row, 'SARE'), fra: numero(row, 'FRA'), fre: numero(row, 'FRE'),
          fh: numero(row, 'FH'), fv: numero(row, 'FV'), faa: numero(row, 'FAA'),
          fae: numero(row, 'FAE'), fat: numero(row, 'FAT'), fai: numero(row, 'FAI')
        }
      });
    }
    return detalle;
  }

  private async traspasos(
    parametros: ParametrosReporteRevision,
    scope: { org0: string; org1: string }
  ): Promise<DetalleConcepto> {
    const detalle = nuevoDetalle();
    const periodoConsulta = this.periodoPar(parametros.periodo);
    const rows = await executeSafeQuery(
      `SELECT INTERNO, RFC, NOMBRES, TIPO_T_R_B, ACTIVO,
         SARE, FRA, FRE, FHE, FVE, FAA, FAE, FAT, FAI
       FROM AP_G_FONDOS_REINGRESO_ORD(?)
       WHERE TRIM(TIPO_T_R_B) = ?
         AND TRIM(ACTIVO) <> ?
         AND HORG0 = ? AND HORG1 = ? AND HORG2 = ? AND HORG3 = ?`,
      [periodoConsulta, 'TRASPASO', 'X', parametros.org0, parametros.org1, parametros.org2, parametros.org3],
      FIREBIRD_TIMEOUTS.BATCH_OPERATION,
      scope,
    );
    for (const row of rows as Array<Record<string, unknown>>) {
      detalle.filas.push({
        interno: Number(campo(row, 'INTERNO')),
        nombre: texto(row, 'NOMBRES'),
        rfc: texto(row, 'RFC'),
        componentes: {
          cair: numero(row, 'SARE'), fra: numero(row, 'FRA'), fre: numero(row, 'FRE'),
          fh: numero(row, 'FHE'), fv: numero(row, 'FVE'), faa: numero(row, 'FAA'),
          fae: numero(row, 'FAE'), fat: numero(row, 'FAT'), fai: numero(row, 'FAI')
        }
      });
    }
    return detalle;
  }

  private async fondosIniciales(
    parametros: ParametrosReporteRevision,
    tipos: string[],
    scope: { org0: string; org1: string }
  ): Promise<DetalleConcepto> {
    const detalle = nuevoDetalle();
    const placeholders = tipos.map(() => '?').join(', ');
    const rows = await executeSafeQuery(
      `SELECT INTERNO, RFC, CAIR, FRA, FRE, FH, FV, FAA, FAE, FAI,
         COALESCE(FAA, 0) + COALESCE(FAE, 0) AS FAT
       FROM FONDOS_INICIALES_IND
       WHERE ORG0 = ? AND ORG1 = ? AND PERIODO = ?
         AND TIPO_FONDO IN (${placeholders})`,
      [parametros.org0, parametros.org1, parametros.periodo, ...tipos],
      FIREBIRD_TIMEOUTS.BATCH_OPERATION,
      scope,
    );
    for (const row of rows as Array<Record<string, unknown>>) {
      detalle.filas.push({
        interno: Number(campo(row, 'INTERNO')),
        nombre: null,
        rfc: texto(row, 'RFC'),
        componentes: {
          cair: numero(row, 'CAIR'), fra: numero(row, 'FRA'), fre: numero(row, 'FRE'),
          fh: numero(row, 'FH'), fv: numero(row, 'FV'), faa: numero(row, 'FAA'),
          fae: numero(row, 'FAE'), fat: numero(row, 'FAT'), fai: numero(row, 'FAI')
        }
      });
    }
    return detalle;
  }

  private async rendimientos(
    parametros: ParametrosReporteRevision,
    movimiento: 'B' | 'E',
    estatus: 'A' | 'L',
    scope: { org0: string; org1: string }
  ): Promise<DetalleConcepto> {
    const detalle = nuevoDetalle();
    const anio = String(2000 + Number(parametros.periodo.slice(2, 4)) - 1);
    const rows = await executeSafeQuery(
      `SELECT INTERNO, RENDIMIENTO
       FROM RENDIMIENTOS_ANUALES
       WHERE TIPO_MOVIMIENTO = ? AND ANO = ?
         AND STATUS_ORG_PERS = ? AND ORG0 = ? AND ORG1 = ?`,
      [movimiento, anio, estatus, parametros.org0, parametros.org1],
      FIREBIRD_TIMEOUTS.BATCH_OPERATION,
      scope,
    );
    for (const row of rows as Array<Record<string, unknown>>) {
      detalle.filas.push({
        interno: Number(campo(row, 'INTERNO')),
        nombre: null,
        rfc: null,
        componentes: { fai: numero(row, 'RENDIMIENTO') }
      });
    }
    return detalle;
  }

  private async estadosDesdeOrgPersonal(
    internos: number[],
    scope: { org0: string; org1: string }
  ): Promise<Map<number, string>> {
    const resultado = new Map<number, string>();
    const LOTE = 400;
    for (let inicio = 0; inicio < internos.length; inicio += LOTE) {
      const lote = internos.slice(inicio, inicio + LOTE);
      const placeholders = lote.map(() => '?').join(', ');
      const rows = await executeSafeQuery(
        `SELECT INTERNO, ACTIVO, FECHA_MOV_ALT FROM ORG_PERSONAL
         WHERE INTERNO IN (${placeholders}) AND CLAVE_ORGANICA_0 = ? AND CLAVE_ORGANICA_1 = ?
         ORDER BY INTERNO, FECHA_MOV_ALT DESC`,
        [...lote, scope.org0, scope.org1],
        FIREBIRD_TIMEOUTS.BATCH_OPERATION,
        scope,
      );
      for (const row of rows as Array<Record<string, unknown>>) {
        const interno = Number(campo(row, 'INTERNO'));
        if (!Number.isFinite(interno) || resultado.has(interno)) continue;
        const activo = texto(row, 'ACTIVO');
        if (activo) resultado.set(interno, activo);
      }
    }
    return resultado;
  }

  private async saldoFondo(
    org0: string,
    org1: string,
    periodo: string,
    scope: { org0: string; org1: string }
  ): Promise<DetalleConcepto> {
    const detalle = nuevoDetalle();
    const rows = await executeSafeQuery(
      `SELECT INTERNO, RFC, NOMBRE, STATUS,
         SSARE, SFRA, SFRE, SFHE, SFVE, SFAA, SFAE, SFAT, SFAI
       FROM AP_G_SALDO_FONDO(?, ?, ?)`,
      [org0, org1, periodo],
      FIREBIRD_TIMEOUTS.BATCH_OPERATION,
      scope,
    );
    for (const row of rows as Array<Record<string, unknown>>) {
      detalle.filas.push({
        interno: Number(campo(row, 'INTERNO')),
        nombre: texto(row, 'NOMBRE'),
        rfc: texto(row, 'RFC'),
        estado: texto(row, 'STATUS'),
        componentes: {
          cair: numero(row, 'SSARE'), fra: numero(row, 'SFRA'), fre: numero(row, 'SFRE'),
          fh: numero(row, 'SFHE'), fv: numero(row, 'SFVE'), faa: numero(row, 'SFAA'),
          fae: numero(row, 'SFAE'), fat: numero(row, 'SFAT'), fai: numero(row, 'SFAI')
        }
      });
    }
    return detalle;
  }

  private periodoAnterior(periodo: string): string {
    const quincena = Number(periodo.slice(0, 2));
    const anio = 2000 + Number(periodo.slice(2, 4));
    const anterior = quincena === 1 ? 24 : quincena - 1;
    const anioAnterior = quincena === 1 ? anio - 1 : anio;
    return `${String(anterior).padStart(2, '0')}${String(anioAnterior).slice(-2)}`;
  }

  private periodoPar(periodo: string): string {
    const quincena = Number(periodo.slice(0, 2));
    if (quincena % 2 === 0) return periodo;
    return `${String(quincena + 1).padStart(2, '0')}${periodo.slice(2)}`;
  }
}
