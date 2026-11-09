/**
 * Fase 1b: importa de Producción a Calidad los snapshots oficiales de Q18 (1826)
 * y Q19 (1926) con el grafo mínimo necesario para "Revisión por Afiliado":
 *   aportaciones.SnapshotCalculoV2 + Detalle
 *   liquidacion.QnaSnapshot + Total + Fuente + FuenteDetalle + Detalle
 * y enlaza conciliacion.Revision y pagos.LineaCapturaPeriodo a los nuevos IDs.
 *
 * Fuente: script-26-10-26_1-PROD.sql (27-oct-2026), snapshots de producción 6 y 7.
 * Los IDs se generan en Calidad. Sólo INSERT + 2 UPDATE con respaldo previo.
 *
 *   npm run trasplante:calidad:snapshots:1826-1926            (preview)
 *   npm run trasplante:calidad:snapshots:1826-1926:execute    (aplica)
 */
import { createReadStream, openSync, readSync, closeSync } from 'node:fs';
import { createInterface } from 'node:readline';
import mssql from 'mssql';

const SQL_DATABASE = 'SII-ISSSSPEA';
const FIREBIRD_DATABASE = '/db/db/dbQna1426.fdb';
const ORG = { org0: '04', org1: '24', org2: '01', org3: '01' };
const PERIODOS = ['1826', '1926'];
const SNAPSHOTS_PROD = [6, 7];
const ARCHIVO = process.env.TRASPLANTE_ORIGEN ?? 'C:\\Users\\Cory GTX\\Documents\\script-26-10-26_1-PROD.sql';
const SUFIJO_RESPALDO = process.env.TRASPLANTE_SUFIJO ?? '20261106';

const execute = process.argv.includes('--execute');
const confirm = process.argv.find((a) => a.startsWith('--confirm-quality='))?.split('=')[1];
if (execute && confirm !== SQL_DATABASE) {
  console.error(`CONFIRMACION_REQUERIDA: --confirm-quality=${SQL_DATABASE}`);
  process.exit(1);
}

process.env.SQLSERVER_DB = SQL_DATABASE;
process.env.FIREBIRD_DATABASE = FIREBIRD_DATABASE;
const { assertDatabaseEnvironment } = await import('../src/config/databaseEnvironments.js');
assertDatabaseEnvironment('CALIDAD', SQL_DATABASE, FIREBIRD_DATABASE);
const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');

type Valor = string | number | boolean | null | Buffer;
interface Fila { tabla: string; columnas: string[]; valores: Valor[]; }
interface Columna { tipo: string; nullable: boolean; identidad: boolean; }

const TABLAS = [
  'aportaciones.FormulaCalculoVersion',
  'aportaciones.SnapshotCalculoV2',
  'aportaciones.SnapshotCalculoV2Detalle',
  'liquidacion.QnaSnapshot',
  'liquidacion.QnaSnapshotTotal',
  'liquidacion.QnaSnapshotDetalle',
  'liquidacion.QnaSnapshotFuente',
  'liquidacion.QnaSnapshotFuenteDetalle',
  'conciliacion.Revision',
];

function dividirNivelSuperior(texto: string): string[] {
  const partes: string[] = [];
  let actual = '';
  let profundidad = 0;
  let enCadena = false;
  for (let i = 0; i < texto.length; i += 1) {
    const c = texto[i];
    if (enCadena) {
      actual += c;
      if (c === "'") {
        if (texto[i + 1] === "'") { actual += "'"; i += 1; }
        else enCadena = false;
      }
      continue;
    }
    if (c === "'") { enCadena = true; actual += c; }
    else if (c === '(') { profundidad += 1; actual += c; }
    else if (c === ')') { profundidad -= 1; actual += c; }
    else if (c === ',' && profundidad === 0) { partes.push(actual.trim()); actual = ''; }
    else actual += c;
  }
  if (actual.trim() !== '') partes.push(actual.trim());
  return partes;
}

function parsearToken(tokenOriginal: string): Valor {
  const token = tokenOriginal.trim();
  if (token.toUpperCase() === 'NULL') return null;
  if (/^N?'/.test(token)) {
    const contenido = token.startsWith("N'") ? token.slice(2, -1) : token.slice(1, -1);
    return contenido.replace(/''/g, "'");
  }
  const cast = /^CAST\((.*) AS [A-Za-z0-9]+(\(\d+(,\s*\d+)?\))?\)$/is.exec(token);
  if (cast) return parsearToken(cast[1]);
  if (/^0x[0-9A-Fa-f]*$/.test(token)) return Buffer.from(token.slice(2), 'hex');
  if (/^-?\d+(\.\d+)?$/.test(token)) return Number(token);
  return token;
}

