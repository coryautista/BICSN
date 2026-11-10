import 'dotenv/config';
import assert from 'node:assert/strict';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

/**
 * Registra en Calidad la QNA que Firebird tiene, cuando la entidad no tiene
 * bitácora previa. Replica la lógica del endpoint oficial
 * POST /aplicaciones-qna/sincronizar-periodo-trabajo usando la QNA leída con el
 * usuario técnico (los usuarios de entidad aún no tienen permisos completos en
 * Firebird: falta GRANT sobre FECHAS_APLICACION).
 *
 *   tsx scripts/sincronizar-periodo-entidades-calidad.ts            (preview)
 *   tsx scripts/sincronizar-periodo-entidades-calidad.ts --execute --confirm-quality=SII-ISSSSPEA
 */
const EXECUTE = process.argv.includes('--execute');
const CONFIRMED = process.argv.includes('--confirm-quality=SII-ISSSSPEA');
const QUALITY = DATABASE_ENVIRONMENTS.CALIDAD;
const ENTIDADES = [
  { org1: 'B0', nombre: 'AGEEA' },
  { org1: '56', nombre: 'SESA' },
  { org1: '26', nombre: 'UTC' },
  { org1: '57', nombre: 'UTMA' },
] as const;

if (EXECUTE && !CONFIRMED) throw new Error('CONFIRMACION_REQUERIDA:--confirm-quality=SII-ISSSSPEA');

process.env.SQLSERVER_DB = QUALITY.sqlDatabase;
process.env.FIREBIRD_DATABASE = QUALITY.firebirdDatabase;
process.env.FIREBIRD_ROLE = 'R_DETERMINA';
process.env.FIREBIRD_READ_ONLY = 'true';
assertDatabaseEnvironment('CALIDAD', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const [{ connectDatabase, closeDatabaseConnection }, firebird] = await Promise.all([
  import('../src/db/mssql.js'),
  import('../src/db/firebird.js'),
]);

async function qnaFirebird(org1: string): Promise<string> {
  const rows = await firebird.executeTechnicalQuery(
    'SELECT QUINCENA FROM AP_G_APLICADO_TIPO(?,?,?,?)',
    ['04', org1, '01', '01'],
    120000,
  );
  const qna = String((rows[0] as any)?.QUINCENA ?? '').padStart(4, '0');
  if (!/^([0-1]\d|2[0-4])\d{2}$/.test(qna) || Number(qna.slice(0, 2)) < 1) {
    throw new Error(`QNA_FIREBIRD_INVALIDA:04/${org1}:${qna}`);
  }
  return qna;
}

const pool = await connectDatabase();
try {
  const database = String((await pool.request().query('SELECT DB_NAME() AS Nombre')).recordset[0]?.Nombre ?? '');
  assert.equal(database, QUALITY.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  const resumen: Array<Record<string, unknown>> = [];
  for (const entidad of ENTIDADES) {
    const qna = await qnaFirebird(entidad.org1);
    const quincena = Number(qna.slice(0, 2));
    const anio = 2000 + Number(qna.slice(2));
    const periodo = `${String(quincena).padStart(2, '0')}${String(anio).slice(-2)}`;

    const actual = await pool.request()
      .input('org0', sql.Char(2), '04')
      .input('org1', sql.Char(2), entidad.org1)
      .input('quincena', sql.TinyInt, quincena)
      .input('anio', sql.SmallInt, anio)
      .query(`
        SELECT TOP 1 AfectacionId FROM afec.BitacoraAfectacionOrg
        WHERE Entidad='AFILIADOS' AND Org0=@org0 AND Org1=@org1 AND Quincena=@quincena AND Anio=@anio
        ORDER BY CreatedAt DESC;`);

    if (actual.recordset.length > 0) {
      resumen.push({ entidad: entidad.nombre, org1: entidad.org1, periodo, accion: 'OMITIDA_YA_EXISTE' });
      continue;
    }

    const pendiente = await pool.request()
      .input('org0', sql.Char(2), '04')
      .input('org1', sql.Char(2), entidad.org1)
      .input('quincena', sql.TinyInt, quincena)
      .input('anio', sql.SmallInt, anio)
      .query(`
        WITH UltimaQnaAnterior AS (
          SELECT TOP 1 AfectacionId, Quincena, Anio, Accion
          FROM afec.BitacoraAfectacionOrg
          WHERE Entidad='AFILIADOS' AND Org0=@org0 AND Org1=@org1
            AND (Anio < @anio OR (Anio = @anio AND Quincena < @quincena))
          ORDER BY Anio DESC, Quincena DESC, CreatedAt DESC
        )
        SELECT Quincena, Anio, Accion FROM UltimaQnaAnterior b
        WHERE b.Accion <> 'TERMINADO' OR NOT EXISTS (
          SELECT 1 FROM pagos.LineaCapturaPeriodo l
          WHERE l.Org0=@org0 AND l.Org1=@org1
            AND l.Periodo = RIGHT('0' + CONVERT(VARCHAR(2), b.Quincena), 2) + RIGHT(CONVERT(VARCHAR(4), b.Anio), 2)
        );`);

    if (pendiente.recordset.length > 0) {
      const p = pendiente.recordset[0];
      resumen.push({
        entidad: entidad.nombre, org1: entidad.org1, periodo,
        accion: 'OMITIDA_QUINCENA_ANTERIOR_PENDIENTE',
        pendiente: `${String(p.Quincena).padStart(2, '0')}${String(p.Anio).slice(-2)}/${p.Accion}`,
      });
      continue;
    }

    if (!EXECUTE) {
      resumen.push({ entidad: entidad.nombre, org1: entidad.org1, periodo, accion: 'INSERTARIA' });
      continue;
    }

    const tx = new sql.Transaction(pool);
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      await new sql.Request(tx)
        .input('Entidad', sql.NVarChar(128), 'AFILIADOS')
        .input('Anio', sql.SmallInt, anio)
        .input('Quincena', sql.TinyInt, quincena)
        .input('OrgNivel', sql.TinyInt, 3)
        .input('Org0', sql.Char(2), '04')
        .input('Org1', sql.Char(2), entidad.org1)
        .input('Org2', sql.Char(2), '01')
        .input('Org3', sql.Char(2), '01')
        .input('Accion', sql.VarChar(20), 'APLICAR')
        .input('Resultado', sql.VarChar(10), 'OK')
        .input('Mensaje', sql.NVarChar(4000), `QNA ${qna} sincronizada desde Firebird`)
        .input('Usuario', sql.NVarChar(100), 'SINCRONIZACION_ADMIN')
        .input('AppName', sql.NVarChar(100), 'BICSN-SCRIPT')
        .input('Ip', sql.NVarChar(64), '127.0.0.1')
        .execute('afec.usp_RegistrarAfectacionOrg');
      await tx.commit();
      resumen.push({ entidad: entidad.nombre, org1: entidad.org1, periodo, accion: 'INSERTADA' });
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      resumen.push({
        entidad: entidad.nombre, org1: entidad.org1, periodo,
        accion: 'ERROR', detalle: error instanceof Error ? error.message : String(error),
      });
    }
  }

  console.log(JSON.stringify({ mode: EXECUTE ? 'EXECUTE' : 'PREVIEW', database, resumen }, null, 2));
  console.log(`SINCRONIZAR_PERIODO_ENTIDADES_CALIDAD_${EXECUTE ? 'OK' : 'PREVIEW_OK'}`);
} finally {
  await Promise.allSettled([closeDatabaseConnection(), firebird.closeFirebirdPool()]);
}
