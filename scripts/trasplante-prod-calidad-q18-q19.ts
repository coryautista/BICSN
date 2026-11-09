/**
 * Trasplante de datos de Producción a Calidad para la orgánica 04/24.
 *
 * Fuente: volcado SQL del 26-oct-2026 de SII-ISSSSPEA-PROD
 *   (estado: Q19 TERMINADO + Q20 solo sincronizada; sin Q20 aplicada ni Q21).
 * Destino: SII-ISSSSPEA (Calidad).
 *
 * Fase 1a:
 *   - afec.BitacoraAfectacionOrg (reemplazo de 04/24)
 *   - pagos.LineaCapturaPeriodo (solo agrega 1826 y 1926)
 *   - conciliacion.Revision (reemplazo de 1826 y 1926)
 *
 * Los IDs se generan en Calidad. IdCatalogoRevision se mapea por numeroConcepto.
 * LiquidacionSnapshotId queda NULL (los snapshots se importan en fase 1b).
 *
 *   npm run trasplante:calidad:q18q19             (preview)
 *   npm run trasplante:calidad:q18q19:execute     (aplica)
 */
import { createReadStream, openSync, readSync, closeSync } from 'node:fs';
import { createInterface } from 'node:readline';
import mssql from 'mssql';

const SQL_DATABASE = 'SII-ISSSSPEA';
const FIREBIRD_DATABASE = '/db/db/dbQna1426.fdb';
const ORG = { org0: '04', org1: '24', org2: '01', org3: '01' };
const PERIODOS = ['1826', '1926'];
const ARCHIVO =
  process.env.TRASPLANTE_ORIGEN ??
  'C:\\Users\\Cory GTX\\Documents\\script-26-10-26_1-PROD.sql';
const SUFIJO_RESPALDO = process.env.TRASPLANTE_SUFIJO ?? '20261105';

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

interface Fila {
  tabla: string;
  columnas: string[];
  valores: Valor[];
}

interface Columna {
  tipo: string;
  nullable: boolean;
  identidad: boolean;
}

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
        if (texto[i + 1] === "'") {
          actual += "'";
          i += 1;
        } else {
          enCadena = false;
        }
      }
      continue;
    }
    if (c === "'") {
      enCadena = true;
      actual += c;
    } else if (c === '(') {
      profundidad += 1;
      actual += c;
    } else if (c === ')') {
      profundidad -= 1;
      actual += c;
    } else if (c === ',' && profundidad === 0) {
      partes.push(actual.trim());
      actual = '';
    } else {
      actual += c;
    }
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

function valor(fila: Fila, columna: string): Valor | undefined {
  const idx = fila.columnas.findIndex((c) => c.toLowerCase() === columna.toLowerCase());
  return idx < 0 ? undefined : fila.valores[idx];
}

function texto(v: Valor | undefined): string {
  return v === null || v === undefined ? '' : String(v).trim();
}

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
  const objetivo = new Set([
    'afec.BitacoraAfectacionOrg',
    'pagos.LineaCapturaPeriodo',
    'conciliacion.Revision',
    'reportes.catalogoRevision',
  ]);
  const salida = new Map<string, Fila[]>();
  const patron =
    /^INSERT\s+(?:INTO\s+)?\[([^\]]+)\]\.\[([^\]]+)\]\s*\(([^)]*)\)\s*VALUES\s*\((.*)\);?\s*$/i;
  const codificacion = detectarCodificacion(ruta);
  console.log(`[parseo] codificación detectada: ${codificacion}`);
  const lector = createInterface({
    input: createReadStream(ruta, { encoding: codificacion }),
    crlfDelay: Infinity,
  });
  let total = 0;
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
    total += 1;
  }
  console.log(`[parseo] filas objetivo leídas: ${total}`);
  return salida;
}

