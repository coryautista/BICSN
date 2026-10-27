import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';

export const ORG = { org0: '04', org1: 'B2', org2: '01', org3: '01' } as const;
export const VIGENCIA = '2026-01-01';
export const SOURCE_HASH = '9B199DBCD978B439449987FCAA8E141F5D3F7EE93C5ED58A8C97AEF369CE6291';
export type Category = {
  categoria: string;
  nombre: string;
  sueldo: string;
  compensacion: string;
  ayudas: string;
  ingreso: string;
  baseConfianza: 'B' | 'C';
  porcentaje: string;
  diasAguinaldo: number;
  diasAguinaldoSindicalizado: number | null;
};
export type Person = {
  row: number;
  noEmpleado: string;
  nombre: string;
  apellidoPaterno: string;
  apellidoMaterno: string;
  sexo: 'H' | 'M';
  curp: string;
  rfc: string;
  numeroSeguroSocial: string;
  calle: string;
  numeroExterior: string;
  colonia: string;
  codigoPostal: number;
  municipio: string;
  localidad: string;
  estado: string;
  categoria: string;
  quinquenioMensual: string;
};
export type Source = {
  fileHash: string;
  categoryHash: string;
  assignmentHash: string;
  sourceVigencia: string;
  cutoff: string;
  categories: Category[];
  people: Person[];
  nssLengths: Record<string, number>;
  confidenceAt60: number;
};
const norm = (v: unknown) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
const id = (v: unknown) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
const value = (cell: ExcelJS.Cell): unknown => {
  const raw = cell.value;
  return raw && typeof raw === 'object' && !(raw instanceof Date) && 'result' in raw ? raw.result : raw;
};
const number = (cell: ExcelJS.Cell): number => {
  const v = value(cell);
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`NUMERO_INVALIDO:${cell.address}`);
  return v;
};
const money = (cell: ExcelJS.Cell): number => {
  const v = value(cell);
  if (v === null || v === undefined || v === '' || v === '-') return 0;
  return number(cell);
};
const date = (cell: ExcelJS.Cell): string => {
  const v = cell.value;
  if (!(v instanceof Date) || Number.isNaN(v.getTime())) throw new Error(`FECHA_INVALIDA:${cell.address}`);
  return v.toISOString().slice(0, 10);
};
const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex').toUpperCase();
const equal = (a: number, b: number) => Math.abs(a - b) <= Number.EPSILON * 64 * Math.max(1, Math.abs(a), Math.abs(b));
const decimal = (v: number, precision: number, scale: number, cell: string) => {
  const text = String(v);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match || match[1].length > precision - scale || (match[2]?.length ?? 0) > scale) {
    throw new Error(`DECIMAL_NO_REPRESENTABLE:${cell}`);
  }
  return text;
};

