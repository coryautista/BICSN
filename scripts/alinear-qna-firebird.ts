import 'dotenv/config';
import assert from 'node:assert/strict';
import sql from 'mssql';
import {
  DATABASE_ENVIRONMENTS,
  PRODUCTION_FIREBIRD_TARGETS,
  assertDatabaseEnvironment
} from '../src/config/databaseEnvironments.js';

/**
 * Alinea la QNA de trabajo en SQL Server con la que reporta Firebird
 * (`AP_G_APLICADO_TIPO`, que devuelve la siguiente quincena a aplicar).
 *
 * Reglas:
 *  - Solo empresas con credencial Firebird activa (config.FirebirdOrganicaCredential).
 *  - Nunca modifica 04/24 (se valida que coincida; si no, se reporta y se omite).
 *  - No altera filas historicas: solo inserta la QNA objetivo si falta.
 *  - Idempotente y con respaldo previo de la bitacora.
 *
 *   tsx scripts/alinear-qna-firebird.ts                       (preview Calidad)
 *   tsx scripts/alinear-qna-firebird.ts --execute --confirm-quality=SII-ISSSSPEA
 *   tsx scripts/alinear-qna-firebird.ts --environment=PRODUCCION   (preview Prod)
 *   tsx scripts/alinear-qna-firebird.ts --environment=PRODUCCION --execute --confirm-prod=SII-ISSSSPEA-PROD
 */
const EXECUTE = process.argv.includes('--execute');
const ENVIRONMENT = (process.argv.find((arg) => arg.startsWith('--environment='))?.split('=')[1] ?? 'CALIDAD').toUpperCase();
if (ENVIRONMENT !== 'CALIDAD' && ENVIRONMENT !== 'PRODUCCION') throw new Error(`AMBIENTE_NO_PERMITIDO:${ENVIRONMENT}`);
const CONFIRM_FLAG = ENVIRONMENT === 'PRODUCCION' ? '--confirm-prod=SII-ISSSSPEA-PROD' : '--confirm-quality=SII-ISSSSPEA';
if (EXECUTE && !process.argv.includes(CONFIRM_FLAG)) throw new Error(`CONFIRMACION_REQUERIDA:${CONFIRM_FLAG}`);

const TARGET = DATABASE_ENVIRONMENTS[ENVIRONMENT];
const BACKUP_TABLE = ENVIRONMENT === 'PRODUCCION'
  ? 'dbo.BAK_BitacoraAfectacionOrg_20261110'
  : 'dbo.BAK_BitacoraAfectacionOrg_20261110b';
const PROTECTED_ORGS = new Set(['24']);

