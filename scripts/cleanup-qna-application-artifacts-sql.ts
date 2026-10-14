import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment, requireProductionFirebirdTarget } from '../src/config/databaseEnvironments.js';

const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, ...value] = arg.split('=');
  return [key, value.join('=')];
}));
const execute = args.has('--execute');
const environment = (args.get('--environment') || '').toUpperCase();
const periodo = args.get('--periodo') || '';
const expectedFirebirdPeriod = args.get('--expected-firebird-period') || '';
const org0 = args.get('--org0') || '';
const org1 = args.get('--org1') || '';
const org2 = args.get('--org2') || '';
const org3 = args.get('--org3') || '';
const reason = args.get('--reason') || '';
const actor = args.get('--actor') || '';
const preverifiedFirebirdPeriod = args.get('--preverified-firebird-period') || '';
const firebirdTarget = requireProductionFirebirdTarget(args.get('--firebird-target'));

assert.equal(environment, 'PRODUCCION', 'SOLO_PRODUCCION_IMPLEMENTADA');
assert.match(periodo, /^(0[1-9]|1[0-9]|2[0-4])\d{2}$/, 'PERIODO_INVALIDO');
assert.equal(expectedFirebirdPeriod, periodo, 'PERIODO_FIREBIRD_ESPERADO_NO_COINCIDE');
for (const [name, value] of Object.entries({ org0, org1, org2, org3 })) assert.match(value, /^\d{2}$/, `${name.toUpperCase()}_INVALIDA`);
if (execute) {
  assert.equal(args.get('--confirm-sql'), DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase, 'CONFIRMACION_SQL_REQUERIDA');
  assert.equal(args.get('--confirm-firebird'), firebirdTarget.name, 'CONFIRMACION_FIREBIRD_REQUERIDA');
  assert.ok(reason.length >= 10, 'MOTIVO_REQUERIDO');
  assert.ok(actor.length >= 3, 'ACTOR_REQUERIDO');
}

