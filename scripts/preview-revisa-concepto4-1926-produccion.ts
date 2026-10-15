import assert from 'node:assert/strict';
import { DATABASE_ENVIRONMENTS } from '../src/config/databaseEnvironments.js';

process.env.ACTIVE_DATABASE_ENVIRONMENT = 'PRODUCCION';
process.env.SQLSERVER_DB = DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase;
const db = await import('../src/db/mssql.js');
const pool = await db.connectDatabase();
try {
  const result = await pool.request().query(`
    SELECT DB_NAME() BaseSql,r.IdRevision,r.Organica0,r.Organica1,r.Organica2,r.Organica3,r.Periodo,
      c.numeroConcepto,r.CAIR,r.FRA,r.FRE,r.PRESTACIONES,r.FH,r.FV,r.VIVIENDA,r.FAA,r.FAE,r.FAT,r.FAI,
      r.Estatus,r.Usuario,r.LiquidacionSnapshotId,r.FechaActualizacion
    FROM conciliacion.Revision r
    JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision
    WHERE r.Organica0='04' AND r.Organica1='24' AND r.Organica2='01' AND r.Organica3='01'
      AND r.Periodo='1926' AND c.numeroConcepto=4;
    SELECT IdRevisionTarea,Estatus FROM conciliacion.RevisionTarea
    WHERE Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01'
      AND Periodo='1926' AND Estatus IN ('PENDIENTE','PROCESANDO');
  `);
  assert.equal(result.recordsets[0].length, 1, `REVISION_CONCEPTO4_AMBIGUA_O_AUSENTE:${result.recordsets[0].length}`);
  assert.equal(result.recordsets[1].length, 0, 'REVISION_TIENE_TAREA_ACTIVA');
  console.log(JSON.stringify({ revision: result.recordsets[0][0], tareasActivas: result.recordsets[1] }, null, 2));
  console.log('REVISA_CONCEPTO4_1926_PRODUCCION_PREVIEW_OK');
} finally {
  await db.closeDatabaseConnection();
}