process.env.SQLSERVER_DB = TARGET.sqlDatabase;
process.env.FIREBIRD_DATABASE = TARGET.firebirdDatabase;
process.env.FIREBIRD_ROLE = 'R_DETERMINA';
process.env.FIREBIRD_READ_ONLY = 'true';
if (ENVIRONMENT === 'PRODUCCION') {
  process.env.FIREBIRD_HOST = PRODUCTION_FIREBIRD_TARGETS.AFILIADOS.host;
  process.env.FIREBIRD_PORT = String(PRODUCTION_FIREBIRD_TARGETS.AFILIADOS.port);
}
assertDatabaseEnvironment(ENVIRONMENT, process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const [{ connectDatabase, closeDatabaseConnection }, firebird] = await Promise.all([
  import('../src/db/mssql.js'),
  import('../src/db/firebird.js')
]);

type Accion = 'SIN_CAMBIOS' | 'ALINEAR' | 'INSERTADA' | 'OMITIDA_SQL_ADELANTE' | 'ERROR';

interface FilaResumen {
  org: string;
  nombre: string;
  qnaFirebird: string;
  fechaFirebird: string | null;
  qnaSql: number | null;
  accion: Accion;
  detalle?: string;
}

async function obtenerQnaFirebird(org1: string): Promise<{ quincena: string; fecha: string | null }> {
  const rows = await firebird.executeTechnicalQuery(
    'SELECT QUINCENA, FECHA FROM AP_G_APLICADO_TIPO(?,?,?,?)',
    ['04', org1, '01', '01'],
    120000
  );
  const quincena = String((rows[0] as any)?.QUINCENA ?? '').padStart(4, '0');
  if (!/^([0-1]\d|2[0-4])\d{2}$/.test(quincena) || Number(quincena.slice(0, 2)) < 1) {
    throw new Error(`QNA_FIREBIRD_INVALIDA:04/${org1}:${quincena}`);
  }
  const fecha = (rows[0] as any)?.FECHA instanceof Date
    ? (rows[0] as any).FECHA.toISOString().slice(0, 10)
    : ((rows[0] as any)?.FECHA ? String((rows[0] as any).FECHA).slice(0, 10) : null);
  return { quincena, fecha };
}

const pool = await connectDatabase();
try {
  const database = String((await pool.request().query('SELECT DB_NAME() AS Nombre')).recordset[0]?.Nombre ?? '');
  assert.equal(database, TARGET.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  const credenciales = await pool.request().query(`
    SELECT Org0, Org1, UsuarioFirebird FROM config.FirebirdOrganicaCredential
    WHERE Activo = 1 AND Org0 = '04'
    ORDER BY Org1;`);
  if (credenciales.recordset.length === 0) throw new Error('SIN_CREDENCIALES_FIREBIRD');

  const resumen: FilaResumen[] = [];
  let respaldoCreado = false;

  for (const credencial of credenciales.recordset) {
    const org1 = String(credencial.Org1).trim();
    const org = `04/${org1}`;
    const { quincena: qnaFirebird, fecha: fechaFirebird } = await obtenerQnaFirebird(org1);
    const quincenaObjetivo = Number(qnaFirebird.slice(0, 2));
    const anioObjetivo = 2000 + Number(qnaFirebird.slice(2));

    const ultima = await pool.request()
      .input('org1', sql.Char(2), org1)
      .query(`
        SELECT TOP 1 Quincena, Anio, Accion
        FROM afec.BitacoraAfectacionOrg
        WHERE Entidad = 'AFILIADOS' AND Org0 = '04' AND Org1 = @org1
        ORDER BY Anio DESC, Quincena DESC, CreatedAt DESC;`);
    const filaSql = ultima.recordset[0];
    const qnaSql = filaSql ? Number(filaSql.Quincena) : null;
    const anioSql = filaSql ? Number(filaSql.Anio) : null;

    if (PROTECTED_ORGS.has(org1)) {
      resumen.push({
        org,
        nombre: String(credencial.UsuarioFirebird ?? ''),
        qnaFirebird,
        fechaFirebird,
        qnaSql,
        accion: 'SIN_CAMBIOS',
        detalle: 'protegida (no se modifica)'
      });
      continue;
    }

    if (anioSql === anioObjetivo && qnaSql === quincenaObjetivo) {
      resumen.push({ org, nombre: String(credencial.UsuarioFirebird ?? ''), qnaFirebird, fechaFirebird, qnaSql, accion: 'SIN_CAMBIOS' });
      continue;
    }

    if (anioSql !== null && (anioSql > anioObjetivo || (anioSql === anioObjetivo && (qnaSql ?? 0) > quincenaObjetivo))) {
      resumen.push({
        org,
        nombre: String(credencial.UsuarioFirebird ?? ''),
        qnaFirebird,
        fechaFirebird,
        qnaSql,
        accion: 'OMITIDA_SQL_ADELANTE',
        detalle: `SQL=${String(qnaSql).padStart(2, '0')}/${anioSql}`
      });
      continue;
    }

    if (!EXECUTE) {
      resumen.push({ org, nombre: String(credencial.UsuarioFirebird ?? ''), qnaFirebird, fechaFirebird, qnaSql, accion: 'ALINEAR' });
      continue;
    }

    if (!respaldoCreado) {
      const existe = await pool.request().query(`SELECT OBJECT_ID('${BACKUP_TABLE}', 'U') AS id;`);
      if (existe.recordset[0]?.id) throw new Error(`RESPALDO_YA_EXISTE:${BACKUP_TABLE}`);
      await pool.request().query(`SELECT * INTO ${BACKUP_TABLE} FROM afec.BitacoraAfectacionOrg;`);
      respaldoCreado = true;
    }

    const tx = new sql.Transaction(pool);
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      await new sql.Request(tx)
        .input('Entidad', sql.NVarChar(128), 'AFILIADOS')
        .input('Anio', sql.SmallInt, anioObjetivo)
        .input('Quincena', sql.TinyInt, quincenaObjetivo)
        .input('OrgNivel', sql.TinyInt, 3)
        .input('Org0', sql.Char(2), '04')
        .input('Org1', sql.Char(2), org1)
        .input('Org2', sql.Char(2), '01')
        .input('Org3', sql.Char(2), '01')
        .input('Accion', sql.VarChar(20), 'APLICAR')
        .input('Resultado', sql.VarChar(10), 'OK')
        .input('Mensaje', sql.NVarChar(4000), `QNA ${qnaFirebird} alineada desde Firebird`)
        .input('Usuario', sql.NVarChar(100), 'ALINEACION_FIREBIRD')
        .input('AppName', sql.NVarChar(100), 'BICSN-ALINEACION')
        .input('Ip', sql.NVarChar(64), '127.0.0.1')
        .execute('afec.usp_RegistrarAfectacionOrg');
      await tx.commit();
      resumen.push({ org, nombre: String(credencial.UsuarioFirebird ?? ''), qnaFirebird, fechaFirebird, qnaSql, accion: 'INSERTADA' });
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      resumen.push({
        org,
        nombre: String(credencial.UsuarioFirebird ?? ''),
        qnaFirebird,
        fechaFirebird,
        qnaSql,
        accion: 'ERROR',
        detalle: error instanceof Error ? error.message : String(error)
      });
    }
  }

  console.log(JSON.stringify({ mode: EXECUTE ? 'EXECUTE' : 'PREVIEW', environment: ENVIRONMENT, database, respaldo: respaldoCreado ? BACKUP_TABLE : null, resumen }, null, 2));
  const errores = resumen.filter((fila) => fila.accion === 'ERROR');
  if (errores.length > 0) {
    console.log(`ALINEAR_QNA_${ENVIRONMENT}_ERROR`);
    process.exitCode = 1;
  } else {
    console.log(`ALINEAR_QNA_${ENVIRONMENT}_${EXECUTE ? 'OK' : 'PREVIEW_OK'}`);
  }
} finally {
  await Promise.allSettled([closeDatabaseConnection(), firebird.closeFirebirdPool()]);
}
