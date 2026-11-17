import 'dotenv/config';
import assert from 'node:assert/strict';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

/**
 * Verificacion READ-ONLY de la captura QNA para una orgánica ALFANUMERICA
 * (caso IAPEMI: 04/A2/01/01). No crea snapshots ni escribe en Firebird.
 *
 *   tsx scripts/verify-qna-captura-calidad-alfanumerica.ts
 *   tsx scripts/verify-qna-captura-calidad-alfanumerica.ts --quincena=20 --organica1=A2
 */
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const CALIDAD = DATABASE_ENVIRONMENTS.CALIDAD;
const scope = {
  entidadId: 1,
  anio: Number(arg('anio') ?? 2026),
  quincena: Number(arg('quincena') ?? 20),
  organica0: (arg('organica0') ?? '04').toUpperCase(),
  organica1: (arg('organica1') ?? 'A2').toUpperCase(),
  organica2: (arg('organica2') ?? '01').toUpperCase(),
  organica3: (arg('organica3') ?? '01').toUpperCase(),
};

process.env.SQLSERVER_DB = CALIDAD.sqlDatabase;
process.env.FIREBIRD_DATABASE = CALIDAD.firebirdDatabase;
process.env.FIREBIRD_READ_ONLY = 'true';
assertDatabaseEnvironment('CALIDAD', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

async function main(): Promise<void> {
  const [mssql, formulaModule, repositoryModule, captureModule] = await Promise.all([
    import('../src/db/mssql.js'),
    import('../src/modules/aportacionesFondos/infrastructure/persistence/FormulaCalculoRepository.js'),
    import('../src/modules/aportacionesFondos/infrastructure/persistence/AportacionFondoRepository.js'),
    import('../src/modules/liquidacionQna/application/queries/CaptureQnaTenDomainsQuery.js'),
  ]);
  const pool = await mssql.connectDatabase();

  try {
    const database = String((await pool.request().query('SELECT DB_NAME() AS BaseDatos')).recordset[0]?.BaseDatos ?? '');
    assert.equal(database, CALIDAD.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

    const contarSnapshots = async (): Promise<number> => Number(
      (await pool.request().query('SELECT COUNT(*) AS n FROM liquidacion.QnaSnapshot')).recordset[0]?.n ?? 0,
    );
    const antes = await contarSnapshots();

    const repository = new repositoryModule.AportacionFondoRepository(
      new formulaModule.FormulaCalculoRepository(pool),
    );
    const capture = await new captureModule.CaptureQnaTenDomainsQuery(repository).execute({
      ...scope,
      ambiente: 'CALIDAD',
      usuarioId: 'VALIDACION_READ_ONLY_ALFANUMERICA',
    });

    const despues = await contarSnapshots();
    assert.equal(despues, antes, 'la captura read-only no debe crear snapshots');

    const dominios = Object.entries(capture.fondos).map(([dominio, fondo]: [string, any]) => ({
      dominio,
      registros: Array.isArray(fondo?.rows) ? fondo.rows.length : null,
      totalA2: fondo?.totalA2 ?? null,
    }));

    console.log(JSON.stringify({
      ambiente: capture.ambiente,
      sqlDatabase: CALIDAD.sqlDatabase,
      firebirdDatabase: CALIDAD.firebirdDatabase,
      periodo: capture.periodo,
      organica: `${scope.organica0}-${scope.organica1}-${scope.organica2}-${scope.organica3}`,
      hipProcedure: capture.hipProcedure,
      readOnly: true,
      snapshotsAntes: antes,
      snapshotsDespues: despues,
      dominios,
      fuentes: capture.fuentes?.map((f: any) => ({ dominio: f.dominio, identificadorFuente: f.identificadorFuente })) ?? null,
    }, null, 2));
    console.log('QNA_CAPTURA_ALFANUMERICA_OK');
  } finally {
    await mssql.closeDatabaseConnection();
  }
}

main().catch((error) => {
  console.error('QNA_CAPTURA_ALFANUMERICA_FAIL');
  console.error(error);
  process.exit(1);
});