function v(fila: Fila, columna: string): Valor | undefined {
  const idx = fila.columnas.findIndex((c) => c.toLowerCase() === columna.toLowerCase());
  return idx < 0 ? undefined : fila.valores[idx];
}
const n = (fila: Fila, columna: string): number => Number(v(fila, columna) ?? 0);

function detectarCodificacion(ruta: string): BufferEncoding {
  const fd = openSync(ruta, 'r');
  const buf = Buffer.alloc(3);
  const leidos = readSync(fd, buf, 0, 3, 0);
  closeSync(fd);
  if (leidos >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return 'utf16le';
  if (leidos >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return 'utf8';
  return 'latin1';
}

async function leerFilas(ruta: string): Promise<Map<string, Fila[]>> {
  const objetivo = new Set(TABLAS);
  const salida = new Map<string, Fila[]>();
  const patron = /^INSERT\s+(?:INTO\s+)?\[([^\]]+)\]\.\[([^\]]+)\]\s*\(([^)]*)\)\s*VALUES\s*\((.*)\);?\s*$/i;
  const codificacion = detectarCodificacion(ruta);
  console.log(`[parseo] codificación=${codificacion}`);
  const lector = createInterface({ input: createReadStream(ruta, { encoding: codificacion }), crlfDelay: Infinity });
  for await (const lineaOriginal of lector) {
    const linea = lineaOriginal.charCodeAt(0) === 0xfeff ? lineaOriginal.slice(1) : lineaOriginal;
    if (!linea.startsWith('INSERT')) continue;
    const m = patron.exec(linea);
    if (!m) continue;
    const tabla = `${m[1]}.${m[2]}`;
    if (!objetivo.has(tabla)) continue;
    const columnas = m[3].split(',').map((c) => c.trim().replace(/^\[|\]$/g, ''));
    salida.set(tabla, salida.get(tabla) ?? []);
    salida.get(tabla)!.push({ tabla, columnas, valores: dividirNivelSuperior(m[4]).map(parsearToken) });
  }
  return salida;
}

async function esquema(pool: mssql.ConnectionPool, tabla: string): Promise<Map<string, Columna>> {
  const [s, t] = tabla.split('.');
  const r = await pool.request()
    .input('s', mssql.NVarChar(128), s)
    .input('t', mssql.NVarChar(128), t)
    .query(`
      SELECT c.name, ty.name AS tipo, c.is_nullable, c.is_identity
      FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
      JOIN sys.columns c ON c.object_id=t.object_id
      JOIN sys.types ty ON ty.user_type_id=c.user_type_id
      WHERE s.name=@s AND t.name=@t ORDER BY c.column_id;`);
  const cols = new Map<string, Columna>();
  for (const f of r.recordset) {
    cols.set(String(f.name), { tipo: String(f.tipo), nullable: Boolean(f.is_nullable), identidad: Boolean(f.is_identity) });
  }
  return cols;
}

function enlazar(request: mssql.Request, nombre: string, val: Valor, tipo: string): void {
  if (val === null || val === undefined) { request.input(nombre, mssql.NVarChar, null); return; }
  switch (tipo.toLowerCase()) {
    case 'bigint': request.input(nombre, mssql.BigInt, val); return;
    case 'int': request.input(nombre, mssql.Int, val); return;
    case 'smallint': request.input(nombre, mssql.SmallInt, val); return;
    case 'tinyint': request.input(nombre, mssql.TinyInt, val); return;
    case 'bit': request.input(nombre, mssql.Bit, val === true || val === 1 || val === '1'); return;
    case 'decimal':
    case 'numeric': request.input(nombre, mssql.Decimal(19, 6), val); return;
    case 'date': request.input(nombre, mssql.Date, val); return;
    case 'datetime2':
    case 'datetime': request.input(nombre, mssql.DateTime2, val); return;
    case 'uniqueidentifier': request.input(nombre, mssql.UniqueIdentifier, val); return;
    case 'varbinary':
    case 'binary':
    case 'timestamp': request.input(nombre, mssql.VarBinary, val); return;
    default: request.input(nombre, mssql.NVarChar(mssql.MAX), String(val));
  }
}

function columnasInsertables(fila: Fila, destino: Map<string, Columna>): string[] {
  return fila.columnas.filter((c) => {
    const d = destino.get(c);
    return d && !d.identidad && d.tipo.toLowerCase() !== 'timestamp';
  });
}

