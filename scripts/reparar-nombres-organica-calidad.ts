import { pathToFileURL } from 'node:url';

/**
 * Reparación de nombres de orgánica dañados en Firebird: el carácter de
 * reemplazo (U+FFFD) reemplazó vocales acentuadas al escribirse. Solo se
 * corrige `DESCRIPCION`; las claves orgánicas no se tocan. Respaldo previo en
 * dbo.RespaldoNombresOrganicaFirebird.
 *
 *   npm run preview:reparar-nombres-organica:calidad
 *   npm run apply:reparar-nombres-organica:calidad -- --motivo="..."
 *
 * Spec: docs/organicas/REPARACION_NOMBRES_FIREBIRD.md
 */

const QUALITY_SQL = 'SII-ISSSSPEA';
const QUALITY_FIREBIRD = '/db/db/dbQna1426.fdb';
const SCOPE = { org0: '04', org1: '24' };

const FFFD = String.fromCharCode(0xfffd);
const daniado = (s: string) => String(s ?? '').includes(FFFD);

const args = process.argv.slice(2);
const execute = args.includes('--execute');
if (execute) {
  throw new Error('APLICACION_BLOQUEADA: investigar bytes originales y validar respaldo antes de cualquier reparacion');
}
const confirmQuality = args.find((a) => a.startsWith('--confirm-quality='))?.split('=')[1];
const motivo =
  args.find((a) => a.startsWith('--motivo='))?.split('=')[1]
  ?? process.env.REPARAR_MOTIVO
  ?? 'REPARACION_NOMBRES_ORGANICA_2026';

if (execute && confirmQuality !== QUALITY_SQL) {
  console.error(`CONFIRMACION_REQUERIDA: --confirm-quality=${QUALITY_SQL}`);
  process.exit(1);
}

process.env.SQLSERVER_DB = QUALITY_SQL;
process.env.FIREBIRD_DATABASE = QUALITY_FIREBIRD;
process.env.FIREBIRD_READ_ONLY = 'true';

const [{ assertDatabaseEnvironment }, firebird] = await Promise.all([
  import('../src/config/databaseEnvironments.js'),
  import('../src/db/firebird.js'),
]);
assertDatabaseEnvironment('CALIDAD', QUALITY_SQL, QUALITY_FIREBIRD);

// Diccionario: token dañado (contiene U+FFFD) → token correcto.
// Los tokens más específicos van primero; el genérico I+FFFD+N al final.
const DICCIONARIO: Array<[string, string]> = [
  ['SECRETAR\uFFFDA', 'SECRETARÍA'],
  ['PROCURADUR\uFFFDA', 'PROCURADURÍA'],
  ['TECNOL\uFFFDGICA', 'TECNOLÓGICA'],
  ['PSIQUIATR\uFFFDA', 'PSIQUIATRÍA'],
  ['POLIT\uFFFDCNICA', 'POLITÉCNICA'],
  ['JUR\uFFFDDICO', 'JURÍDICO'],
  ['PABELL\uFFFDN', 'PABELLÓN'],
  ['RINC\uFFFDN', 'RINCÓN'],
  ['R\uFFFDGIMEN', 'RÉGIMEN'],
  ['P\uFFFDBLICA', 'PÚBLICA'],
  ['P\uFFFDB', 'PÚB'],
  ['TUR\uFFFDSTICA', 'TURÍSTICA'],
  ['RETO\uFFFDO', 'RETOÑO'],
  ['PEQUE\uFFFDA', 'PEQUEÑA'],
  ['CA\uFFFDADA', 'CAÑADA'],
  ['PE\uFFFDUELAS', 'PEÑUELAS'],
  ['DESEMPE\uFFFDO', 'DESEMPEÑO'],
  ['DISE\uFFFDO', 'DISEÑO'],
  ['SE\uFFFDALIZACIO', 'SEÑALIZACIO'],
  ['COS\uFFFDO', 'COSÍO'],
  ['JES\uFFFDS', 'JESÚS'],
  ['MAR\uFFFDA', 'MARÍA'],
  ['ENERG\uFFFDA', 'ENERGÍA'],
  ['ASESOR\uFFFDA', 'ASESORÍA'],
  ['DEFENSOR\uFFFDA', 'DEFENSORÍA'],
  ['FISCAL\uFFFDA', 'FISCALÍA'],
  ['SR\uFFFDA', 'SRÍA'],
  ['TEPEZAL\uFFFD', 'TEPEZALÁ'],
  ['I\uFFFDN', 'IÓN'],
];

