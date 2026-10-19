import type { ImportesRevision, RevisionTarea } from '../modules/reportes/revision/domain/Revision.types.js';
import { DATABASE_ENVIRONMENTS, PRODUCTION_FIREBIRD_TARGETS, assertDatabaseEnvironment } from '../config/databaseEnvironments.js';

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-production=SII-ISSSSPEA-PROD');
const periodo = '1926';

if (execute && !confirmed) {
  throw new Error('CONFIRMACION_REQUERIDA:--confirm-production=SII-ISSSSPEA-PROD');
}

process.env.ACTIVE_DATABASE_ENVIRONMENT = 'PRODUCCION';
process.env.FIREBIRD_READ_ONLY = 'true';

const [{ connectDatabase, closeDatabaseConnection, sql }, firebird, configModule, revisionModule] = await Promise.all([
  import('../db/mssql.js'),
  import('../db/firebird.js'),
  import('../config/env.js'),
  import('../modules/reportes/revision/infrastructure/persistence/RevisionRepository.js')
]);

assertDatabaseEnvironment(
  'PRODUCCION',
  configModule.env.sql.database,
  configModule.env.firebird.database
);
if (
  configModule.env.firebird.host !== PRODUCTION_FIREBIRD_TARGETS.AFILIADOS.host
  || configModule.env.firebird.database !== PRODUCTION_FIREBIRD_TARGETS.AFILIADOS.database
) {
  throw new Error('FIREBIRD_PRODUCCION_INVALIDO: se requiere AFILIADOS');
}

const pool = await connectDatabase();
const resultados: Array<Record<string, unknown>> = [];

try {
  const tareas = await pool.request()
    .input('periodo', sql.Char(4), periodo)
    .query(`
      WITH Ultimas AS (
        SELECT t.IdRevisionTarea,t.Organica0,t.Organica1,t.Organica2,t.Organica3,
          t.Periodo,t.UsuarioId,t.LiquidacionSnapshotId,
          ROW_NUMBER() OVER(PARTITION BY t.Organica0,t.Organica1,t.Organica2,t.Organica3,t.Periodo
            ORDER BY t.IdRevisionTarea DESC) rn
        FROM conciliacion.RevisionTarea t
        WHERE t.Estatus='COMPLETADA' AND t.Periodo=@periodo
      )
      SELECT u.*,r.IdRevision,r.Usuario,
        r.CAIR,r.FRA,r.FRE,r.PRESTACIONES,r.FH,r.FV,r.VIVIENDA,r.FAA,r.FAE,r.FAT,r.FAI
      FROM Ultimas u
      JOIN conciliacion.Revision r ON r.Organica0=u.Organica0 AND r.Organica1=u.Organica1
        AND r.Organica2=u.Organica2 AND r.Organica3=u.Organica3 AND r.Periodo=u.Periodo
      JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision AND c.numeroConcepto=6
      WHERE u.rn=1
      ORDER BY u.Organica0,u.Organica1,u.Organica2,u.Organica3;
    `);

  if (tareas.recordset.length === 0) throw new Error('REVISION_CONCEPTO6_1926_NO_ENCONTRADA');
  const revisionRepo = new revisionModule.RevisionRepository(pool);

  for (const row of tareas.recordset) {
    const tarea: RevisionTarea = {
      idRevisionTarea: Number(row.IdRevisionTarea),
      org0: String(row.Organica0).trim(),
      org1: String(row.Organica1).trim(),
      org2: String(row.Organica2).trim(),
      org3: String(row.Organica3).trim(),
      periodo,
      usuarioId: String(row.Usuario || row.UsuarioId || '').trim(),
      intentos: 0,
      claimToken: '',
      liquidacionSnapshotId: row.LiquidacionSnapshotId == null ? null : String(row.LiquidacionSnapshotId)
    };
    if (!tarea.usuarioId) throw new Error(`REVISION_TAREA_SIN_USUARIO:${tarea.org0}/${tarea.org1}/${tarea.org2}/${tarea.org3}`);

    const actual = mapearImportes(row);
    const calculado = await revisionRepo.calcularTraspasos(tarea);
    const operacionPrevista = mismosImportes(actual, calculado.importes) ? 'SIN_CAMBIOS' : 'UPDATE';
    const guardado = execute
      ? (await revisionRepo.guardarRevisiones([{ tarea, numeroConcepto: 6, importes: calculado.importes }]))[0]
      : null;
    resultados.push({
      organica: `${tarea.org0}/${tarea.org1}/${tarea.org2}/${tarea.org3}`,
      periodo,
      idRevision: Number(row.IdRevision),
      registrosOrigen: calculado.registros,
      operacion: guardado?.operacion ?? operacionPrevista,
      idRevisionHistorico: guardado?.idRevisionHistorico,
      importesActuales: actual,
      importesCalculados: calculado.importes
    });
  }

  console.log(JSON.stringify({
    mode: execute ? 'EXECUTE' : 'PREVIEW',
    database: configModule.env.sql.database,
    firebird: `${configModule.env.firebird.host}:${configModule.env.firebird.database}`,
    periodo,
    tareas: resultados.length,
    actualizadas: resultados.filter((item) => item.operacion === 'UPDATE').length,
    sinCambios: resultados.filter((item) => item.operacion === 'SIN_CAMBIOS').length,
    resultados
  }, null, 2));
  console.log(`REVISION_TRASPASO_1926_${execute ? 'REPROCESADA' : 'PREVIEW'}_OK`);
} finally {
  await Promise.allSettled([firebird.closeFirebirdPool(), closeDatabaseConnection()]);
}

function mapearImportes(row: Record<string, unknown>): ImportesRevision {
  return {
    CAIR: redondear(row.CAIR), FRA: redondear(row.FRA), FRE: redondear(row.FRE),
    PRESTACIONES: redondear(row.PRESTACIONES), FH: redondear(row.FH), FV: redondear(row.FV),
    VIVIENDA: redondear(row.VIVIENDA), FAA: redondear(row.FAA), FAE: redondear(row.FAE),
    FAT: redondear(row.FAT), FAI: redondear(row.FAI)
  };
}

function mismosImportes(actual: ImportesRevision, calculado: ImportesRevision): boolean {
  return Object.keys(actual).every((fondo) => actual[fondo as keyof ImportesRevision] === calculado[fondo as keyof ImportesRevision]);
}

function redondear(value: unknown): number {
  return Math.round(Number(value || 0) * 100) / 100;
}