async function insertarConSalida(
  pool: mssql.ConnectionPool,
  tabla: string,
  fila: Fila,
  destino: Map<string, Columna>,
  columnaSalida: string,
  transformar?: (c: string, val: Valor) => Valor,
): Promise<number> {
  const [s, t] = tabla.split('.');
  const columnas = columnasInsertables(fila, destino);
  const request = pool.request();
  columnas.forEach((c, i) => {
    const original = v(fila, c) ?? null;
    enlazar(request, `p${i}`, transformar ? transformar(c, original) : original, destino.get(c)!.tipo);
  });
  const r = await request.query(
    `INSERT INTO [${s}].[${t}] (${columnas.map((c) => `[${c}]`).join(',')})
     OUTPUT INSERTED.[${columnaSalida}] AS id
     VALUES (${columnas.map((_, i) => `@p${i}`).join(',')});`);
  return Number(r.recordset[0].id);
}

async function insertar(
  pool: mssql.ConnectionPool,
  tabla: string,
  fila: Fila,
  destino: Map<string, Columna>,
  transformar?: (c: string, val: Valor) => Valor,
): Promise<void> {
  const [s, t] = tabla.split('.');
  const columnas = columnasInsertables(fila, destino);
  if (columnas.length === 0) return;
  const request = pool.request();
  columnas.forEach((c, i) => {
    const original = v(fila, c) ?? null;
    enlazar(request, `p${i}`, transformar ? transformar(c, original) : original, destino.get(c)!.tipo);
  });
  await request.query(
    `INSERT INTO [${s}].[${t}] (${columnas.map((c) => `[${c}]`).join(',')}) VALUES (${columnas
      .map((_, i) => `@p${i}`).join(',')});`);
}