// Nombres completos que no caben en la columna tras restaurar el acento
// (DESCRIPCION es VARCHAR(40)): se sustituyen por la versión que sí cabe.
const NOMBRES_COMPLETOS: Record<string, string> = {
  'COMISIÓN ESTATAL DE DER. HUMANOS DEL EDO': 'COMISIÓN ESTATAL DE DERECHOS HUMANOS',
  'INSTITUTO DE EDUCACIÓN DEL ESTADO DE AGS': 'INSTITUTO DE EDUCACIÓN DEL ESTADO',
  'INST. DE ASESORÍA Y DEFENSORÍA PÚBLICA': 'INST. DE ASESORÍA Y DEFENSORÍA PÚB',
  'SECRETARÍA DE PLANEACIÓN, PARTICIPACIÓN': 'SECRETARÍA DE PLANEACIÓN',
  'SRÍA. EJECUTIVA SISTEMA ANTICORRUPCIÓN': 'SECRETARÍA EJECUTIVA ANTICORRUPCIÓN',
  'PROCURADURÍA EST. PROTECCIÓN AL AMBIENTE': 'PROCURADURÍA EST. PROTECCIÓN AMBIENTAL',
  'SECRETARÍA DE SUSTENTABILIDAD MEDIO AMBI': 'SECRETARÍA DE SUSTENTABILIDAD MEDIO AM',
  'RÉGIMEN ESTATAL PROTECCIÓN SOCIAL SALUD': 'RÉGIMEN EST. PROTECCIÓN SOCIAL SALUD',
};

function corregirTexto(texto: string): { corregido: string; resuelto: boolean } {
  let out = texto;
  for (const [danado, correcto] of DICCIONARIO) {
    out = out.split(danado).join(correcto);
  }
  const completo = NOMBRES_COMPLETOS[out.trim()];
  if (completo) out = completo;
  // El driver valida parámetros contra VARCHAR(40) en bytes UTF-8
  const resuelto =
    !out.includes(FFFD) && Buffer.byteLength(out, 'utf8') <= 40;
  return { corregido: out, resuelto };
}

interface FilaDaniada {
  tabla: string;
  claves: Record<string, string>;
  textoOriginal: string;
  textoCorregido: string;
  estatus: string;
}

const CONSULTAS: Array<{ tabla: string; claves: string[]; sql: string }> = [
  {
    tabla: 'ORGANICA_1',
    claves: ['CLAVE_ORGANICA_0', 'CLAVE_ORGANICA_1'],
    sql: 'SELECT CLAVE_ORGANICA_0 AS K0, CLAVE_ORGANICA_1 AS K1, DESCRIPCION AS T, ESTATUS AS E FROM ORGANICA_1',
  },
  {
    tabla: 'ORGANICA_2',
    claves: ['CLAVE_ORGANICA_0', 'CLAVE_ORGANICA_1', 'CLAVE_ORGANICA_2'],
    sql: 'SELECT CLAVE_ORGANICA_0 AS K0, CLAVE_ORGANICA_1 AS K1, CLAVE_ORGANICA_2 AS K2, DESCRIPCION AS T, ESTATUS AS E FROM ORGANICA_2',
  },
  {
    tabla: 'ORGANICA_3',
    claves: ['CLAVE_ORGANICA_0', 'CLAVE_ORGANICA_1', 'CLAVE_ORGANICA_2', 'CLAVE_ORGANICA_3'],
    sql: 'SELECT CLAVE_ORGANICA_0 AS K0, CLAVE_ORGANICA_1 AS K1, CLAVE_ORGANICA_2 AS K2, CLAVE_ORGANICA_3 AS K3, DESCRIPCION AS T, ESTATUS AS E FROM ORGANICA_3',
  },
];