export async function parseAmovea(path: string): Promise<Source> {
  const bytes = await readFile(path);
  const fileHash = sha(bytes);
  if (fileHash !== SOURCE_HASH) throw new Error('FUENTE_AMOVEA_HASH_NO_COINCIDE');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  const tab = book.getWorksheet('TABULADOR');
  const base = book.getWorksheet('BASE INFORMACIÓN');
  if (!tab || !base) throw new Error('HOJAS_REQUERIDAS_FALTANTES');
  if (
    norm(value(tab.getCell('B6'))) !== 'AGENCIA DE MOVILIDAD DEL ESTADO DE AGUASCALIENTES' ||
    norm(value(base.getCell('B7'))) !== 'AMOVEA'
  )
    throw new Error('ENTIDAD_FUENTE_INVALIDA');
  const sourceVigencia = date(tab.getCell('B5'));
  const cutoff = date(base.getCell('B6'));
  if (sourceVigencia !== '2026-08-01' || cutoff !== '2026-10-12') throw new Error('FECHAS_FUENTE_INVALIDAS');
  for (const col of ['B', 'C', 'D']) if (number(tab.getCell(`${col}8`)) !== 40) throw new Error('AGUINALDO_INVALIDO');

  const categories: Category[] = [];
  const map = new Map<string, Category>();
  for (let r = 12; r <= tab.actualRowCount; r++) {
    const categoria = norm(value(tab.getCell(r, 1)));
    if (!categoria) continue;
    const nombre = String(value(tab.getCell(r, 2)) ?? '').trim();
    if (!nombre) throw new Error(`NOMBRE_CATEGORIA_FALTANTE:${r}`);
    const sueldo = number(tab.getCell(r, 3));
    const compensacion = money(tab.getCell(r, 4));
    const ayudas = money(tab.getCell(r, 5));
    const ingreso = number(tab.getCell(r, 6));
    const cotizacion = number(tab.getCell(r, 10));
    const porcentaje = number(tab.getCell(r, 8));
    const relation = norm(value(tab.getCell(r, 7)));
    if (relation !== 'BASE' && relation !== 'CONFIANZA') throw new Error(`RELACION_INVALIDA:${r}`);
    if (
      porcentaje < 0 ||
      porcentaje > 100 ||
      !equal(sueldo + compensacion + ayudas, ingreso) ||
      !equal((ingreso * porcentaje) / 100, cotizacion)
    )
      throw new Error(`TABULADOR_NO_CONCILIA:${r}`);
    const row: Category = {
      categoria,
      nombre,
      sueldo: decimal(sueldo, 38, 15, `C${r}`),
      compensacion: String(compensacion),
      ayudas: String(ayudas),
      ingreso: decimal(ingreso, 38, 15, `F${r}`),
      baseConfianza: relation === 'BASE' ? 'B' : 'C',
      porcentaje: decimal(porcentaje, 18, 15, `H${r}`),
      diasAguinaldo: 40,
      diasAguinaldoSindicalizado: relation === 'BASE' ? 40 : null,
    };
    if (map.has(categoria)) throw new Error(`CATEGORIA_DUPLICADA:${categoria}`);
    map.set(categoria, row);
    categories.push(row);
  }
  if (categories.length !== 25) throw new Error(`CATEGORIAS_ESPERADAS_25:${categories.length}`);

  const people: Person[] = [];
  const curps = new Set<string>();
  const rfcs = new Set<string>();
  const nssLengths: Record<string, number> = {};
  for (let r = 12; r <= base.actualRowCount; r++) {
    const curp = id(value(base.getCell(r, 6)));
    const rfc = id(value(base.getCell(r, 7)));
    const categoria = norm(value(base.getCell(r, 18)));
    if (!curp && !rfc && !categoria) continue;
    const nss = id(value(base.getCell(r, 10)));
    const postal = number(base.getCell(r, 14));
    const quinquenio = number(base.getCell(r, 19));
    const sexo = norm(value(base.getCell(r, 5)));
    if (
      curp.length !== 18 ||
      rfc.length !== 13 ||
      curps.has(curp) ||
      rfcs.has(rfc) ||
      !/^\d{5}$/.test(String(postal)) ||
      quinquenio < 0 ||
      !map.has(categoria) ||
      !['F', 'M', 'H'].includes(sexo)
    )
      throw new Error(`PERSONA_INVALIDA_O_DUPLICADA:FILA_${r}`);
    // Siete NSS contienen el carácter literal ´ (U+00B4). Se preserva el valor de la fuente.
    if (!nss || !/^´?\d{10,11}$/.test(nss)) throw new Error(`NSS_INVALIDO:FILA_${r}`);
    curps.add(curp);
    rfcs.add(rfc);
    nssLengths[nss.length] = (nssLengths[nss.length] ?? 0) + 1;
    const required = (column: number) => {
      const v = String(value(base.getCell(r, column)) ?? '').trim();
      if (!v) throw new Error(`CAMPO_REQUERIDO:FILA_${r}:COLUMNA_${column}`);
      return v;
    };
    people.push({
      row: r,
      noEmpleado: required(1),
      nombre: required(2),
      apellidoPaterno: required(3),
      apellidoMaterno: required(4),
      sexo: sexo === 'H' ? 'H' : 'M',
      curp,
      rfc,
      numeroSeguroSocial: nss,
      calle: required(11),
      numeroExterior: required(12),
      colonia: required(13),
      codigoPostal: postal,
      municipio: required(15),
      localidad: required(16),
      estado: required(17),
      categoria,
      quinquenioMensual: decimal(quinquenio, 38, 15, `S${r}`),
    });
  }
  if (people.length !== 110) throw new Error(`AFILIADOS_ESPERADOS_110:${people.length}`);
  const categoryHash = sha(
    JSON.stringify(
      [...categories]
        .sort((a, b) => a.categoria.localeCompare(b.categoria, 'es'))
        .map((x) => [
          x.categoria,
          x.nombre,
          x.sueldo,
          x.compensacion,
          x.ayudas,
          x.ingreso,
          x.baseConfianza,
          x.porcentaje,
          x.diasAguinaldo,
          x.diasAguinaldoSindicalizado,
        ]),
    ),
  );
  const assignmentHash = sha(
    JSON.stringify(
      [...people]
        .sort((a, b) => `${a.rfc}|${a.curp}|${a.categoria}`.localeCompare(`${b.rfc}|${b.curp}|${b.categoria}`))
        .map((x) => [x.rfc, x.curp, x.categoria, map.get(x.categoria)!.baseConfianza]),
    ),
  );
  return {
    fileHash,
    categoryHash,
    assignmentHash,
    sourceVigencia,
    cutoff,
    categories,
    people,
    nssLengths,
    confidenceAt60: categories.filter((x) => x.baseConfianza === 'C' && x.porcentaje === '60').length,
  };
}
