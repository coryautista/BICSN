import assert from 'node:assert/strict';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

const args = new Set(process.argv.slice(2));
const execute = args.has('--execute');
assert.ok(args.has('--confirm-production=SII-ISSSSPEA-PROD'), 'CONFIRMACION_PRODUCTIVA_REQUERIDA');
assert.ok(args.has('--confirm-sql-only'), 'CONFIRMACION_SQL_ONLY_REQUERIDA');
assert.ok(args.has('--confirm-firebird-preverified=AFILIADOS'), 'CONFIRMACION_FIREBIRD_PREVERIFICADO_REQUERIDA');

process.env.ACTIVE_DATABASE_ENVIRONMENT = 'PRODUCCION';
process.env.SQLSERVER_DB = DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase;
process.env.FIREBIRD_DATABASE = DATABASE_ENVIRONMENTS.PRODUCCION.firebirdDatabase;
process.env.AJUSTES_OPERATIVOS_EXECUTE_ENABLED = execute ? 'true' : 'false';
assertDatabaseEnvironment('PRODUCCION', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const mssql = await import('../src/db/mssql.js');
const { AjustesOperativosRepository } = await import('../src/modules/ajustesOperativos/infrastructure/persistence/AjustesOperativosRepository.js');
const pool = await mssql.connectDatabase();
try {
  const repo = new AjustesOperativosRepository();
  const scope = { entidadId: 1, org0: '04', org1: '24', org2: '01', org3: '01' };
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  let preview: Record<string, any>;
  try {
    const database = await new sql.Request(transaction).query('SELECT DB_NAME() AS Nombre');
    assert.equal(String(database.recordset[0]?.Nombre), DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase, 'DESTINO_SQL_INVALIDO');
    preview = await repo.cargarEstadoPreview(transaction, scope, 83);
    AjustesOperativosRepository.validarEstadoParaReversion(preview);
  } finally {
    await transaction.rollback().catch(() => undefined);
  }

  const hash = AjustesOperativosRepository.calcularEvidenciaHash(preview);
  const detailCheck = await pool.request()
    .input('DetalleId', sql.BigInt, preview.nomina.detalleId)
    .input('CargaId', sql.BigInt, preview.nomina.cargaId)
    .query(`SELECT d.Id DetalleIdReal,d.CargaId CargaIdReal,d.Lote,c.TipoCarga,c.EsVigente,c.Estatus
      FROM dbo.NominaAplicacionQnalDetalle d JOIN dbo.NominaAplicacionQnalCarga c ON c.Id=d.CargaId
      WHERE d.Id=@DetalleId OR d.CargaId=@CargaId
      ORDER BY d.Id DESC;`);
  console.log(JSON.stringify({ previewDetalleId: preview.nomina.detalleId, previewCargaId: preview.nomina.cargaId,
    coincidencias: detailCheck.recordset.map((row: any) => ({ detalleId: Number(row.DetalleIdReal), cargaId: Number(row.CargaIdReal),
      lote: row.Lote == null ? null : String(row.Lote).trim(), tipoCarga: String(row.TipoCarga).trim() })) }, null, 2));
  assert.equal(detailCheck.recordset.length, 1, 'DETALLE_NOMINA_CAMBIO_ANTES_DE_EJECUTAR');
  const detail = detailCheck.recordset[0];
  console.log(JSON.stringify({ execute, database: DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase,
    movimientoId: 83, afiliadoId: preview.movimiento.afiliadoId, periodo: preview.movimiento.periodo,
    elegible: true, detalleNomina: { lote: detail.Lote == null ? null : String(detail.Lote).trim(),
      tipoCarga: String(detail.TipoCarga).trim(), esVigente: Boolean(detail.EsVigente), estatus: String(detail.Estatus).trim() },
    evidenciaHash: hash }, null, 2));
  if (!execute) {
    console.log('REVERSION_BAJA_1926_PRODUCCION_DRY_RUN_OK');
    process.exitCode = 0;
  } else {
    const result = await repo.revertirBajaSql({
      scope, movimientoId: 83,
      motivo: 'Reversion de baja incorrecta solicitada mediante grupo institucional de WhatsApp; reactivacion Firebird confirmada previamente por DBA.',
      ticket: 'WHATSAPP-GRUPO-SISTEMAS-20261014', actor: 'omg',
      idempotencyKey: 'BA-1926-04-24-001-SQL-20261014', evidenciaHash: hash,
      userAgent: 'script/revertir-baja-1926-produccion-sql',
      firebirdPreconfirmado: {
        destino: 'AFILIADOS',
        detalle: 'AFILIADOS verificado previamente en Produccion: INTERNO 85013, organica 04/24/01/01, ACTIVO=A. Sin escritura Firebird en esta operacion.',
      },
    });
    const verification = await pool.request().input('Uuid', sql.UniqueIdentifier, result.operacionUuid).query(`
      SELECT o.OperacionUuid,o.MovimientoId,o.Periodo,v.EstadoActual
      FROM ajustes.Operacion o JOIN ajustes.vOperacionEstado v ON v.OperacionId=o.OperacionId
      WHERE o.OperacionUuid=@Uuid;
      SELECT a.numValidacion,a.afiliadosComplete,m.estatus MovimientoEstatus
      FROM afi.Afiliado a JOIN afi.Movimiento m ON m.afiliadoId=a.id
      WHERE a.id=84 AND m.id=83;
    `);
    const operation = verification.recordsets[0][0];
    const state = verification.recordsets[1][0];
    assert.equal(String(operation.EstadoActual), 'FIREBIRD_CONFIRMADO');
    assert.equal(Number(state.numValidacion), 6);
    assert.equal(Number(state.afiliadosComplete), 0);
    assert.equal(String(state.MovimientoEstatus).trim(), 'C');
    console.log(JSON.stringify({ operacionUuid: result.operacionUuid, estado: operation.EstadoActual,
      afiliado: { numValidacion: Number(state.numValidacion), afiliadosComplete: Number(state.afiliadosComplete) },
      movimiento: { id: 83, estatus: String(state.MovimientoEstatus).trim() },
      nominaDetalleId: result.nominaDetalleId, nominaCargaEliminada: result.nominaCargaEliminada,
      afectacionId: result.afectacionId }, null, 2));
    console.log('REVERSION_BAJA_1926_PRODUCCION_SQL_OK');
  }
} finally {
  await mssql.closeDatabaseConnection();
}