async function escanear(): Promise<{ filas: FilaDaniada[]; sinResolver: string[] }> {
  const filas: FilaDaniada[] = [];
  const sinResolver: string[] = [];
  for (const consulta of CONSULTAS) {
    const rows = await firebird.executeTechnicalQuery(consulta.sql, [], 120000);
    for (const row of rows as any[]) {
      const texto = String(row.T ?? '');
      if (!daniado(texto)) continue;
      const { corregido, resuelto } = corregirTexto(texto.trim());
      const claves: Record<string, string> = {};
      for (const k of consulta.claves) {
        const sufijo = k.replace('CLAVE_ORGANICA_', '');
        claves[k] = String((row as any)['K' + sufijo] ?? '').trim();
      }
      filas.push({
        tabla: consulta.tabla,
        claves,
        textoOriginal: texto.trim(),
        textoCorregido: corregido.trim(),
        estatus: String(row.E ?? '').trim(),
      });
      if (!resuelto) {
        sinResolver.push(`${consulta.tabla} ${JSON.stringify(texto.trim())}`);
      }
    }
  }
  return { filas, sinResolver };
}

const { filas, sinResolver } = await escanear();

const unicos = new Map<string, { corregido: string; n: number }>();
for (const f of filas) {
  const key = `${f.tabla}|${f.textoOriginal}`;
  const previo = unicos.get(key);
  unicos.set(key, { corregido: f.textoCorregido, n: (previo?.n ?? 0) + 1 });
}

console.log(
  JSON.stringify(
    {
      ambiente: 'CALIDAD',
      firebird: QUALITY_FIREBIRD,
      modo: execute ? 'APPLY' : 'PREVIEW',
      motivo,
      filasDaniadas: filas.length,
      activas: filas.filter((f) => f.estatus === 'A').length,
      correccionesUnicas: [...unicos.entries()].map(([k, v]) => {
        const [tabla, texto] = k.split('|');
        return { tabla, danado: texto, corregido: v.corregido, filas: v.n };
      }),
      sinResolver,
    },
    null,
    2,
  ),
);

if (sinResolver.length > 0) {
  console.error('TEXTO_SIN_CORRECCION_CONOCIDA: se aborta');
  process.exit(1);
}

if (!execute) {
  console.log('REPARACION_NOMBRES_PREVIEW_OK');
  process.exit(0);
}

// ===== APPLY =====

const mssqlMod = await import('../src/db/mssql.js');
const pool = await mssqlMod.connectDatabase();
const db = { ...mssqlMod, sql: mssqlMod.sql };
const { sql } = mssqlMod;

// 1. Respaldo en SQL Server (antes de tocar Firebird)
try {
  await pool.request().query(`
    IF OBJECT_ID('dbo.RespaldoNombresOrganicaFirebird', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.RespaldoNombresOrganicaFirebird (
        RespaldoId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_RespaldoNombresOrganicaFirebird PRIMARY KEY,
        CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_RespaldoNombresOrganicaFirebird_CreatedAt DEFAULT (SYSUTCDATETIME()),
        Motivo NVARCHAR(300) NOT NULL,
        Ejecutado BIT NOT NULL CONSTRAINT DF_RespaldoNombresOrganicaFirebird_Ejecutado DEFAULT (0),
        Tabla NVARCHAR(30) NOT NULL,
        Claves NVARCHAR(200) NOT NULL,
        TextoOriginal NVARCHAR(255) NOT NULL,
        TextoCorregido NVARCHAR(255) NOT NULL,
        Estatus NVARCHAR(5) NULL
      );
    END;
  `);

  for (const f of filas) {
    await pool.request()
      .input('motivo', sql.NVarChar(300), motivo)
      .input('tabla', sql.NVarChar(30), f.tabla)
      .input('claves', sql.NVarChar(200), JSON.stringify(f.claves))
      .input('textoOriginal', sql.NVarChar(255), f.textoOriginal)
      .input('textoCorregido', sql.NVarChar(255), f.textoCorregido)
      .input('estatus', sql.NVarChar(5), f.estatus)
      .query(`
        INSERT INTO dbo.RespaldoNombresOrganicaFirebird
          (Motivo, Ejecutado, Tabla, Claves, TextoOriginal, TextoCorregido, Estatus)
        VALUES
          (@motivo, 0, @tabla, @claves, @textoOriginal, @textoCorregido, @estatus);
      `);
  }
  console.log(`[1] respaldo: ${filas.length} filas en dbo.RespaldoNombresOrganicaFirebird`);
} catch (error: any) {
  await pool.closeDatabaseConnection();
  console.error('RESPALDO_FALLIDO', error.message);
  process.exit(1);
}