async function esquema(pool: mssql.ConnectionPool, tabla: string): Promise<Map<string, Columna>> {
  const [s, t] = tabla.split('.');
  const r = await pool
    .request()
    .input('s', mssql.NVarChar(128), s)
    .input('t', mssql.NVarChar(128), t)
    .query(`
      SELECT c.name, ty.name AS tipo, c.is_nullable, c.is_identity
      FROM sys.tables t
      JOIN sys.schemas s ON s.schema_id = t.schema_id
      JOIN sys.columns c ON c.object_id = t.object_id
      JOIN sys.types ty ON ty.user_type_id = c.user_type_id
      WHERE s.name = @s AND t.name = @t
      ORDER BY c.column_id;
    `);
  const columnas = new Map<string, Columna>();
  for (const f of r.recordset) {
    columnas.set(String(f.name), {
      tipo: String(f.tipo),
      nullable: Boolean(f.is_nullable),
      identidad: Boolean(f.is_identity),
    });
  }
  return columnas;
}

function enlazar(request: mssql.Request, nombre: string, v: Valor, tipo: string): void {
  if (v === null || v === undefined) {
    request.input(nombre, mssql.NVarChar, null);
    return;
  }
  switch (tipo.toLowerCase()) {
    case 'bigint': request.input(nombre, mssql.BigInt, v); return;
    case 'int': request.input(nombre, mssql.Int, v); return;
    case 'smallint': request.input(nombre, mssql.SmallInt, v); return;
    case 'tinyint': request.input(nombre, mssql.TinyInt, v); return;
    case 'bit': request.input(nombre, mssql.Bit, v === true || v === 1 || v === '1'); return;
    case 'decimal':
    case 'numeric': request.input(nombre, mssql.Decimal(19, 6), v); return;
    case 'date': request.input(nombre, mssql.Date, v); return;
    case 'datetime2':
    case 'datetime': request.input(nombre, mssql.DateTime2, v); return;
    case 'uniqueidentifier': request.input(nombre, mssql.UniqueIdentifier, v); return;
    case 'varbinary':
    case 'binary':
    case 'timestamp': request.input(nombre, mssql.VarBinary, v); return;
    default: request.input(nombre, mssql.NVarChar(mssql.MAX), String(v));
  }
}

async function insertar(
  pool: mssql.ConnectionPool,
  tabla: string,
  fila: Fila,
  columnasDestino: Map<string, Columna>,
  transformar?: (columna: string, v: Valor) => Valor,
): Promise<void> {
  const [s, t] = tabla.split('.');
  const columnas = fila.columnas.filter((c) => {
    const d = columnasDestino.get(c);
    return d && !d.identidad && d.tipo.toLowerCase() !== 'timestamp';
  });
  if (columnas.length === 0) return;
  const request = pool.request();
  columnas.forEach((c, i) => {
    const original = valor(fila, c) ?? null;
    const v = transformar ? transformar(c, original) : original;
    enlazar(request, `p${i}`, v, columnasDestino.get(c)!.tipo);
  });
  await request.query(
    `INSERT INTO [${s}].[${t}] (${columnas.map((c) => `[${c}]`).join(',')}) VALUES (${columnas
      .map((_, i) => `@p${i}`)
      .join(',')});`,
  );
}

async function actualizar(
  pool: mssql.ConnectionPool,
  tabla: string,
  fila: Fila,
  columnasDestino: Map<string, Columna>,
  clave: { columna: string; valor: Valor },
): Promise<void> {
  const [s, t] = tabla.split('.');
  const columnas = fila.columnas.filter((c) => {
    const d = columnasDestino.get(c);
    return d && !d.identidad && d.tipo.toLowerCase() !== 'timestamp'
      && c.toLowerCase() !== clave.columna.toLowerCase();
  });
  if (columnas.length === 0) return;
  const request = pool.request();
  columnas.forEach((c, i) => {
    enlazar(request, `p${i}`, valor(fila, c) ?? null, columnasDestino.get(c)!.tipo);
  });
  enlazar(request, 'pclave', clave.valor, columnasDestino.get(clave.columna)!.tipo);
  await request.query(
    `UPDATE [${s}].[${t}] SET ${columnas.map((c, i) => `[${c}] = @p${i}`).join(',')}
     WHERE [${clave.columna}] = @pclave;`,
  );
}