async function main(): Promise<void> {
  console.log(`[inicio] modo=${execute ? 'APPLY' : 'PREVIEW'} snapshots prod=${SNAPSHOTS_PROD.join(',')}`);
  const filas = await leerFilas(ARCHIVO);

  const snapshotsProd = (filas.get('liquidacion.QnaSnapshot') ?? []).filter((f) => SNAPSHOTS_PROD.includes(n(f, 'LiquidacionSnapshotId')));
  if (snapshotsProd.length !== SNAPSHOTS_PROD.length) {
    console.error(`[error] snapshots esperados=${SNAPSHOTS_PROD.join(',')} encontrados=${snapshotsProd.map((f) => n(f, 'LiquidacionSnapshotId')).join(',')}`);
    process.exit(1);
  }
  const calculoIdsProd = snapshotsProd.map((f) => n(f, 'SnapshotCalculoV2Id')).filter((x) => x > 0);
  console.log(`[fuente] snapshots=${snapshotsProd.map((f) => `${n(f, 'LiquidacionSnapshotId')}:${n(f, 'Periodo')}`).join(', ')} calculoV2=${calculoIdsProd.join(',')}`);

  const calculo = (filas.get('aportaciones.SnapshotCalculoV2') ?? []).filter((f) => calculoIdsProd.includes(n(f, 'SnapshotId')));
  const calculoDetalle = (filas.get('aportaciones.SnapshotCalculoV2Detalle') ?? []).filter((f) => calculoIdsProd.includes(n(f, 'SnapshotId')));
  const totales = (filas.get('liquidacion.QnaSnapshotTotal') ?? []).filter((f) => SNAPSHOTS_PROD.includes(n(f, 'LiquidacionSnapshotId')));
  const detalles = (filas.get('liquidacion.QnaSnapshotDetalle') ?? []).filter((f) => SNAPSHOTS_PROD.includes(n(f, 'LiquidacionSnapshotId')));
  const fuentes = (filas.get('liquidacion.QnaSnapshotFuente') ?? []).filter((f) => SNAPSHOTS_PROD.includes(n(f, 'LiquidacionSnapshotId')));
  const fuenteDetalle = (filas.get('liquidacion.QnaSnapshotFuenteDetalle') ?? []).filter((f) => SNAPSHOTS_PROD.includes(n(f, 'LiquidacionSnapshotId')));
  const formulaProd = filas.get('aportaciones.FormulaCalculoVersion') ?? [];

  console.log(`[preview] SnapshotCalculoV2=${calculo.length} DetalleCalculoV2=${calculoDetalle.length} Totales=${totales.length} Detalles=${detalles.length} Fuentes=${fuentes.length} FuenteDetalle=${fuenteDetalle.length} FormulaVersion=${formulaProd.length}`);
  for (const s of snapshotsProd) {
    const id = n(s, 'LiquidacionSnapshotId');
    console.log(`[preview] snapshot prod ${id}: periodo=${v(s, 'Periodo')} versionEsquema=${v(s, 'VersionEsquema')} estado=${v(s, 'Estado')} detalle=${detalles.filter((d) => n(d, 'LiquidacionSnapshotId') === id).length}`);
  }

  const pool = await connectDatabase();
  try {
    const esq = new Map<string, Map<string, Columna>>();
    for (const t of TABLAS) esq.set(t, await esquema(pool, t));

    const existentes = await pool.request().query(`
      SELECT LiquidacionSnapshotId, Periodo FROM liquidacion.QnaSnapshot
      WHERE Organica0='04' AND Organica1='24' AND Anio=2026 AND Quincena IN (18,19);`);
    if (existentes.recordset.length > 0) {
      console.error(`[error] Calidad ya tiene snapshots para 1826/1926: ${JSON.stringify(existentes.recordset)}; aborta.`);
      process.exit(1);
    }

    const formulaCalidad = await pool.request().query(
      'SELECT FormulaCalculoVersionId, ClaveFormula, AnioVigencia, NumeroVersion FROM aportaciones.FormulaCalculoVersion;');
    const mapaFormula = new Map<string, number>();
    for (const r of formulaCalidad.recordset) {
      mapaFormula.set(`${r.ClaveFormula}|${r.AnioVigencia}|${r.NumeroVersion}`, Number(r.FormulaCalculoVersionId));
    }

    if (!execute) {
      console.log('[preview] sin cambios. Ejecuta con --execute --confirm-quality=SII-ISSSSPEA');
      return;
    }

    const baks = [
      `dbo.BAK_RevisionSnapLink_${SUFIJO_RESPALDO}`,
      `dbo.BAK_LineaSnapLink_${SUFIJO_RESPALDO}`,
    ];
    for (const b of baks) {
      const r = await pool.request().input('n', b).query("SELECT OBJECT_ID(@n,'U') AS id;");
      if (r.recordset[0].id !== null) { console.error(`[error] ya existe ${b}; aborta.`); process.exit(1); }
    }

    const tx = new mssql.Transaction(pool);
    await tx.begin();
    try {
      await new mssql.Request(tx).query(`
        SELECT * INTO ${baks[0]} FROM conciliacion.Revision
          WHERE Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01' AND Periodo IN ('1826','1926');
        SELECT * INTO ${baks[1]} FROM pagos.LineaCapturaPeriodo
          WHERE Org0='04' AND Org1='24' AND Periodo IN ('1826','1926');
      `);

      const poolTx = { request: () => new mssql.Request(tx) } as unknown as mssql.ConnectionPool;

      const mapCalculo = new Map<number, number>();
      for (const f of calculo) {
        const viejo = n(f, 'SnapshotId');
        const nuevo = await insertarConSalida(poolTx, 'aportaciones.SnapshotCalculoV2', f, esq.get('aportaciones.SnapshotCalculoV2')!, 'SnapshotId', (c, val) => {
          if (c.toLowerCase() === 'formulacalculoversionid') {
            const row = formulaProd.find((x) => n(x, 'FormulaCalculoVersionId') === Number(val));
            if (!row) return null;
            return mapaFormula.get(`${String(v(row, 'ClaveFormula'))}|${Number(v(row, 'AnioVigencia'))}|${Number(v(row, 'NumeroVersion'))}`) ?? null;
          }
          return val;
        });
        mapCalculo.set(viejo, nuevo);
      }

      const mapDetalleCalculo = new Map<number, number>();
      for (const f of calculoDetalle) {
        const viejo = n(f, 'SnapshotDetalleId');
        const nuevo = await insertarConSalida(poolTx, 'aportaciones.SnapshotCalculoV2Detalle', f, esq.get('aportaciones.SnapshotCalculoV2Detalle')!, 'SnapshotDetalleId', (c, val) => {
          if (c.toLowerCase() === 'snapshotid') return mapCalculo.get(Number(val))!;
          return val;
        });
        mapDetalleCalculo.set(viejo, nuevo);
      }

      const mapSnapshot = new Map<number, number>();
      for (const f of snapshotsProd) {
        const viejo = n(f, 'LiquidacionSnapshotId');
        const nuevo = await insertarConSalida(poolTx, 'liquidacion.QnaSnapshot', f, esq.get('liquidacion.QnaSnapshot')!, 'LiquidacionSnapshotId', (c, val) => {
          const cl = c.toLowerCase();
          if (cl === 'snapshotcalculov2id') return mapCalculo.get(Number(val)) ?? null;
          if (cl === 'nominacargaid') return null;
          if (cl === 'formulacalculoversionid') {
            const row = formulaProd.find((x) => n(x, 'FormulaCalculoVersionId') === Number(val));
            if (!row) return null;
            return mapaFormula.get(`${String(v(row, 'ClaveFormula'))}|${Number(v(row, 'AnioVigencia'))}|${Number(v(row, 'NumeroVersion'))}`) ?? null;
          }
          return val;
        });
        mapSnapshot.set(viejo, nuevo);
      }

      for (const f of totales) {
        await insertar(poolTx, 'liquidacion.QnaSnapshotTotal', f, esq.get('liquidacion.QnaSnapshotTotal')!, (c, val) =>
          c.toLowerCase() === 'liquidacionsnapshotid' ? mapSnapshot.get(Number(val))! : val);
      }
      for (const f of fuentes) {
        await insertar(poolTx, 'liquidacion.QnaSnapshotFuente', f, esq.get('liquidacion.QnaSnapshotFuente')!, (c, val) =>
          c.toLowerCase() === 'liquidacionsnapshotid' ? mapSnapshot.get(Number(val))! : val);
      }
      for (const f of fuenteDetalle) {
        await insertar(poolTx, 'liquidacion.QnaSnapshotFuenteDetalle', f, esq.get('liquidacion.QnaSnapshotFuenteDetalle')!, (c, val) =>
          c.toLowerCase() === 'liquidacionsnapshotid' ? mapSnapshot.get(Number(val))! : val);
      }
      for (const f of detalles) {
        const viejoDetalleCalculo = Number(v(f, 'SnapshotCalculoV2DetalleId'));
        const nuevoDetalleCalculo = mapDetalleCalculo.get(viejoDetalleCalculo);
        if (!nuevoDetalleCalculo) {
          throw new Error(`SIN_MAPEO_DETALLE_CALCULO: interno=${v(f, 'Interno')} detalle=${viejoDetalleCalculo}`);
        }
        await insertar(poolTx, 'liquidacion.QnaSnapshotDetalle', f, esq.get('liquidacion.QnaSnapshotDetalle')!, (c, val) => {
          const cl = c.toLowerCase();
          if (cl === 'liquidacionsnapshotid') return mapSnapshot.get(Number(val))!;
          if (cl === 'snapshotcalculov2detalleid') return nuevoDetalleCalculo;
          return val;
        });
      }

      for (const periodo of PERIODOS) {
        const prodId = periodo === '1826' ? 6 : 7;
        const nuevoId = mapSnapshot.get(prodId)!;
        await new mssql.Request(tx)
          .input('nuevo', mssql.BigInt, nuevoId)
          .input('viejo', mssql.BigInt, prodId)
          .input('periodo', mssql.Char(4), periodo)
          .query(`
            UPDATE conciliacion.Revision SET LiquidacionSnapshotId=@nuevo
            WHERE Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01'
              AND Periodo=@periodo AND LiquidacionSnapshotId=@viejo;
            UPDATE pagos.LineaCapturaPeriodo SET LiquidacionSnapshotId=@nuevo
            WHERE Org0='04' AND Org1='24' AND Periodo=@periodo;`);
      }

      await tx.commit();
      console.log(`[ok] mapeo snapshots: ${[...mapSnapshot.entries()].map(([a, b]) => `${a}->${b}`).join(', ')}`);
      console.log(`[ok] mapeo calculo: ${[...mapCalculo.entries()].map(([a, b]) => `${a}->${b}`).join(', ')}`);
      console.log(`[ok] detalles calculo importados: ${mapDetalleCalculo.size}`);
      console.log(`[ok] respaldos: ${baks.join(', ')}`);
    } catch (error) {
      try { await tx.rollback(); } catch { /* ignorar */ }
      throw error;
    }

    const verificacion = await pool.request().query(`
      SELECT s.LiquidacionSnapshotId, s.Periodo, s.Quincena, s.VersionEsquema,
        (SELECT COUNT(*) FROM liquidacion.QnaSnapshotDetalle d WHERE d.LiquidacionSnapshotId=s.LiquidacionSnapshotId) AS Detalles,
        (SELECT COUNT(*) FROM liquidacion.QnaSnapshotTotal t WHERE t.LiquidacionSnapshotId=s.LiquidacionSnapshotId) AS Totales
      FROM liquidacion.QnaSnapshot s
      WHERE s.Organica0='04' AND s.Organica1='24' AND s.Anio=2026 AND s.Quincena IN (18,19)
      ORDER BY s.Quincena;`);
    console.log('[verificación]', JSON.stringify(verificacion.recordset));
    console.log('TRASPLANTE_SNAPSHOTS_1826_1926_OK');
  } finally {
    await closeDatabaseConnection();
  }
}

await main();