// 2. Corrección en Firebird (transacción)
let filasCorregidas = 0;
let omitidas = 0;
try {
  await firebird.executeInTransaction(async (tx) => {
    for (const consulta of CONSULTAS) {
      const grupos = filas.filter((f) => f.tabla === consulta.tabla);
      for (const f of grupos) {
        // Prefijo ASCII seguro (texto previo al primer FFFD) + claves + estatus:
        // el texto viejo con U+FFFD no se puede enviar como parámetro (supera el
        // largo de la columna), así que se localiza la fila por su prefijo y se
        // verifica en JS que TODA fila coincidente esté dañada antes del UPDATE.
        const prefijo = f.textoOriginal.slice(0, f.textoOriginal.indexOf(FFFD));
        if (prefijo.length === 0) {
          throw new Error(`SIN_PREFIJO_SEGURO: ${consulta.tabla} ${f.textoOriginal}`);
        }
        const condiciones = consulta.claves.map((k) => `${k} = ?`).join(' AND ');
        const valores = consulta.claves.map((k) => f.claves[k]);

        const candidatos = await firebird.executeQueryInTransaction(
          tx,
          `SELECT DESCRIPCION AS T FROM ${consulta.tabla}
           WHERE ${condiciones}
             AND DESCRIPCION STARTING WITH ?
             AND ESTATUS = ?`,
          [...valores, prefijo, f.estatus],
          SCOPE,
        );
        const lista = (candidatos as any[]) ?? [];
        if (lista.length === 0) {
          console.log(`  OMITIDA ${consulta.tabla} ${f.textoOriginal}: ya corregida o no encontrada`);
          omitidas += 1;
          continue;
        }
        const ajenas = lista.filter((r) => !daniado(r.T));
        if (ajenas.length > 0) {
          throw new Error(
            `PREFIJO_AMBIGUO_EN_${consulta.tabla}: ${f.textoOriginal} coincide con ${ajenas.length} fila(s) sana(s)`,
          );
        }

        await firebird.executeQueryInTransaction(
          tx,
          `UPDATE ${consulta.tabla}
           SET DESCRIPCION = ?
           WHERE ${condiciones}
             AND DESCRIPCION STARTING WITH ?
             AND ESTATUS = ?`,
          [f.textoCorregido, ...valores, prefijo, f.estatus],
          SCOPE,
        );
        filasCorregidas += lista.length;
      }
    }

    for (const consulta of CONSULTAS) {
      const rows = await firebird.executeQueryInTransaction(
        tx,
        consulta.sql,
        [],
        SCOPE,
      );
      const restantes = (rows as any[]).filter((r) => daniado(r.T));
      if (restantes.length > 0) {
        throw new Error(`QUEDAN_DANADAS_EN_${consulta.tabla}: ${restantes.length}`);
      }
    }
  }, SCOPE);
  console.log(`[2] firebird: ${filasCorregidas} filas corregidas, ${omitidas} omitidas | REPARACION_NOMBRES_APPLIED_OK`);
} catch (error: any) {
  console.error('REPARACION_FALLIDA', error.message);
  process.exitCode = 1;
  await pool.closeDatabaseConnection();
  process.exit(1);
}

// 3. Marcar respaldo como ejecutado + verificación final
try {
  await pool.request()
    .input('motivo', sql.NVarChar(300), motivo)
    .query('UPDATE dbo.RespaldoNombresOrganicaFirebird SET Ejecutado = 1 WHERE Motivo = @motivo');

  const { filas: post } = await escanear();
  console.log(`[3] verificación final: filas dañadas restantes = ${post.length}`);
  console.log(post.length === 0 ? 'REPARACION_VERIFICADA_OK' : 'QUEDAN_DANADAS');
  if (post.length > 0) process.exitCode = 1;
} finally {
  await pool.closeDatabaseConnection();
}
