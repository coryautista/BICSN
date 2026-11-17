import 'dotenv/config';
import assert from 'node:assert/strict';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

/**
 * Audita las secuencias afi.seq_afi_* contra el MAX(id) de su tabla.
 * Una secuencia rezagada (current_value <= MAX(id)) provoca PK duplicada en el
 * siguiente INSERT (caso real: PK_Movimiento con id 70 en Calidad).
 *
 *   tsx scripts/auditar-secuencias-afi.ts                                   (auditoria Calidad)
 *   tsx scripts/auditar-secuencias-afi.ts --environment=PRODUCCION          (auditoria Produccion)
 *   tsx scripts/auditar-secuencias-afi.ts --fix --confirm-quality=SII-ISSSSPEA
 *   tsx scripts/auditar-secuencias-afi.ts --environment=PRODUCCION --fix --confirm-prod=SII-ISSSSPEA-PROD
 */
const FIX = process.argv.includes('--fix');
const ENVIRONMENT = (process.argv.find((arg) => arg.startsWith('--environment='))?.split('=')[1] ?? 'CALIDAD').toUpperCase();
if (ENVIRONMENT !== 'CALIDAD' && ENVIRONMENT !== 'PRODUCCION') {
  throw new Error(`AMBIENTE_NO_PERMITIDO:${ENVIRONMENT}`);
}
const CONFIRM_FLAG = ENVIRONMENT === 'PRODUCCION' ? '--confirm-prod=SII-ISSSSPEA-PROD' : '--confirm-quality=SII-ISSSSPEA';
if (FIX && !process.argv.includes(CONFIRM_FLAG)) {
  throw new Error(`CONFIRMACION_REQUERIDA:${CONFIRM_FLAG}`);
}
const TARGET = DATABASE_ENVIRONMENTS[ENVIRONMENT];

process.env.SQLSERVER_DB = TARGET.sqlDatabase;
process.env.FIREBIRD_DATABASE = TARGET.firebirdDatabase;
assertDatabaseEnvironment(ENVIRONMENT, process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');

interface Secuencia {
  secuencia: string;
  tabla: string;
  valorActual: number;
  maxId: number;
  estado: 'OK' | 'REZAGADA';
  accion: 'NINGUNA' | 'REALINEADA' | 'REQUIERE_DBA';
}

const MAPEO: Array<{ secuencia: string; tabla: string }> = [
  { secuencia: 'seq_afi_Afiliado_id', tabla: 'Afiliado' },
  { secuencia: 'seq_afi_AfiliadoOrg_id', tabla: 'AfiliadoOrg' },
  { secuencia: 'seq_afi_Movimiento_id', tabla: 'Movimiento' },
  { secuencia: 'seq_afi_TipoMovimiento_id', tabla: 'TipoMovimiento' },
];

const pool = await connectDatabase();
const resultados: Secuencia[] = [];

try {
  const database = String((await pool.request().query('SELECT DB_NAME() AS Nombre')).recordset[0]?.Nombre ?? '');
  assert.equal(database, TARGET.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  for (const { secuencia, tabla } of MAPEO) {
    const actual = Number(
      (await pool.request()
        .input('secuencia', sql.NVarChar(256), secuencia)
        .query('SELECT CAST(current_value AS bigint) AS valor FROM sys.sequences WHERE schema_id = SCHEMA_ID(\'afi\') AND name = @secuencia'))
        .recordset[0]?.valor ?? NaN,
    );
    assert.ok(Number.isFinite(actual), `SECUENCIA_INEXISTENTE:${secuencia}`);

    const maxId = Number(
      (await pool.request().query(`SELECT ISNULL(MAX(id), 0) AS maxId FROM afi.${tabla}`)).recordset[0]?.maxId ?? 0,
    );

    const estado: Secuencia['estado'] = actual < maxId ? 'REZAGADA' : 'OK';
    let accion: Secuencia['accion'] = 'NINGUNA';

    if (estado === 'REZAGADA') {
      if (!FIX) {
        accion = 'NINGUNA';
      } else {
        const reinicio = maxId + 1;
        try {
          await pool.request().query(`ALTER SEQUENCE afi.${secuencia} RESTART WITH ${reinicio}`);
          accion = 'REALINEADA';
        } catch (error) {
          accion = 'REQUIERE_DBA';
          console.error(`[${secuencia}] ALTER_SEQUENCE_FALLIDO: ${(error as Error).message}`);
        }
      }
    }

    resultados.push({ secuencia, tabla, valorActual: actual, maxId, estado, accion });
    const etiqueta = estado === 'OK' ? 'OK' : `REZAGADA (siguiente INSERT chocaria)`;
    console.log(`${secuencia.padEnd(32)} actual=${String(actual).padStart(8)} maxId=${String(maxId).padStart(8)} -> ${etiqueta}${accion === 'NINGUNA' ? '' : ` [${accion}]`}`);
  }

  const rezagadas = resultados.filter((r) => r.estado === 'REZAGADA');
  console.log('');
  console.log(JSON.stringify({
    ambiente: ENVIRONMENT,
    base: TARGET.sqlDatabase,
    modo: FIX ? 'FIX' : 'AUDITORIA',
    secuencias: resultados,
    rezagadas: rezagadas.length,
    realineadas: resultados.filter((r) => r.accion === 'REALINEADA').length,
    requiereDba: resultados.filter((r) => r.accion === 'REQUIERE_DBA').length,
  }, null, 2));

  if (rezagadas.length > 0 && !FIX) {
    console.log('RESULTADO_SECUENCIAS_REZAGADAS (ejecutar con --fix y confirmacion para realinear)');
  } else if (rezagadas.length > 0) {
    console.log('RESULTADO_REALINEACION_APLICADA');
  } else {
    console.log('RESULTADO_SECUENCIAS_OK');
  }
} finally {
  await closeDatabaseConnection();
}