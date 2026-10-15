import assert from 'node:assert/strict';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

process.env.ACTIVE_DATABASE_ENVIRONMENT = 'PRODUCCION';
process.env.SQLSERVER_DB = DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase;
process.env.FIREBIRD_DATABASE = DATABASE_ENVIRONMENTS.PRODUCCION.firebirdDatabase;
assertDatabaseEnvironment('PRODUCCION', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const mssql = await import('../src/db/mssql.js');
const pool = await mssql.connectDatabase();
try {
  const result = await pool.request()
    .input('Uuid', sql.UniqueIdentifier, '18a52c34-ba1c-4dca-b963-bb329a6541c9')
    .query(`
      SELECT DB_NAME() BaseSql,a.numValidacion,a.afiliadosComplete,m.estatus MovimientoEstatus
      FROM afi.Afiliado a JOIN afi.Movimiento m ON m.afiliadoId=a.id WHERE a.id=84 AND m.id=83;
      SELECT COUNT(*) Detalles FROM dbo.NominaAplicacionQnalDetalle WHERE Id=2199;
      SELECT COUNT(*) Cargas FROM dbo.NominaAplicacionQnalCarga WHERE Id=29;
      SELECT AplicacionMovimientosTotal Total,AplicacionMovimientosAplicados Aplicados,
        AplicacionMovimientosCancelados Cancelados,AplicacionMovimientosObservaciones Observaciones
      FROM afec.BitacoraAfectacionOrg WHERE AfectacionId=20063;
      SELECT e.TipoEvento FROM ajustes.OperacionEvento e JOIN ajustes.Operacion o ON o.OperacionId=e.OperacionId
      WHERE o.OperacionUuid=@Uuid ORDER BY e.OperacionEventoId;
      SELECT v.EstadoActual FROM ajustes.vOperacionEstado v WHERE v.OperacionUuid=@Uuid;
    `);
  const [identity, details, loads, audit, events, operation] = result.recordsets as any[][];
  assert.equal(String(identity[0].BaseSql), DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase);
  assert.equal(Number(identity[0].numValidacion), 6);
  assert.equal(Number(identity[0].afiliadosComplete), 0);
  assert.equal(String(identity[0].MovimientoEstatus).trim(), 'C');
  assert.equal(Number(details[0].Detalles), 0);
  assert.equal(Number(loads[0].Cargas), 0);
  assert.equal(String(operation[0].EstadoActual), 'FIREBIRD_CONFIRMADO');
  console.log(JSON.stringify({
    database: identity[0].BaseSql,
    afiliado: { numValidacion: Number(identity[0].numValidacion), afiliadosComplete: Number(identity[0].afiliadosComplete) },
    movimientoEstatus: String(identity[0].MovimientoEstatus).trim(),
    detalleNominaExiste: Number(details[0].Detalles) > 0,
    cargaNominaExiste: Number(loads[0].Cargas) > 0,
    bitacora: { total: Number(audit[0].Total), aplicados: Number(audit[0].Aplicados), cancelados: Number(audit[0].Cancelados) },
    eventos: events.map((row) => String(row.TipoEvento).trim()),
    estado: String(operation[0].EstadoActual),
  }, null, 2));
  console.log('VERIFICACION_BAJA_1926_PRODUCCION_SQL_OK');
} finally {
  await mssql.closeDatabaseConnection();
}