process.env.ACTIVE_DATABASE_ENVIRONMENT = 'PRODUCCION';
process.env.SQLSERVER_DB = DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase;
process.env.FIREBIRD_HOST = firebirdTarget.host;
process.env.FIREBIRD_PORT = String(firebirdTarget.port);
process.env.FIREBIRD_DATABASE = firebirdTarget.database;
process.env.FIREBIRD_CATALOG_ENABLED = 'true';
assertDatabaseEnvironment('PRODUCCION', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const anio = 2000 + Number(periodo.slice(2));
const quincena = Number(periodo.slice(0, 2));
const mssql = await import('../src/db/mssql.js');
const firebirdDb = await import('../src/db/firebird.js');
const pool = await mssql.connectDatabase();

try {
  const actualDatabase = String((await pool.request().query('SELECT DB_NAME() BaseDatos')).recordset[0].BaseDatos);
  assert.equal(actualDatabase, DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');
  const fb = preverifiedFirebirdPeriod
    ? { USUARIO: args.get('--preverified-firebird-user'), ROL: args.get('--preverified-firebird-role'), QUINCENA: preverifiedFirebirdPeriod, VERIFICACION: 'CONTENEDOR_PRODUCTIVO' }
    : (await firebirdDb.executeSafeQuery(
      'SELECT CURRENT_USER USUARIO,CURRENT_ROLE ROL,p.QUINCENA FROM RDB$DATABASE,AP_G_APLICADO_TIPO(?, ?, ?, ?) p',
      [org0, org1, org2, org3], 120000, { org0, org1, rolContexto: 'ENTIDAD' }
    ))[0];
  if (preverifiedFirebirdPeriod) {
    assert.equal(args.get('--preverified-firebird-user'), 'DT_04_24', 'USUARIO_FIREBIRD_PREVERIFICADO_INVALIDO');
    assert.equal(args.get('--preverified-firebird-role'), 'R_DETERMINA', 'ROL_FIREBIRD_PREVERIFICADO_INVALIDO');
    assert.equal(args.get('--confirm-firebird'), firebirdTarget.name, 'CONFIRMACION_FIREBIRD_REQUERIDA');
  }
  assert.equal(String(fb?.QUINCENA).trim(), expectedFirebirdPeriod, 'FIREBIRD_PERIODO_NO_COINCIDE');

  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const resource = `BICSN:QNA:1:${anio}:${quincena}:${org0}:${org1}:${org2}:${org3}`;
    const lock = await new sql.Request(transaction).input('Resource', sql.NVarChar(255), resource).query(`
      DECLARE @Result INT; EXEC @Result=sys.sp_getapplock @Resource=@Resource,@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=15000;
      SELECT @Result LockResult;`);
    assert.ok(Number(lock.recordset[0]?.LockResult) >= 0, `QNA_SCOPE_BUSY:${resource}`);

    const result = await new sql.Request(transaction)
      .input('Anio', sql.SmallInt, anio).input('Quincena', sql.TinyInt, quincena)
      .input('Org0', sql.Char(2), org0).input('Org1', sql.Char(2), org1).input('Org2', sql.Char(2), org2).input('Org3', sql.Char(2), org3)
      .input('Periodo', sql.Char(4), periodo).query(`
        SELECT OBJECT_ID(N'liquidacion.QnaReversionAdministrativa',N'U') AuditTableExists;
        SELECT TOP(1) * FROM afec.BitacoraAfectacionOrg WITH(UPDLOCK,HOLDLOCK)
          WHERE Entidad='AFILIADOS' AND Anio=@Anio AND Quincena=@Quincena AND Org0=@Org0 AND Org1=@Org1 AND Org2=@Org2 AND Org3=@Org3 ORDER BY AfectacionId DESC;
        SELECT TOP(1) p.EntidadId,p.QnaProcesoId,t.LiquidacionSnapshotId,s.NominaCargaId,s.VersionEsquema,s.Estado,
          (SELECT TOP(1) EstadoDestino FROM liquidacion.QnaProcesoTransicion t WITH(UPDLOCK,HOLDLOCK) WHERE t.QnaProcesoId=p.QnaProcesoId ORDER BY t.QnaProcesoTransicionId DESC) EstadoActual
        FROM liquidacion.QnaProceso p WITH(UPDLOCK,HOLDLOCK)
        CROSS APPLY (SELECT TOP(1) LiquidacionSnapshotId FROM liquidacion.QnaProcesoTransicion WITH(UPDLOCK,HOLDLOCK) WHERE QnaProcesoId=p.QnaProcesoId ORDER BY QnaProcesoTransicionId DESC) t
        JOIN liquidacion.QnaSnapshot s ON s.LiquidacionSnapshotId=t.LiquidacionSnapshotId
        WHERE p.Anio=@Anio AND p.Quincena=@Quincena AND p.Organica0=@Org0 AND p.Organica1=@Org1 AND p.Organica2=@Org2 AND p.Organica3=@Org3;
        SELECT TOP(1) * FROM liquidacion.QnaAplicacionIntento WITH(UPDLOCK,HOLDLOCK)
          WHERE QnaProcesoId=(SELECT QnaProcesoId FROM liquidacion.QnaProceso WHERE Anio=@Anio AND Quincena=@Quincena AND Organica0=@Org0 AND Organica1=@Org1 AND Organica2=@Org2 AND Organica3=@Org3)
          ORDER BY QnaAplicacionIntentoId DESC;
        SELECT TOP(2) * FROM pagos.LineaCapturaPeriodo WITH(UPDLOCK,HOLDLOCK)
          WHERE Org0=@Org0 AND Org1=@Org1 AND Periodo=@Periodo ORDER BY LineaCapturaPeriodoId DESC;
        SELECT r.*,c.numeroConcepto FROM conciliacion.Revision r WITH(UPDLOCK,HOLDLOCK)
          JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision
          WHERE r.Organica0=@Org0 AND r.Organica1=@Org1 AND r.Organica2=@Org2 AND r.Organica3=@Org3 AND r.Periodo=@Periodo
          ORDER BY c.numeroConcepto;
        SELECT h.* FROM conciliacion.RevisionHistorico h WITH(UPDLOCK,HOLDLOCK)
          JOIN conciliacion.Revision r ON r.IdRevision=h.IdRevision
          WHERE r.Organica0=@Org0 AND r.Organica1=@Org1 AND r.Organica2=@Org2 AND r.Organica3=@Org3 AND r.Periodo=@Periodo;
        SELECT * FROM conciliacion.RevisionTarea WITH(UPDLOCK,HOLDLOCK)
          WHERE Organica0=@Org0 AND Organica1=@Org1 AND Organica2=@Org2 AND Organica3=@Org3 AND Periodo=@Periodo;
        SELECT c.*,
          (SELECT COUNT(*) FROM dbo.NominaAplicacionQnalDetalle d WITH(UPDLOCK,HOLDLOCK) WHERE d.CargaId=c.Id) Detalles,
          (SELECT COUNT(*) FROM dbo.NominaAplicacionQnalCargaError e WITH(UPDLOCK,HOLDLOCK) WHERE e.CargaId=c.Id) Errores,
          (SELECT COUNT(*) FROM dbo.NominaAplicacionQnalDetalleHistorial h WITH(UPDLOCK,HOLDLOCK) WHERE h.CargaId=c.Id OR h.CargaReemplazoId=c.Id) Historicos
          FROM dbo.NominaAplicacionQnalCarga c WITH(UPDLOCK,HOLDLOCK)
          WHERE c.EntidadId=1 AND c.Anio=@Anio AND c.Quincena=@Quincena AND c.Organica0=@Org0 AND c.Organica1=@Org1 AND c.Organica2=@Org2 AND c.Organica3=@Org3 AND c.TipoCarga='TXT' AND c.EsVigente=1;
        SELECT s.*,
          (SELECT COUNT(*) FROM dbo.NominaAplicacionQnalStagingDetalle d WITH(UPDLOCK,HOLDLOCK) WHERE d.SincronizacionId=s.SincronizacionId) StagingDetalles,
          (SELECT COUNT(*) FROM dbo.NominaAplicacionQnalStagingCarga c WITH(UPDLOCK,HOLDLOCK) WHERE c.SincronizacionId=s.SincronizacionId) StagingCargas
          FROM dbo.NominaAplicacionQnalSincronizacion s WITH(UPDLOCK,HOLDLOCK)
          WHERE s.EntidadId=1 AND s.Anio=@Anio AND s.Quincena=@Quincena AND s.Organica0=@Org0 AND s.Organica1=@Org1 AND s.Organica2=@Org2 AND s.Organica3=@Org3;
        SELECT * FROM liquidacion.QnaSnapshotOficialActual WITH(UPDLOCK,HOLDLOCK)
          WHERE QnaProcesoId=(SELECT QnaProcesoId FROM liquidacion.QnaProceso WHERE Anio=@Anio AND Quincena=@Quincena AND Organica0=@Org0 AND Organica1=@Org1 AND Organica2=@Org2 AND Organica3=@Org3);`);
    const sets = result.recordsets as any[][];
    const state = { auditTableExists: sets[0][0]?.AuditTableExists ? 1 : 0, target: sets[1][0], process: sets[2][0], attempt: sets[3][0], lines: sets[4], revisions: sets[5], revisionHistory: sets[6], revisionTasks: sets[7], nominaLoads: sets[8], nominaSyncs: sets[9], officialSelections: sets[10] };
    assert.equal(Number(state.auditTableExists), 1, 'MIGRACION_AUDITORIA_NO_APLICADA');
    assert.equal(state.target?.Accion, 'APLICAR', 'BITACORA_OBJETIVO_NO_REABIERTA');
    assert.equal(state.target?.Resultado, 'OK', 'BITACORA_OBJETIVO_RESULTADO_INVALIDO');
    assert.ok(state.target?.AplicacionMovimientosFinalizada === true || state.target?.AplicacionMovimientosFinalizada === false, 'MOVIMIENTOS_OBJETIVO_INVALIDOS');
    assert.equal(state.process?.EstadoActual, 'FIREBIRD_REVERTIDO', 'PROCESO_OBJETIVO_NO_REVERTIDO');
    assert.equal(Number(state.process?.VersionEsquema), 5, 'SNAPSHOT_OBJETIVO_NO_V5');
    assert.equal(state.process?.Estado, 'COMPLETO', 'SNAPSHOT_OBJETIVO_NO_COMPLETO');
    assert.equal(state.attempt?.Estado, 'TERMINADO', 'ULTIMO_INTENTO_NO_TERMINADO');
    assert.equal(Boolean(state.attempt?.Activo), false, 'ULTIMO_INTENTO_ACTIVO');
    assert.ok(state.lines.length <= 1, 'LINEA_OBJETIVO_AMBIGUA');
    if (state.lines[0]) assert.equal(String(state.lines[0].LiquidacionSnapshotId), String(state.process.LiquidacionSnapshotId), 'LINEA_OBJETIVO_SNAPSHOT_INVALIDO');
    const revisionConcepts = state.revisions.map((row: any) => Number(row.numeroConcepto));
    assert.ok(
      JSON.stringify(revisionConcepts) === JSON.stringify([])
        || JSON.stringify(revisionConcepts) === JSON.stringify([1,3,4,5])
        || JSON.stringify(revisionConcepts) === JSON.stringify([1,2,3,4,5,6,7,8,9,10,11,12,13]),
      'REVISIONES_OBJETIVO_INCOMPLETAS'
    );
    assert.ok(state.revisionTasks.length <= 1, 'REVISA_OBJETIVO_AMBIGUA');
    if (state.revisionTasks[0]) assert.equal(String(state.revisionTasks[0].LiquidacionSnapshotId), String(state.process.LiquidacionSnapshotId), 'REVISA_OBJETIVO_SNAPSHOT_INVALIDO');
    const sqlArtifactsAlreadyClean = state.nominaLoads.length === 0 && state.nominaSyncs.length === 0 && state.officialSelections.length === 0;
    if (!sqlArtifactsAlreadyClean) {
      assert.equal(state.nominaLoads.length, 1, 'CARGA_TXT_OBJETIVO_AMBIGUA');
      assert.equal(Boolean(state.nominaLoads[0].EsVigente), true, 'CARGA_TXT_OBJETIVO_NO_VIGENTE');
      assert.equal(String(state.nominaLoads[0].Id), String(state.process.NominaCargaId), 'CARGA_TXT_SNAPSHOT_INVALIDA');
      assert.equal(state.nominaSyncs.length, 1, 'SINCRONIZACION_TXT_OBJETIVO_AMBIGUA');
      assert.equal(String(state.nominaSyncs[0].CargaId), String(state.nominaLoads[0].Id), 'SINCRONIZACION_TXT_CARGA_INVALIDA');
      assert.equal(state.officialSelections.length, 1, 'SNAPSHOT_OFICIAL_OBJETIVO_AMBIGUO');
    }

    const evidence = JSON.stringify({ operation: 'LIMPIAR_ARTEFACTOS_APLICACION_QNA', firebird: { user: fb.USUARIO, role: fb.ROL, period: fb.QUINCENA, verification: fb.VERIFICACION || 'DIRECTA' }, state });
    const evidenceHash = createHash('sha256').update(evidence).digest('hex').toUpperCase();
    if (execute) {
      if (state.lines[0]) {
        const removed = await new sql.Request(transaction)
          .input('Id', sql.BigInt, state.lines[0].LineaCapturaPeriodoId)
          .input('SnapshotId', sql.BigInt, state.process.LiquidacionSnapshotId)
          .query('DELETE pagos.LineaCapturaPeriodo WHERE LineaCapturaPeriodoId=@Id AND LiquidacionSnapshotId=@SnapshotId');
        assert.equal(removed.rowsAffected[0], 1, 'LINEA_PAGO_OBJETIVO_NO_ELIMINADA');
      }

      const cleanup = await new sql.Request(transaction)
        .input('Org0', sql.Char(2), org0).input('Org1', sql.Char(2), org1).input('Org2', sql.Char(2), org2).input('Org3', sql.Char(2), org3)
        .input('Periodo', sql.Char(4), periodo).input('AfectacionId', sql.BigInt, state.target.AfectacionId)
        .query(`DELETE h FROM conciliacion.RevisionHistorico h JOIN conciliacion.Revision r ON r.IdRevision=h.IdRevision
            WHERE r.Organica0=@Org0 AND r.Organica1=@Org1 AND r.Organica2=@Org2 AND r.Organica3=@Org3 AND r.Periodo=@Periodo;
          DELETE FROM conciliacion.Revision
            WHERE Organica0=@Org0 AND Organica1=@Org1 AND Organica2=@Org2 AND Organica3=@Org3 AND Periodo=@Periodo;
          DELETE FROM conciliacion.RevisionTarea
            WHERE Organica0=@Org0 AND Organica1=@Org1 AND Organica2=@Org2 AND Organica3=@Org3 AND Periodo=@Periodo;
          UPDATE afec.BitacoraAfectacionOrg SET AplicacionMovimientosFinalizada=0,AplicacionMovimientosFinalizadaEn=NULL,
            AplicacionMovimientosFinalizadaPor=NULL,AplicacionMovimientosTotal=NULL,AplicacionMovimientosAplicados=NULL,
            AplicacionMovimientosCancelados=NULL,AplicacionMovimientosObservaciones=NULL,ModifiedAt=SYSUTCDATETIME()
            WHERE AfectacionId=@AfectacionId AND AplicacionMovimientosFinalizada=1;`);
      assert.equal(cleanup.rowsAffected[0], state.revisionHistory.length, 'HISTORICO_REVISION_NO_ELIMINADO');
      assert.equal(cleanup.rowsAffected[1], state.revisions.length, 'REVISIONES_OBJETIVO_NO_ELIMINADAS');
      assert.equal(cleanup.rowsAffected[2], state.revisionTasks.length, 'REVISA_OBJETIVO_NO_ELIMINADA');
      assert.equal(cleanup.rowsAffected[3], state.target.AplicacionMovimientosFinalizada ? 1 : 0, 'MOVIMIENTOS_OBJETIVO_NO_REABIERTOS');

      if (!sqlArtifactsAlreadyClean) {
        const nominaCleanup = await new sql.Request(transaction)
          .input('CargaId', sql.BigInt, state.nominaLoads[0].Id)
          .input('SyncId', sql.BigInt, state.nominaSyncs[0].SincronizacionId)
          .input('ProcesoId', sql.BigInt, state.process.QnaProcesoId)
          .input('SnapshotId', sql.BigInt, state.process.LiquidacionSnapshotId)
          .query(`DELETE FROM liquidacion.QnaSnapshotOficialActual WHERE QnaProcesoId=@ProcesoId AND LiquidacionSnapshotId=@SnapshotId;
            DELETE FROM dbo.NominaAplicacionQnalSincronizacion WHERE SincronizacionId=@SyncId AND CargaId=@CargaId AND Estado='TERMINADO' AND Activo=0;
            DELETE FROM dbo.NominaAplicacionQnalDetalleHistorial WHERE CargaId=@CargaId OR CargaReemplazoId=@CargaId;
            DELETE FROM dbo.NominaAplicacionQnalCargaError WHERE CargaId=@CargaId;
            DELETE FROM dbo.NominaAplicacionQnalDetalle WHERE CargaId=@CargaId;
            UPDATE dbo.NominaAplicacionQnalCarga SET EsVigente=0 WHERE Id=@CargaId AND TipoCarga='TXT' AND EsVigente=1;`);
        assert.equal(nominaCleanup.rowsAffected[0], 1, 'SNAPSHOT_OFICIAL_OBJETIVO_NO_RETIRADO');
        assert.equal(nominaCleanup.rowsAffected[1], 1, 'SINCRONIZACION_TXT_OBJETIVO_NO_ELIMINADA');
        assert.equal(nominaCleanup.rowsAffected[2], Number(state.nominaLoads[0].Historicos), 'HISTORICOS_TXT_OBJETIVO_NO_ELIMINADOS');
        assert.equal(nominaCleanup.rowsAffected[3], Number(state.nominaLoads[0].Errores), 'ERRORES_TXT_OBJETIVO_NO_ELIMINADOS');
        assert.equal(nominaCleanup.rowsAffected[4], Number(state.nominaLoads[0].Detalles), 'DETALLES_TXT_OBJETIVO_NO_ELIMINADOS');
        assert.equal(nominaCleanup.rowsAffected[5], 1, 'CARGA_TXT_OBJETIVO_NO_DESACTIVADA');
      }

      const reversionUuid = randomUUID();
      await new sql.Request(transaction)
        .input('Uuid', sql.UniqueIdentifier, reversionUuid).input('EntidadId', sql.Int, state.process.EntidadId)
        .input('Anio', sql.SmallInt, anio).input('Quincena', sql.TinyInt, quincena)
        .input('Org0', sql.Char(2), org0).input('Org1', sql.Char(2), org1).input('Org2', sql.Char(2), org2).input('Org3', sql.Char(2), org3)
        .input('ProcesoId', sql.BigInt, state.process.QnaProcesoId).input('SnapshotId', sql.BigInt, state.process.LiquidacionSnapshotId)
        .input('IntentoId', sql.BigInt, state.attempt.QnaAplicacionIntentoId).input('AfectacionId', sql.BigInt, state.target.AfectacionId)
        .input('Periodo', sql.Char(4), String(fb.QUINCENA).trim()).input('FirebirdDestino', sql.NVarChar(255), `${firebirdTarget.host}:${firebirdTarget.port}:${firebirdTarget.database}`).input('Json', sql.NVarChar(sql.MAX), evidence)
        .input('Motivo', sql.NVarChar(500), reason).input('Hash', sql.Char(64), evidenceHash).input('Actor', sql.NVarChar(100), actor)
        .query(`INSERT liquidacion.QnaReversionAdministrativa(ReversionUuid,Ambiente,BaseSql,FirebirdDestino,EntidadId,Anio,Quincena,
          Organica0,Organica1,Organica2,Organica3,QnaProcesoId,LiquidacionSnapshotId,QnaAplicacionIntentoId,AfectacionObjetivoId,
          AfectacionSiguienteId,PeriodoFirebirdObservado,EstadoAnteriorJson,Motivo,EvidenciaHash,Actor)
          VALUES(@Uuid,'PRODUCCION',DB_NAME(),@FirebirdDestino,@EntidadId,@Anio,@Quincena,@Org0,@Org1,@Org2,@Org3,
          @ProcesoId,@SnapshotId,@IntentoId,@AfectacionId,NULL,@Periodo,@Json,@Motivo,@Hash,@Actor)`);
      await new sql.Request(transaction).input('IntentoId', sql.BigInt, state.attempt.QnaAplicacionIntentoId)
        .input('Motivo', sql.NVarChar(500), reason).input('Hash', sql.Char(64), evidenceHash).input('Actor', sql.NVarChar(100), actor)
        .query(`INSERT liquidacion.QnaAplicacionIntentoEvento(QnaAplicacionIntentoId,TipoEvento,Estado,Fase,Motivo,EvidenciaHash,Actor)
          VALUES(@IntentoId,'REVERSION_ADMINISTRATIVA','REVERTIDO','ARTEFACTOS_SQL_TXT',@Motivo,@Hash,@Actor)`);
    }

    if (execute) await transaction.commit(); else await transaction.rollback();
    console.log(JSON.stringify({ environment, execute, firebirdTarget: firebirdTarget.name, scope: { org0, org1, org2, org3 }, periodo,
      firebird: { user: fb.USUARIO, role: fb.ROL, period: fb.QUINCENA }, state, evidenceHash }, null, 2));
    console.log(execute ? 'QNA_APPLICATION_ARTIFACTS_CLEANUP_OK' : 'QNA_APPLICATION_ARTIFACTS_CLEANUP_DRY_RUN_OK');
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  }
} finally {
  await mssql.closeDatabaseConnection();
}
