import 'dotenv/config';
import assert from 'node:assert/strict';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

/**
 * Depura archivos de expediente duplicados de una CURP.
 * Agrupa por documento logico (normaliza el prefijo numerico del Titulo) y
 * conserva el registro MAS ANTIGUO de cada grupo (subida original), eliminando
 * los duplicados generados por reintentos.
 *
 *   tsx scripts/depurar-expediente-duplicados.ts --curp=PALA040906HASLPNA3
 *   tsx scripts/depurar-expediente-duplicados.ts --curp=PALA040906HASLPNA3 --execute --confirm-quality=SII-ISSSSPEA
 */
const ARG = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const CURP = (ARG('curp') ?? '').toUpperCase().trim();
const EXECUTE = process.argv.includes('--execute');
const ENVIRONMENT = (ARG('environment') ?? 'CALIDAD').toUpperCase();
if (!/^[A-Z0-9]{18}$/.test(CURP)) throw new Error(`CURP_INVALIDA:${CURP}`);
if (ENVIRONMENT !== 'CALIDAD' && ENVIRONMENT !== 'PRODUCCION') throw new Error(`AMBIENTE_NO_PERMITIDO:${ENVIRONMENT}`);
const TARGET = DATABASE_ENVIRONMENTS[ENVIRONMENT];
const CONFIRM_FLAG = ENVIRONMENT === 'PRODUCCION' ? '--confirm-prod=SII-ISSSSPEA-PROD' : '--confirm-quality=SII-ISSSSPEA';
if (EXECUTE && !process.argv.includes(CONFIRM_FLAG)) throw new Error(`CONFIRMACION_REQUERIDA:${CONFIRM_FLAG}`);

process.env.SQLSERVER_DB = TARGET.sqlDatabase;
process.env.FIREBIRD_DATABASE = TARGET.firebirdDatabase;
assertDatabaseEnvironment(ENVIRONMENT, process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');

/** Documento logico a partir del titulo/nombre del archivo. */
function documentoLogico(texto: string): string {
  const limpio = texto.replace(/^\d+_/, '');
  if (/^CURP/i.test(limpio)) return 'CURP';
  if (/Carta_Testamentaria/i.test(limpio)) return 'CARTA_TESTAMENTARIA';
  if (/Solicitud_de_Alta/i.test(limpio)) return 'SOLICITUD_ALTA';
  if (/Entrega_del_Rendimiento/i.test(limpio)) return 'ENTREGA_RENDIMIENTO';
  return limpio;
}

interface Fila { ArchivoId: number; Titulo: string; FileName: string; StoragePath: string | null; CreatedAt: Date }

const pool = await connectDatabase();
try {
  const base = String((await pool.request().query('SELECT DB_NAME() AS n')).recordset[0]?.n ?? '');
  assert.equal(base, TARGET.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  const filas = (await pool.request()
    .input('curp', sql.Char(18), CURP)
    .query(`SELECT ArchivoId, Titulo, FileName, StoragePath, CreatedAt
            FROM doc.ExpedienteArchivo WHERE CURP=@curp ORDER BY CreatedAt, ArchivoId`)).recordset as Fila[];

  console.log(`CURP ${CURP}: ${filas.length} archivos registrados en ${base}`);

  const grupos = new Map<string, Fila[]>();
  for (const fila of filas) {
    const clave = documentoLogico(fila.Titulo);
    grupos.set(clave, [...(grupos.get(clave) ?? []), fila]);
  }

  const conservar: Fila[] = [];
  const eliminar: Fila[] = [];
  for (const [clave, lista] of grupos) {
    const [primero, ...resto] = lista;
    conservar.push(primero);
    eliminar.push(...resto);
    console.log(`- ${clave.padEnd(22)} total=${String(lista.length).padStart(2)} conservar=${primero.ArchivoId} eliminar=[${resto.map((r) => r.ArchivoId).join(',')}]`);
  }

  console.log(`\nResumen: conservar=${conservar.length} eliminar=${eliminar.length}`);

  if (!EXECUTE) {
    console.log('MODO PREVIEW. Ejecutar con --execute y confirmacion para eliminar duplicados.');
  } else if (eliminar.length === 0) {
    console.log('SIN_DUPLICADOS_POR_ELIMINAR');
  } else {
    const ids = eliminar.map((r) => r.ArchivoId);
    const respaldo = `doc.BAK_ExpedienteArchivo_dup_${CURP}_20261117`;
    const existencia = (await pool.request().query(`SELECT OBJECT_ID('${respaldo}') AS id`)).recordset[0]?.id;
    if (existencia === null || existencia === undefined) {
      await pool.request().input('curp', sql.Char(18), CURP).query(`SELECT * INTO ${respaldo} FROM doc.ExpedienteArchivo WHERE CURP=@curp`);
    }

    const transaccion = pool.transaction();
    await transaccion.begin();
    try {
      const borrado = await transaccion.request()
        .input('ids', sql.NVarChar(sql.MAX), ids.join(','))
        .query('DELETE FROM doc.ExpedienteArchivo WHERE ArchivoId IN (SELECT CAST(value AS bigint) FROM STRING_SPLIT(@ids, \',\'))');
      await transaccion.commit();
      console.log(`ELIMINADOS: ${borrado.rowsAffected[0]} (respaldo en ${respaldo})`);
      console.log(JSON.stringify({ eliminados: ids, storagePaths: eliminar.map((r) => r.StoragePath).filter(Boolean) }, null, 2));
    } catch (error) {
      await transaccion.rollback();
      throw error;
    }

    const restantes = (await pool.request().input('curp', sql.Char(18), CURP)
      .query('SELECT ArchivoId FROM doc.ExpedienteArchivo WHERE CURP=@curp ORDER BY ArchivoId')).recordset as Array<{ ArchivoId: number }>;
    console.log(`RESTANTES: ${restantes.map((r) => r.ArchivoId).join(',')}`);
  }
} finally {
  await closeDatabaseConnection();
}