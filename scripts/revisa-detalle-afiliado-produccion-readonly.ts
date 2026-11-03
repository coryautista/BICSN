/**
 * Validación de SOLO LECTURA en Producción: cuándo empezó a guardarse el
 * detalle por afiliado (liquidacion.QnaSnapshotDetalle) y qué cierre REVISA
 * tiene ese detalle vinculado.
 *
 * No abre conexión Firebird y no escribe en ninguna base.
 *
 *   tsx scripts/revisa-detalle-afiliado-produccion-readonly.ts
 */
import {
  DATABASE_ENVIRONMENTS,
  assertDatabaseEnvironment
} from '../src/config/databaseEnvironments.js';

const production = DATABASE_ENVIRONMENTS.PRODUCCION;
process.env.SQLSERVER_DB = production.sqlDatabase;
// Sólo se usa para pasar la validación de pareja; no se abre Firebird.
process.env.FIREBIRD_DATABASE = production.firebirdDatabase;
process.env.FIREBIRD_READ_ONLY = 'true';
assertDatabaseEnvironment('PRODUCCION', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const pool = await connectDatabase();

async function safeQuery(nombre: string, sqlText: string): Promise<unknown> {
  try {
    const resultado = await pool.request().query(sqlText);
    return resultado.recordset;
  } catch (error) {
    return { error: `${nombre}: ${error instanceof Error ? error.message : String(error)}` };
  }
}

try {
  const identidad = await safeQuery('identidad', `
    SELECT DB_NAME() AS BaseDatos,
      CAST(DATABASEPROPERTYEX(DB_NAME(), 'Updateability') AS VARCHAR(30)) AS Updateability;
  `);

  const existeTabla = await safeQuery('existencia', `
    SELECT
      CASE WHEN OBJECT_ID(N'liquidacion.QnaSnapshot', N'U') IS NULL THEN 0 ELSE 1 END AS QnaSnapshot,
      CASE WHEN OBJECT_ID(N'liquidacion.QnaSnapshotDetalle', N'U') IS NULL THEN 0 ELSE 1 END AS QnaSnapshotDetalle,
      CASE WHEN OBJECT_ID(N'liquidacion.QnaSnapshotOficialActual', N'U') IS NULL THEN 0 ELSE 1 END AS QnaSnapshotOficialActual,
      CASE WHEN OBJECT_ID(N'conciliacion.Revision', N'U') IS NULL THEN 0 ELSE 1 END AS Revision,
      CASE WHEN OBJECT_ID(N'conciliacion.RevisionTarea', N'U') IS NULL THEN 0 ELSE 1 END AS RevisionTarea,
      CASE WHEN OBJECT_ID(N'reportes.catalogoRevision', N'U') IS NULL THEN 0 ELSE 1 END AS CatalogoRevision;
  `);

  const snapshots = await safeQuery('snapshots', `
    SELECT s.LiquidacionSnapshotId, s.Anio, s.Quincena, s.VersionEsquema, s.Estado,
      LTRIM(RTRIM(s.Organica0)) + '-' + LTRIM(RTRIM(s.Organica1)) + '-' +
        LTRIM(RTRIM(s.Organica2)) + '-' + LTRIM(RTRIM(s.Organica3)) AS Ambito,
      (SELECT COUNT(*) FROM liquidacion.QnaSnapshotDetalle d WITH (NOLOCK)
        WHERE d.LiquidacionSnapshotId = s.LiquidacionSnapshotId) AS Detalles,
      CASE WHEN o.LiquidacionSnapshotId IS NULL THEN 0 ELSE 1 END AS EsOficial
    FROM liquidacion.QnaSnapshot s WITH (NOLOCK)
    LEFT JOIN liquidacion.QnaSnapshotOficialActual o WITH (NOLOCK)
      ON o.LiquidacionSnapshotId = s.LiquidacionSnapshotId
    ORDER BY s.Anio, s.Quincena, s.LiquidacionSnapshotId;
  `);

  const termometro = await safeQuery('termometro', `
    SELECT s.Anio, s.Quincena,
      COUNT(*) AS Snapshots,
      MAX(s.VersionEsquema) AS VersionMaxima,
      MIN(s.VersionEsquema) AS VersionMinima,
      SUM(d.Detalles) AS DetallesTotales,
      SUM(CASE WHEN d.Detalles > 0 THEN 1 ELSE 0 END) AS SnapshotsConDetalle
    FROM liquidacion.QnaSnapshot s WITH (NOLOCK)
    CROSS APPLY (
      SELECT COUNT(*) AS Detalles
      FROM liquidacion.QnaSnapshotDetalle x WITH (NOLOCK)
      WHERE x.LiquidacionSnapshotId = s.LiquidacionSnapshotId
    ) d
    GROUP BY s.Anio, s.Quincena
    ORDER BY s.Anio, s.Quincena;
  `);

  const revisionConcepto2 = await safeQuery('revisionConcepto2', `
    SELECT r.Periodo,
      CONVERT(VARCHAR(30), r.LiquidacionSnapshotId) AS SnapshotId,
      LTRIM(RTRIM(r.Organica0)) + '-' + LTRIM(RTRIM(r.Organica1)) + '-' +
        LTRIM(RTRIM(r.Organica2)) + '-' + LTRIM(RTRIM(r.Organica3)) AS Ambito,
      r.Estatus, s.Anio, s.Quincena, s.VersionEsquema,
      (SELECT COUNT(*) FROM liquidacion.QnaSnapshotDetalle d WITH (NOLOCK)
        WHERE d.LiquidacionSnapshotId = r.LiquidacionSnapshotId) AS Detalles
    FROM conciliacion.Revision r WITH (NOLOCK)
    INNER JOIN reportes.catalogoRevision c WITH (NOLOCK)
      ON c.idcatalogoRevision = r.IdCatalogoRevision
    LEFT JOIN liquidacion.QnaSnapshot s WITH (NOLOCK)
      ON s.LiquidacionSnapshotId = r.LiquidacionSnapshotId
    WHERE c.numeroConcepto = 2 AND c.activo = 1 AND r.Estatus = 'A'
    ORDER BY r.Periodo, r.Organica0, r.Organica1;
  `);

  const conciliacionConcepto2 = await safeQuery('conciliacionConcepto2', `
    SELECT r.Periodo,
      CONVERT(VARCHAR(30), r.LiquidacionSnapshotId) AS SnapshotId,
      COUNT(d.QnaSnapshotDetalleId) AS Filas,
      CAST(r.CAIR AS DECIMAL(19,2)) AS RevisaCair,
      CAST(SUM(CASE WHEN s.VersionEsquema >= 5 THEN d.CAIRFondoD6 ELSE d.CAIRD6 END) AS DECIMAL(19,2)) AS DetalleCair,
      CAST(r.FRA AS DECIMAL(19,2)) AS RevisaFra,
      CAST(SUM(d.FRAD6) AS DECIMAL(19,2)) AS DetalleFra,
      CAST(r.FRE AS DECIMAL(19,2)) AS RevisaFre,
      CAST(SUM(d.FRED6) AS DECIMAL(19,2)) AS DetalleFre,
      CAST(r.FH AS DECIMAL(19,2)) AS RevisaFh,
      CAST(SUM(d.FHD6) AS DECIMAL(19,2)) AS DetalleFh,
      CAST(r.FV AS DECIMAL(19,2)) AS RevisaFv,
      CAST(SUM(d.FVD6) AS DECIMAL(19,2)) AS DetalleFv,
      CAST(r.FAA AS DECIMAL(19,2)) AS RevisaFaa,
      CAST(SUM(d.FAAD6) AS DECIMAL(19,2)) AS DetalleFaa,
      CAST(r.FAE AS DECIMAL(19,2)) AS RevisaFae,
      CAST(SUM(d.FAED6) AS DECIMAL(19,2)) AS DetalleFae,
      CAST(r.FAT AS DECIMAL(19,2)) AS RevisaFat,
      CAST(SUM(d.FATD6) AS DECIMAL(19,2)) AS DetalleFat,
      CAST(r.FAI AS DECIMAL(19,2)) AS RevisaFai,
      CAST(SUM(d.FAID6) AS DECIMAL(19,2)) AS DetalleFai,
      s.VersionEsquema
    FROM conciliacion.Revision r WITH (NOLOCK)
    INNER JOIN reportes.catalogoRevision c WITH (NOLOCK)
      ON c.idcatalogoRevision = r.IdCatalogoRevision
    INNER JOIN liquidacion.QnaSnapshotDetalle d WITH (NOLOCK)
      ON d.LiquidacionSnapshotId = r.LiquidacionSnapshotId
    LEFT JOIN liquidacion.QnaSnapshot s WITH (NOLOCK)
      ON s.LiquidacionSnapshotId = r.LiquidacionSnapshotId
    WHERE c.numeroConcepto = 2 AND c.activo = 1 AND r.Estatus = 'A'
    GROUP BY r.Periodo, r.LiquidacionSnapshotId, s.VersionEsquema,
      r.CAIR, r.FRA, r.FRE, r.FH, r.FV, r.FAA, r.FAE, r.FAT, r.FAI
    ORDER BY r.Periodo;
  `);

  const revisionTareas = await safeQuery('revisionTareas', `
    SELECT r.Periodo,
      LTRIM(RTRIM(r.Organica0)) + '-' + LTRIM(RTRIM(r.Organica1)) + '-' +
        LTRIM(RTRIM(r.Organica2)) + '-' + LTRIM(RTRIM(r.Organica3)) AS Ambito,
      CONVERT(VARCHAR(30), r.LiquidacionSnapshotId) AS SnapshotId,
      r.Estatus, r.Intentos, r.FechaAlta, r.FechaFin
    FROM conciliacion.RevisionTarea r WITH (NOLOCK)
    ORDER BY r.Periodo, r.FechaAlta;
  `);

  console.log(JSON.stringify({
    check: 'REVISA_DETALLE_AFILIADO_PRODUCCION_READONLY',
    environment: 'PRODUCCION',
    sqlDatabase: production.sqlDatabase,
    readOnly: true,
    firebirdAbierto: false,
    identidad,
    existeTabla,
    termometro,
    snapshots,
    revisionConcepto2,
    conciliacionConcepto2,
    revisionTareas
  }, null, 2));
  console.log('REVISA_DETALLE_AFILIADO_PRODUCCION_READONLY_OK');
} finally {
  await closeDatabaseConnection();
}