async function main(): Promise<void> {
  console.log(`[inicio] archivo=${ARCHIVO}`);
  console.log(`[inicio] modo=${execute ? 'APPLY' : 'PREVIEW'} organizacion=${ORG.org0}/${ORG.org1}/${ORG.org2}/${ORG.org3} periodos=${PERIODOS.join(',')}`);

  const filas = await leerFilas(ARCHIVO);
  const bitacora = (filas.get('afec.BitacoraAfectacionOrg') ?? []).filter(
    (f) => texto(valor(f, 'Org0')).padStart(2, '0') === ORG.org0 && texto(valor(f, 'Org1')).padStart(2, '0') === ORG.org1,
  );
  const lineas = (filas.get('pagos.LineaCapturaPeriodo') ?? []).filter(
    (f) =>
      texto(valor(f, 'Org0')).padStart(2, '0') === ORG.org0 &&
      texto(valor(f, 'Org1')).padStart(2, '0') === ORG.org1 &&
      PERIODOS.includes(texto(valor(f, 'Periodo')).padStart(4, '0')),
  );
  const revision = (filas.get('conciliacion.Revision') ?? []).filter(
    (f) =>
      texto(valor(f, 'Organica0')).padStart(2, '0') === ORG.org0 &&
      texto(valor(f, 'Organica1')).padStart(2, '0') === ORG.org1 &&
      texto(valor(f, 'Organica2')).padStart(2, '0') === ORG.org2 &&
      texto(valor(f, 'Organica3')).padStart(2, '0') === ORG.org3 &&
      PERIODOS.includes(texto(valor(f, 'Periodo')).padStart(4, '0')),
  );
  const catalogoProd = filas.get('reportes.catalogoRevision') ?? [];
  const numeroPorIdProd = new Map<number, number>();
  for (const f of catalogoProd) {
    const id = Number(valor(f, 'idcatalogoRevision'));
    const numero = Number(valor(f, 'numeroConcepto'));
    if (Number.isFinite(id) && Number.isFinite(numero)) numeroPorIdProd.set(id, numero);
  }

  console.log(`[preview] bitacora 04/24 = ${bitacora.length} filas`);
  console.log(`[preview] lineas ${PERIODOS.join('/')} = ${lineas.length} filas`);
  console.log(`[preview] revision ${PERIODOS.join('/')} = ${revision.length} filas`);
  console.log(`[preview] catalogo prod mapeado = ${numeroPorIdProd.size} conceptos`);

  const pool = await connectDatabase();
  try {
    const esqBitacora = await esquema(pool, 'afec.BitacoraAfectacionOrg');
    const esqLineas = await esquema(pool, 'pagos.LineaCapturaPeriodo');
    const esqRevision = await esquema(pool, 'conciliacion.Revision');

    for (const [nombre, esq, filasTabla] of [
      ['afec.BitacoraAfectacionOrg', esqBitacora, bitacora],
      ['pagos.LineaCapturaPeriodo', esqLineas, lineas],
      ['conciliacion.Revision', esqRevision, revision],
    ] as const) {
      const destino = new Set(esq.keys());
      const faltantes = new Set<string>();
      for (const f of filasTabla) for (const c of f.columnas) if (!destino.has(c)) faltantes.add(c);
      if (faltantes.size > 0) console.log(`[aviso] ${nombre}: columnas del script no existen en Calidad: ${[...faltantes].join(', ')}`);
    }

    const catCalidad = await pool.request().query(
      'SELECT idcatalogoRevision, numeroConcepto FROM reportes.catalogoRevision;',
    );
    const idCalidadPorNumero = new Map<number, number>();
    for (const r of catCalidad.recordset) {
      idCalidadPorNumero.set(Number(r.numeroConcepto), Number(r.idcatalogoRevision));
    }
    const sinMapeo: number[] = [];
    for (const f of revision) {
      const idProd = Number(valor(f, 'IdCatalogoRevision'));
      const numero = numeroPorIdProd.get(idProd);
      if (numero === undefined || !idCalidadPorNumero.has(numero)) sinMapeo.push(idProd);
    }
    if (sinMapeo.length > 0) {
      console.error(`[error] catálogo sin mapeo para ids de Producción: ${[...new Set(sinMapeo)].join(', ')}`);
      process.exitCode = 1;
      return;
    }

    const actuales = await pool.request()
      .input('org0', ORG.org0).input('org1', ORG.org1)
      .query(`
        SELECT
          (SELECT COUNT(*) FROM afec.BitacoraAfectacionOrg WHERE Org0=@org0 AND Org1=@org1) AS bitacora,
          (SELECT COUNT(*) FROM pagos.LineaCapturaPeriodo WHERE Org0=@org0 AND Org1=@org1 AND Periodo IN ('1826','1926')) AS lineas,
          (SELECT COUNT(*) FROM conciliacion.Revision WHERE Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01' AND Periodo IN ('1826','1926')) AS revision,
          (SELECT MAX(Quincena) FROM afec.BitacoraAfectacionOrg WHERE Org0=@org0 AND Org1=@org1 AND Anio=2026) AS maxQuincena;
      `);
    const estadoActual = actuales.recordset[0];
    console.log('[preview] Calidad antes:', JSON.stringify(estadoActual));

    const resumenBitacora = bitacora
      .map((f) => `${texto(valor(f, 'Anio'))} Q${texto(valor(f, 'Quincena'))} ${texto(valor(f, 'Accion'))}`)
      .sort();
    console.log('[preview] bitacora a insertar:', JSON.stringify(resumenBitacora));
    console.log('[preview] lineas a insertar:', JSON.stringify(lineas.map((f) => texto(valor(f, 'Periodo')))));
    console.log('[preview] revision a insertar:', JSON.stringify(
      revision.map((f) => `${texto(valor(f, 'Periodo'))}#${valor(f, 'IdCatalogoRevision')}->${idCalidadPorNumero.get(numeroPorIdProd.get(Number(valor(f, 'IdCatalogoRevision')))!)}`),
    ));

    if (!execute) {
      console.log('[preview] sin cambios. Ejecuta con --execute --confirm-quality=SII-ISSSSPEA');
      return;
    }

    const bakBitacora = `dbo.BAK_BitacoraAfectacionOrg_0424_${SUFIJO_RESPALDO}`;
    const bakLineas = `dbo.BAK_LineaCapturaPeriodo_0424_${SUFIJO_RESPALDO}`;
    const bakRevision = `dbo.BAK_Revision_0424_1826_1926_${SUFIJO_RESPALDO}`;
    const bakRevisionHist = `dbo.BAK_RevisionHistorico_0424_1826_1926_${SUFIJO_RESPALDO}`;
    for (const bak of [bakBitacora, bakLineas, bakRevision, bakRevisionHist]) {
      const existe = await pool.request().input('n', bak).query('SELECT OBJECT_ID(@n, \'U\') AS id;');
      if (existe.recordset[0].id !== null) {
        console.error(`[error] ya existe la tabla de respaldo ${bak}; aborta para no sobrescribir.`);
        process.exit(1);
      }
    }

    // Bitácora: upsert por (Anio, Quincena) para no romper FKs (QnaAplicacionIntento).
    const existentes = await pool.request().query(`
      SELECT AfectacionId, Anio, Quincena FROM afec.BitacoraAfectacionOrg
      WHERE Org0='04' AND Org1='24';
    `);
    const idPorClave = new Map<string, number>();
    for (const r of existentes.recordset) {
      idPorClave.set(`${Number(r.Anio)}|${Number(r.Quincena)}`, Number(r.AfectacionId));
    }
    const insertadas: string[] = [];
    const actualizadas: string[] = [];
    for (const f of bitacora) {
      const claveTexto = `${Number(valor(f, 'Anio'))}|${Number(valor(f, 'Quincena'))}`;
      const id = idPorClave.get(claveTexto);
      if (id === undefined) insertadas.push(claveTexto);
      else actualizadas.push(claveTexto);
    }
    console.log(`[plan] bitacora: ${insertadas.length} nuevas (${insertadas.join(', ')}) y ${actualizadas.length} actualizadas (${actualizadas.join(', ')})`);

    const tx = new mssql.Transaction(pool);
    await tx.begin();
    try {
      await new mssql.Request(tx).query(`
        SELECT * INTO ${bakBitacora} FROM afec.BitacoraAfectacionOrg WHERE Org0='04' AND Org1='24';
        SELECT * INTO ${bakLineas} FROM pagos.LineaCapturaPeriodo WHERE Org0='04' AND Org1='24' AND Periodo IN ('1826','1926');
        SELECT * INTO ${bakRevision} FROM conciliacion.Revision
          WHERE Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01' AND Periodo IN ('1826','1926');
        SELECT * INTO ${bakRevisionHist} FROM conciliacion.RevisionHistorico
          WHERE IdRevision IN (
            SELECT IdRevision FROM conciliacion.Revision
            WHERE Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01' AND Periodo IN ('1826','1926'));
      `);

      const poolTx = { request: () => new mssql.Request(tx) } as unknown as mssql.ConnectionPool;

      for (const f of bitacora) {
        const claveTexto = `${Number(valor(f, 'Anio'))}|${Number(valor(f, 'Quincena'))}`;
        const id = idPorClave.get(claveTexto);
        if (id === undefined) await insertar(poolTx, 'afec.BitacoraAfectacionOrg', f, esqBitacora);
        else await actualizar(poolTx, 'afec.BitacoraAfectacionOrg', f, esqBitacora, { columna: 'AfectacionId', valor: id });
      }

      await new mssql.Request(tx).query(`
        DELETE FROM conciliacion.RevisionHistorico
        WHERE IdRevision IN (
          SELECT IdRevision FROM conciliacion.Revision
          WHERE Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01' AND Periodo IN ('1826','1926'));
        DELETE FROM conciliacion.Revision
        WHERE Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01' AND Periodo IN ('1826','1926');
        DELETE FROM pagos.LineaCapturaPeriodo
        WHERE Org0='04' AND Org1='24' AND Periodo IN ('1826','1926');
      `);

      for (const f of revision) {
        await insertar(poolTx, 'conciliacion.Revision', f, esqRevision, (columna, v) => {
          if (columna.toLowerCase() === 'idcatalogorevision') {
            const numero = numeroPorIdProd.get(Number(v))!;
            return idCalidadPorNumero.get(numero)!;
          }
          if (columna.toLowerCase() === 'liquidacionsnapshotid') return null;
          return v;
        });
      }
      for (const f of lineas) {
        await insertar(poolTx, 'pagos.LineaCapturaPeriodo', f, esqLineas, (columna, v) => {
          if (columna.toLowerCase() === 'liquidacionsnapshotid') return null;
          return v;
        });
      }

      await tx.commit();
    } catch (error) {
      try { await tx.rollback(); } catch { /* ignorar */ }
      throw error;
    }

    const despues = await pool.request().query(`
      SELECT
        (SELECT COUNT(*) FROM afec.BitacoraAfectacionOrg WHERE Org0='04' AND Org1='24') AS bitacora,
        (SELECT COUNT(*) FROM pagos.LineaCapturaPeriodo WHERE Org0='04' AND Org1='24' AND Periodo IN ('1826','1926')) AS lineas,
        (SELECT COUNT(*) FROM conciliacion.Revision WHERE Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01' AND Periodo IN ('1826','1926')) AS revision,
        (SELECT MAX(Quincena) FROM afec.BitacoraAfectacionOrg WHERE Org0='04' AND Org1='24' AND Anio=2026) AS maxQuincena;
    `);
    console.log('[ok] Calidad después:', JSON.stringify(despues.recordset[0]));
    console.log('[ok] respaldos:', [bakBitacora, bakLineas, bakRevision].join(', '));
    console.log('TRASPLANTE_Q18_Q19_OK');
  } finally {
    await closeDatabaseConnection();
  }
}

await main();
