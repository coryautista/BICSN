/**
 * Importa el proceso y la transición TERMINADO de Q18/Q19 (Producción → Calidad)
 * para que el listado de Liquidaciones QNA aplicadas muestre 1826 y 1926.
 * Requiere que el snapshot de Calidad ya tenga NominaCargaId enlazado (Fase 1b).
 *
 *   npm run trasplante:calidad:procesos:1826-1926
 *   npm run trasplante:calidad:procesos:1826-1926:execute
 */
import { createReadStream, openSync, readSync, closeSync } from 'node:fs';
import { createInterface } from 'node:readline';
import mssql from 'mssql';

const SQL_DATABASE = 'SII-ISSSSPEA';
const FIREBIRD_DATABASE = '/db/db/dbQna1426.fdb';
const ARCHIVO = process.env.TRASPLANTE_ORIGEN ?? 'C:\\Users\\Cory GTX\\Documents\\script-26-10-26_1-PROD.sql';
const MAPA_SNAPSHOT = new Map<number, number>([[6, 5], [7, 6]]);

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

function dividir(texto: string): string[] {
  const partes: string[] = []; let actual = ''; let prof = 0; let cadena = false;
  for (let i = 0; i < texto.length; i += 1) {
    const c = texto[i];
    if (cadena) { actual += c; if (c === "'") { if (texto[i + 1] === "'") { actual += "'"; i += 1; } else cadena = false; } continue; }
    if (c === "'") { cadena = true; actual += c; }
    else if (c === '(') { prof += 1; actual += c; }
    else if (c === ')') { prof -= 1; actual += c; }
    else if (c === ',' && prof === 0) { partes.push(actual.trim()); actual = ''; }
    else actual += c;
  }
  if (actual.trim()) partes.push(actual.trim());
  return partes;
}
function token(t0: string): Valor {
  const t = t0.trim();
  if (t.toUpperCase() === 'NULL') return null;
  if (/^N?'/.test(t)) { const c = t.startsWith("N'") ? t.slice(2, -1) : t.slice(1, -1); return c.replace(/''/g, "'"); }
  const cast = /^CAST\((.*) AS [A-Za-z0-9]+(\(\d+(,\s*\d+)?\))?\)$/is.exec(t);
  if (cast) return token(cast[1]);
  if (/^0x[0-9A-Fa-f]*$/.test(t)) return Buffer.from(t.slice(2), 'hex');
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return t;
}
function detectar(ruta: string): BufferEncoding {
  const fd = openSync(ruta, 'r'); const b = Buffer.alloc(3); const n = readSync(fd, b, 0, 3, 0); closeSync(fd);
  if (n >= 2 && b[0] === 0xff && b[1] === 0xfe) return 'utf16le';
  if (n >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return 'utf8';
  return 'latin1';
}
function v(f: Fila, c: string): Valor | undefined {
  const i = f.columnas.findIndex((x) => x.toLowerCase() === c.toLowerCase());
  return i < 0 ? undefined : f.valores[i];
}
const txt = (f: Fila, c: string) => String(v(f, c) ?? '').trim();
const num = (f: Fila, c: string) => Number(v(f, c) ?? 0);

async function main(): Promise<void> {
  const objetivo = new Set(['liquidacion.QnaProceso', 'liquidacion.QnaProcesoTransicion']);
  const filas = new Map<string, Fila[]>();
  const rx = /^INSERT\s+(?:INTO\s+)?\[([^\]]+)\]\.\[([^\]]+)\]\s*\(([^)]*)\)\s*VALUES\s*\((.*)\);?\s*$/i;
  const lector = createInterface({ input: createReadStream(ARCHIVO, { encoding: detectar(ARCHIVO) }), crlfDelay: Infinity });
  for await (const l0 of lector) {
    const l = l0.charCodeAt(0) === 0xfeff ? l0.slice(1) : l0;
    if (!l.startsWith('INSERT')) continue;
    const m = rx.exec(l); if (!m) continue;
    const tabla = `${m[1]}.${m[2]}`; if (!objetivo.has(tabla)) continue;
    const columnas = m[3].split(',').map((c) => c.trim().replace(/^\[|\]$/g, ''));
    filas.set(tabla, filas.get(tabla) ?? []);
    filas.get(tabla)!.push({ tabla, columnas, valores: dividir(m[4]).map(token) });
  }

  const procesos = (filas.get('liquidacion.QnaProceso') ?? []).filter((f) =>
    num(f, 'Anio') === 2026 && [18, 19].includes(num(f, 'Quincena')) &&
    txt(f, 'Organica0') === '04' && txt(f, 'Organica1') === '24' &&
    txt(f, 'Organica2') === '01' && txt(f, 'Organica3') === '01');
  const idsProceso = new Set(procesos.map((f) => num(f, 'QnaProcesoId')));
  const transiciones = (filas.get('liquidacion.QnaProcesoTransicion') ?? []).filter((f) => idsProceso.has(num(f, 'QnaProcesoId')));
  console.log(`[preview] procesos=${procesos.length} transiciones=${transiciones.length}`);

  const pool = await connectDatabase();
  try {
    const existentes = await pool.request().query(`
      SELECT QnaProcesoId FROM liquidacion.QnaProceso
      WHERE EntidadId=1 AND Anio=2026 AND Quincena IN (18,19)
        AND Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01';`);
    if (existentes.recordset.length > 0) {
      console.error(`[error] ya existen procesos: ${JSON.stringify(existentes.recordset)}; aborta.`);
      process.exit(1);
    }
    if (!execute) { console.log('[preview] sin cambios. Usa --execute --confirm-quality=SII-ISSSSPEA'); return; }

    const tx = new mssql.Transaction(pool);
    await tx.begin();
    try {
      const mapa = new Map<number, number>();
      for (const p of procesos) {
        const r = await new mssql.Request(tx)
          .input('EntidadId', mssql.Int, num(p, 'EntidadId'))
          .input('Anio', mssql.SmallInt, num(p, 'Anio'))
          .input('Quincena', mssql.TinyInt, num(p, 'Quincena'))
          .input('Organica0', mssql.Char(2), txt(p, 'Organica0'))
          .input('Organica1', mssql.Char(2), txt(p, 'Organica1'))
          .input('Organica2', mssql.Char(2), txt(p, 'Organica2'))
          .input('Organica3', mssql.Char(2), txt(p, 'Organica3'))
          .input('UsuarioId', mssql.NVarChar(200), v(p, 'UsuarioId'))
          .input('FechaCreacion', mssql.DateTime2, v(p, 'FechaCreacion'))
          .query(`INSERT INTO liquidacion.QnaProceso (EntidadId,Anio,Quincena,Organica0,Organica1,Organica2,Organica3,UsuarioId,FechaCreacion)
                  OUTPUT INSERTED.QnaProcesoId AS id
                  VALUES (@EntidadId,@Anio,@Quincena,@Organica0,@Organica1,@Organica2,@Organica3,@UsuarioId,@FechaCreacion);`);
        mapa.set(num(p, 'QnaProcesoId'), Number(r.recordset[0].id));
      }
      let omitidas = 0;
      for (const t of transiciones) {
        const snapProd = v(t, 'LiquidacionSnapshotId');
        const snapNuevo = snapProd === null || snapProd === undefined ? null : MAPA_SNAPSHOT.get(Number(snapProd));
        if (snapProd !== null && snapProd !== undefined && !snapNuevo) { omitidas += 1; continue; }
        await new mssql.Request(tx)
          .input('QnaProcesoId', mssql.BigInt, mapa.get(num(t, 'QnaProcesoId'))!)
          .input('LiquidacionSnapshotId', mssql.BigInt, snapNuevo)
          .input('EstadoOrigen', mssql.NVarChar(40), v(t, 'EstadoOrigen'))
          .input('EstadoDestino', mssql.NVarChar(40), txt(t, 'EstadoDestino'))
          .input('Motivo', mssql.NVarChar(500), v(t, 'Motivo'))
          .input('UsuarioId', mssql.NVarChar(200), txt(t, 'UsuarioId'))
          .input('FechaCreacion', mssql.DateTime2, v(t, 'FechaCreacion'))
          .query(`INSERT INTO liquidacion.QnaProcesoTransicion (QnaProcesoId,LiquidacionSnapshotId,EstadoOrigen,EstadoDestino,Motivo,UsuarioId,FechaCreacion)
                  VALUES (@QnaProcesoId,@LiquidacionSnapshotId,@EstadoOrigen,@EstadoDestino,@Motivo,@UsuarioId,@FechaCreacion);`);
      }
      await tx.commit();
      console.log(`[ok] procesos=${mapa.size} transiciones=${transiciones.length - omitidas} omitidas=${omitidas}`);
      console.log('TRASPLANTE_PROCESOS_1826_1926_OK');
    } catch (e) { try { await tx.rollback(); } catch { /* ignorar */ } throw e; }
  } finally {
    await closeDatabaseConnection();
  }
}
await main();
