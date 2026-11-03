/**
 * Verificación de solo lectura del reporte REVISA por afiliado en Calidad.
 * No escribe en SQL Server ni en Firebird.
 *
 *   tsx scripts/verify-revision-por-afiliado-calidad.ts 1526
 */
const SQL_DATABASE = 'SII-ISSSSPEA';
const FIREBIRD_DATABASE = '/db/db/dbQna1426.fdb';
process.env.SQLSERVER_DB = SQL_DATABASE;
process.env.FIREBIRD_DATABASE = FIREBIRD_DATABASE;
process.env.FIREBIRD_READ_ONLY = 'true';

const periodo = process.argv[2] ?? '1526';

const { assertDatabaseEnvironment } = await import('../src/config/databaseEnvironments.js');
assertDatabaseEnvironment('CALIDAD', SQL_DATABASE, FIREBIRD_DATABASE);

const [{ connectDatabase, closeDatabaseConnection }, { RevisionRepository }, { RevisionPorAfiliadoRepository }, { ObtenerRevisionPorAfiliadoQuery }] =
  await Promise.all([
    import('../src/db/mssql.js'),
    import('../src/modules/reportes/revision/infrastructure/persistence/RevisionRepository.js'),
    import('../src/modules/reportes/revision/infrastructure/persistence/RevisionPorAfiliadoRepository.js'),
    import('../src/modules/reportes/revision/application/queries/ObtenerRevisionPorAfiliadoQuery.js'),
  ]);

const pool = await connectDatabase();
const query = new ObtenerRevisionPorAfiliadoQuery(
  new RevisionRepository(pool),
  new RevisionPorAfiliadoRepository(pool),
);

const resultado = await query.execute({ org0: '04', org1: '24', org2: '01', org3: '01', periodo });

if (!resultado) {
  console.log(JSON.stringify({ periodo, resultado: 'SIN_REVISA' }, null, 2));
} else {
  console.log(JSON.stringify({
    periodo,
    estatus: resultado.estatusProceso,
    conceptosRevisa: resultado.conceptosRevisa.length,
    afiliados: resultado.afiliados.length,
    conceptos: resultado.conceptos,
    advertencias: resultado.advertencias,
    muestra: resultado.afiliados.slice(0, 2),
  }, null, 2));
}

await closeDatabaseConnection();
