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
const nextQuincena = quincena === 24 ? 1 : quincena + 1;
const nextAnio = quincena === 24 ? anio + 1 : anio;
const nextPeriodo = `${String(nextQuincena).padStart(2, '0')}${String(nextAnio).slice(-2)}`;

const mssql = await import('../src/db/mssql.js');
const firebirdDb = await import('../src/db/firebird.js');
const pool = await mssql.connectDatabase();

try {
  const actualDatabase = String((await pool.request().query('SELECT DB_NAME() BaseDatos')).recordset[0].BaseDatos);
  assert.equal(actualDatabase, DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');
  const fbRows = await firebirdDb.executeSafeQuery(
    'SELECT CURRENT_USER USUARIO,CURRENT_ROLE ROL,p.QUINCENA FROM RDB$DATABASE,AP_G_APLICADO_TIPO(?, ?, ?, ?) p',
    [org0, org1, org2, org3], 120000, { org0, org1, rolContexto: 'ENTIDAD' }
  );
  const fb = fbRows[0];
  assert.equal(String(fb?.QUINCENA).trim(), expectedFirebirdPeriod, 'FIREBIRD_PERIODO_NO_COINCIDE');

  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    for (const [lockAnio, lockQuincena] of [[anio, quincena], [nextAnio, nextQuincena]]) {
      const resource = `BICSN:QNA:1:${lockAnio}:${lockQuincena}:${org0}:${org1}:${org2}:${org3}`;
      const lock = await new sql.Request(transaction).input('Resource', sql.NVarChar(255), resource).query(`
        DECLARE @Result INT; EXEC @Result=sys.sp_getapplock @Resource=@Resource,@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=15000;
        SELECT @Result LockResult;`);
      assert.ok(Number(lock.recordset[0]?.LockResult) >= 0, `QNA_SCOPE_BUSY:${resource}`);
    }

    const state = await loadState(transaction);
    validateState(state);
    const evidence = JSON.stringify({ firebird: { user: fb.USUARIO, role: fb.ROL, period: fb.QUINCENA }, state });
    const evidenceHash = createHash('sha256').update(evidence).digest('hex').toUpperCase();
    const effectiveReason = execute ? reason : 'DRY_RUN';
    const effectiveActor = execute ? actor : 'DRY_RUN';

    if (execute) {
      assert.equal(Number(state.auditTableExists), 1, 'MIGRACION_AUDITORIA_NO_APLICADA');
      const reversionUuid = randomUUID();
      await new sql.Request(transaction)
        .input('Uuid', sql.UniqueIdentifier, reversionUuid)
        .input('EntidadId', sql.Int, state.process.EntidadId)
        .input('Anio', sql.SmallInt, anio).input('Quincena', sql.TinyInt, quincena)
        .input('Org0', sql.Char(2), org0).input('Org1', sql.Char(2), org1).input('Org2', sql.Char(2), org2).input('Org3', sql.Char(2), org3)
        .input('ProcesoId', sql.BigInt, state.process.QnaProcesoId).input('SnapshotId', sql.BigInt, state.process.LiquidacionSnapshotId)
        .input('IntentoId', sql.BigInt, state.attempt.QnaAplicacionIntentoId).input('AfectacionId', sql.BigInt, state.target.AfectacionId)
        .input('SiguienteId', sql.BigInt, state.next.AfectacionId).input('Periodo', sql.Char(4), String(fb.QUINCENA).trim())
        .input('FirebirdDestino', sql.NVarChar(255), `${firebirdTarget.host}:${firebirdTarget.port}:${firebirdTarget.database}`)
        .input('Json', sql.NVarChar(sql.MAX), evidence).input('Motivo', sql.NVarChar(500), effectiveReason)
        .input('Hash', sql.Char(64), evidenceHash).input('Actor', sql.NVarChar(100), effectiveActor)
        .query(`INSERT liquidacion.QnaReversionAdministrativa(ReversionUuid,Ambiente,BaseSql,FirebirdDestino,EntidadId,Anio,Quincena,
          Organica0,Organica1,Organica2,Organica3,QnaProcesoId,LiquidacionSnapshotId,QnaAplicacionIntentoId,AfectacionObjetivoId,
          AfectacionSiguienteId,PeriodoFirebirdObservado,EstadoAnteriorJson,Motivo,EvidenciaHash,Actor)
          VALUES(@Uuid,'PRODUCCION',DB_NAME(),@FirebirdDestino,@EntidadId,@Anio,@Quincena,@Org0,@Org1,@Org2,@Org3,
          @ProcesoId,@SnapshotId,@IntentoId,@AfectacionId,@SiguienteId,@Periodo,@Json,@Motivo,@Hash,@Actor)`);

      const removedLine = await new sql.Request(transaction)
        .input('Id', sql.BigInt, state.line.LineaCapturaPeriodoId)
        .input('SnapshotId', sql.BigInt, state.process.LiquidacionSnapshotId)
        .query(`DELETE pagos.LineaCapturaPeriodo
          WHERE LineaCapturaPeriodoId=@Id AND LiquidacionSnapshotId=@SnapshotId`);
      assert.equal(removedLine.rowsAffected[0], 1, 'LINEA_PAGO_OBJETIVO_NO_ELIMINADA');

      const removedArtifacts = await new sql.Request(transaction)
        .input('Org0', sql.Char(2), org0).input('Org1', sql.Char(2), org1).input('Org2', sql.Char(2), org2).input('Org3', sql.Char(2), org3)
        .input('Periodo', sql.Char(4), periodo).query(`DELETE h FROM conciliacion.RevisionHistorico h
            JOIN conciliacion.Revision r ON r.IdRevision=h.IdRevision
            WHERE r.Organica0=@Org0 AND r.Organica1=@Org1 AND r.Organica2=@Org2 AND r.Organica3=@Org3 AND r.Periodo=@Periodo;
          DELETE FROM conciliacion.Revision
            WHERE Organica0=@Org0 AND Organica1=@Org1 AND Organica2=@Org2 AND Organica3=@Org3 AND Periodo=@Periodo;
          DELETE FROM conciliacion.RevisionTarea
            WHERE Organica0=@Org0 AND Organica1=@Org1 AND Organica2=@Org2 AND Organica3=@Org3 AND Periodo=@Periodo;`);
      assert.equal(removedArtifacts.rowsAffected[0], state.revisionHistory.length, 'HISTORICO_REVISION_NO_ELIMINADO');
      assert.equal(removedArtifacts.rowsAffected[1], 13, 'REVISIONES_OBJETIVO_NO_ELIMINADAS');
      assert.equal(removedArtifacts.rowsAffected[2], 1, 'REVISA_OBJETIVO_NO_ELIMINADA');

      const removedNomina = await new sql.Request(transaction)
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
      assert.equal(removedNomina.rowsAffected[0], 1, 'SNAPSHOT_OFICIAL_OBJETIVO_NO_RETIRADO');
      assert.equal(removedNomina.rowsAffected[1], 1, 'SINCRONIZACION_TXT_OBJETIVO_NO_ELIMINADA');
      assert.equal(removedNomina.rowsAffected[2], Number(state.nominaLoads[0].Historicos), 'HISTORICOS_TXT_OBJETIVO_NO_ELIMINADOS');
      assert.equal(removedNomina.rowsAffected[3], Number(state.nominaLoads[0].Errores), 'ERRORES_TXT_OBJETIVO_NO_ELIMINADOS');
      assert.equal(removedNomina.rowsAffected[4], Number(state.nominaLoads[0].Detalles), 'DETALLES_TXT_OBJETIVO_NO_ELIMINADOS');
      assert.equal(removedNomina.rowsAffected[5], 1, 'CARGA_TXT_OBJETIVO_NO_DESACTIVADA');

      const removed = await new sql.Request(transaction).input('Id', sql.BigInt, state.next.AfectacionId)
        .query(`DELETE afec.BitacoraAfectacionOrg WHERE AfectacionId=@Id AND Accion='APLICAR' AND Resultado='OK' AND AplicacionMovimientosFinalizada=0`);
      assert.equal(removed.rowsAffected[0], 1, 'BITACORA_SIGUIENTE_NO_ELIMINADA');

      const reopened = await new sql.Request(transaction).input('Id', sql.BigInt, state.target.AfectacionId)
        .input('Motivo', sql.NVarChar(4000), `Reversion SQL administrativa: ${effectiveReason}`).input('Actor', sql.NVarChar(100), effectiveActor)
        .query(`UPDATE afec.BitacoraAfectacionOrg SET Accion='APLICAR',Resultado='OK',Mensaje=@Motivo,Usuario=@Actor,
          AplicacionMovimientosFinalizada=0,AplicacionMovimientosFinalizadaEn=NULL,AplicacionMovimientosFinalizadaPor=NULL,
          AplicacionMovimientosTotal=NULL,AplicacionMovimientosAplicados=NULL,AplicacionMovimientosCancelados=NULL,
          AplicacionMovimientosObservaciones=NULL,ModifiedAt=SYSUTCDATETIME()
          WHERE AfectacionId=@Id AND Accion='TERMINADO' AND Resultado='OK' AND AplicacionMovimientosFinalizada=1`);
      assert.equal(reopened.rowsAffected[0], 1, 'BITACORA_OBJETIVO_NO_REABIERTA');

      await new sql.Request(transaction).input('ProcesoId', sql.BigInt, state.process.QnaProcesoId)
        .input('SnapshotId', sql.BigInt, state.process.LiquidacionSnapshotId).input('Motivo', sql.NVarChar(500), effectiveReason)
        .input('Actor', sql.NVarChar(100), effectiveActor).query(`INSERT liquidacion.QnaProcesoTransicion
          (QnaProcesoId,LiquidacionSnapshotId,EstadoOrigen,EstadoDestino,Motivo,UsuarioId)
          VALUES(@ProcesoId,@SnapshotId,'TERMINADO','FIREBIRD_REVERTIDO',@Motivo,@Actor)`);
      await new sql.Request(transaction).input('IntentoId', sql.BigInt, state.attempt.QnaAplicacionIntentoId)
        .input('Motivo', sql.NVarChar(500), effectiveReason).input('Hash', sql.Char(64), evidenceHash).input('Actor', sql.NVarChar(100), effectiveActor)
        .query(`INSERT liquidacion.QnaAplicacionIntentoEvento(QnaAplicacionIntentoId,TipoEvento,Estado,Fase,Motivo,EvidenciaHash,Actor)
          VALUES(@IntentoId,'REVERSION_ADMINISTRATIVA','REVERTIDO','FIREBIRD',@Motivo,@Hash,@Actor)`);
    }

    if (execute) await transaction.commit(); else await transaction.rollback();
    console.log(JSON.stringify({ environment, execute, firebirdTarget: firebirdTarget.name, scope: { org0, org1, org2, org3 }, periodo, nextPeriodo,
      firebird: { user: fb.USUARIO, role: fb.ROL, period: fb.QUINCENA }, state, evidenceHash }, null, 2));
    console.log(execute ? 'QNA_SQL_REVERSION_OK' : 'QNA_SQL_REVERSION_DRY_RUN_OK');
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  }
} finally {
  await mssql.closeDatabaseConnection();
}

async function loadState(transaction: sql.Transaction): Promise<any> {
  const result = await new sql.Request(transaction)
    .input('Anio', sql.SmallInt, anio).input('Quincena', sql.TinyInt, quincena)
    .input('NextAnio', sql.SmallInt, nextAnio).input('NextQuincena', sql.TinyInt, nextQuincena)
    .input('Org0', sql.Char(2), org0).input('Org1', sql.Char(2), org1).input('Org2', sql.Char(2), org2).input('Org3', sql.Char(2), org3)
    .input('Periodo', sql.Char(4), periodo).input('NextPeriodo', sql.Char(4), nextPeriodo).query(`
      SELECT OBJECT_ID(N'liquidacion.QnaReversionAdministrativa',N'U') AuditTableExists;
      SELECT TOP(1) * FROM afec.BitacoraAfectacionOrg WITH(UPDLOCK,HOLDLOCK) WHERE Entidad='AFILIADOS' AND Anio=@Anio AND Quincena=@Quincena AND Org0=@Org0 AND Org1=@Org1 AND Org2=@Org2 AND Org3=@Org3 ORDER BY AfectacionId DESC;
      SELECT TOP(1) * FROM afec.BitacoraAfectacionOrg WITH(UPDLOCK,HOLDLOCK) WHERE Entidad='AFILIADOS' AND Anio=@NextAnio AND Quincena=@NextQuincena AND Org0=@Org0 AND Org1=@Org1 AND Org2=@Org2 AND Org3=@Org3 ORDER BY AfectacionId DESC;
      SELECT TOP(1) p.EntidadId,p.QnaProcesoId,o.LiquidacionSnapshotId,s.NominaCargaId,s.VersionEsquema,s.Estado,
        (SELECT TOP(1) EstadoDestino FROM liquidacion.QnaProcesoTransicion t WITH(UPDLOCK,HOLDLOCK) WHERE t.QnaProcesoId=p.QnaProcesoId ORDER BY t.QnaProcesoTransicionId DESC) EstadoActual
      FROM liquidacion.QnaProceso p WITH(UPDLOCK,HOLDLOCK) JOIN liquidacion.QnaSnapshotOficialActual o ON o.QnaProcesoId=p.QnaProcesoId JOIN liquidacion.QnaSnapshot s ON s.LiquidacionSnapshotId=o.LiquidacionSnapshotId
      WHERE p.Anio=@Anio AND p.Quincena=@Quincena AND p.Organica0=@Org0 AND p.Organica1=@Org1 AND p.Organica2=@Org2 AND p.Organica3=@Org3;
      SELECT TOP(1) * FROM liquidacion.QnaAplicacionIntento WITH(UPDLOCK,HOLDLOCK) WHERE QnaProcesoId=(SELECT QnaProcesoId FROM liquidacion.QnaProceso WHERE Anio=@Anio AND Quincena=@Quincena AND Organica0=@Org0 AND Organica1=@Org1 AND Organica2=@Org2 AND Organica3=@Org3) ORDER BY QnaAplicacionIntentoId DESC;
      SELECT (SELECT COUNT(*) FROM liquidacion.QnaProceso WHERE Anio=@NextAnio AND Quincena=@NextQuincena AND Organica0=@Org0 AND Organica1=@Org1) Procesos,
        (SELECT COUNT(*) FROM dbo.NominaAplicacionQnalCarga WHERE Anio=@NextAnio AND Quincena=@NextQuincena AND Organica0=@Org0 AND Organica1=@Org1) Nominas,
        (SELECT COUNT(*) FROM pagos.LineaCapturaPeriodo WHERE Org0=@Org0 AND Org1=@Org1 AND Periodo=@NextPeriodo) Lineas,
        (SELECT COUNT(*) FROM conciliacion.RevisionTarea WHERE Organica0=@Org0 AND Organica1=@Org1 AND Periodo=@NextPeriodo) Revisiones,
        (SELECT COUNT(*) FROM afi.Movimiento WHERE quincenaId=CONCAT(@NextAnio,'-',@NextQuincena)) Movimientos;
      SELECT (SELECT COUNT(*) FROM pagos.LineaCapturaPeriodo WHERE Org0=@Org0 AND Org1=@Org1 AND Periodo=@Periodo) Lineas,
        (SELECT COUNT(*) FROM conciliacion.RevisionTarea WHERE Organica0=@Org0 AND Organica1=@Org1 AND Periodo=@Periodo) Revisiones;
      SELECT TOP(2) * FROM pagos.LineaCapturaPeriodo WITH(UPDLOCK,HOLDLOCK)
        WHERE Org0=@Org0 AND Org1=@Org1 AND Periodo=@Periodo ORDER BY LineaCapturaPeriodoId DESC;
      SELECT r.*,c.numeroConcepto FROM conciliacion.Revision r WITH(UPDLOCK,HOLDLOCK)
        JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision
        WHERE r.Organica0=@Org0 AND r.Organica1=@Org1 AND r.Organica2=@Org2 AND r.Organica3=@Org3 AND r.Periodo=@Periodo ORDER BY c.numeroConcepto;
      SELECT h.* FROM conciliacion.RevisionHistorico h WITH(UPDLOCK,HOLDLOCK)
        JOIN conciliacion.Revision r ON r.IdRevision=h.IdRevision
        WHERE r.Organica0=@Org0 AND r.Organica1=@Org1 AND r.Organica2=@Org2 AND r.Organica3=@Org3 AND r.Periodo=@Periodo;
      SELECT * FROM conciliacion.RevisionTarea WITH(UPDLOCK,HOLDLOCK)
        WHERE Organica0=@Org0 AND Organica1=@Org1 AND Organica2=@Org2 AND Organica3=@Org3 AND Periodo=@Periodo;
      SELECT c.*,(SELECT COUNT(*) FROM dbo.NominaAplicacionQnalDetalle d WHERE d.CargaId=c.Id) Detalles,
        (SELECT COUNT(*) FROM dbo.NominaAplicacionQnalCargaError e WHERE e.CargaId=c.Id) Errores,
        (SELECT COUNT(*) FROM dbo.NominaAplicacionQnalDetalleHistorial h WHERE h.CargaId=c.Id OR h.CargaReemplazoId=c.Id) Historicos
        FROM dbo.NominaAplicacionQnalCarga c WITH(UPDLOCK,HOLDLOCK)
        WHERE c.EntidadId=1 AND c.Anio=@Anio AND c.Quincena=@Quincena AND c.Organica0=@Org0 AND c.Organica1=@Org1 AND c.Organica2=@Org2 AND c.Organica3=@Org3 AND c.TipoCarga='TXT' AND c.EsVigente=1;
      SELECT s.*,(SELECT COUNT(*) FROM dbo.NominaAplicacionQnalStagingDetalle d WHERE d.SincronizacionId=s.SincronizacionId) StagingDetalles,
        (SELECT COUNT(*) FROM dbo.NominaAplicacionQnalStagingCarga c WHERE c.SincronizacionId=s.SincronizacionId) StagingCargas
        FROM dbo.NominaAplicacionQnalSincronizacion s WITH(UPDLOCK,HOLDLOCK)
        WHERE s.EntidadId=1 AND s.Anio=@Anio AND s.Quincena=@Quincena AND s.Organica0=@Org0 AND s.Organica1=@Org1 AND s.Organica2=@Org2 AND s.Organica3=@Org3;
      SELECT * FROM liquidacion.QnaSnapshotOficialActual WITH(UPDLOCK,HOLDLOCK)
        WHERE QnaProcesoId=(SELECT QnaProcesoId FROM liquidacion.QnaProceso WHERE Anio=@Anio AND Quincena=@Quincena AND Organica0=@Org0 AND Organica1=@Org1 AND Organica2=@Org2 AND Organica3=@Org3);`);
  const sets = result.recordsets as any[][];
  return { auditTableExists: sets[0][0]?.AuditTableExists ? 1 : 0, target: sets[1][0], next: sets[2][0], process: sets[3][0], attempt: sets[4][0], nextDependencies: sets[5][0], preserved: sets[6][0], line: sets[7][0], revisions: sets[8], revisionHistory: sets[9], revisionTasks: sets[10], nominaLoads: sets[11], nominaSyncs: sets[12], officialSelections: sets[13] };
}

function validateState(state: any): void {
  assert.ok(state.target, 'BITACORA_OBJETIVO_NO_ENCONTRADA');
  assert.equal(state.target.Accion, 'TERMINADO', 'BITACORA_OBJETIVO_NO_TERMINADA');
  assert.equal(state.target.Resultado, 'OK', 'BITACORA_OBJETIVO_RESULTADO_INVALIDO');
  assert.equal(Boolean(state.target.AplicacionMovimientosFinalizada), true, 'MOVIMIENTOS_OBJETIVO_NO_FINALIZADOS');
  assert.ok(state.next, 'BITACORA_SIGUIENTE_NO_ENCONTRADA');
  assert.equal(state.next.Accion, 'APLICAR', 'BITACORA_SIGUIENTE_NO_ES_INICIAL');
  assert.equal(Boolean(state.next.AplicacionMovimientosFinalizada), false, 'BITACORA_SIGUIENTE_YA_TIENE_MOVIMIENTOS');
  assert.equal(state.process?.EstadoActual, 'TERMINADO', 'PROCESO_OBJETIVO_NO_TERMINADO');
  assert.equal(Number(state.process?.VersionEsquema), 5, 'SNAPSHOT_OBJETIVO_NO_V5');
  assert.equal(state.process?.Estado, 'COMPLETO', 'SNAPSHOT_OBJETIVO_NO_COMPLETO');
  assert.equal(state.attempt?.Estado, 'TERMINADO', 'ULTIMO_INTENTO_NO_TERMINADO');
  assert.equal(Boolean(state.attempt?.Activo), false, 'ULTIMO_INTENTO_ACTIVO');
  assert.equal(state.attempt?.ClaimToken, null, 'ULTIMO_INTENTO_CON_CLAIM');
  for (const [name, value] of Object.entries(state.nextDependencies || {})) assert.equal(Number(value), 0, `QNA_SIGUIENTE_TIENE_${name.toUpperCase()}`);
  assert.equal(Number(state.preserved?.Lineas), 1, 'LINEA_OBJETIVO_AMBIGUA');
  assert.equal(Number(state.preserved?.Revisiones), 1, 'REVISA_OBJETIVO_AMBIGUA');
  assert.equal(String(state.line?.LiquidacionSnapshotId), String(state.process?.LiquidacionSnapshotId), 'LINEA_OBJETIVO_SNAPSHOT_INVALIDO');
  assert.deepEqual(state.revisions.map((row: any) => Number(row.numeroConcepto)), [1,2,3,4,5,6,7,8,9,10,11,12,13], 'REVISIONES_OBJETIVO_INCOMPLETAS');
  assert.equal(state.revisionTasks.length, 1, 'REVISA_OBJETIVO_AMBIGUA');
  assert.equal(String(state.revisionTasks[0].LiquidacionSnapshotId), String(state.process?.LiquidacionSnapshotId), 'REVISA_OBJETIVO_SNAPSHOT_INVALIDO');
  assert.equal(state.nominaLoads.length, 1, 'CARGA_TXT_OBJETIVO_AMBIGUA');
  assert.equal(Boolean(state.nominaLoads[0].EsVigente), true, 'CARGA_TXT_OBJETIVO_NO_VIGENTE');
  assert.equal(String(state.nominaLoads[0].Id), String(state.process.NominaCargaId), 'CARGA_TXT_SNAPSHOT_INVALIDA');
  assert.equal(state.nominaSyncs.length, 1, 'SINCRONIZACION_TXT_OBJETIVO_AMBIGUA');
  assert.equal(String(state.nominaSyncs[0].CargaId), String(state.nominaLoads[0].Id), 'SINCRONIZACION_TXT_CARGA_INVALIDA');
  assert.equal(state.officialSelections.length, 1, 'SNAPSHOT_OFICIAL_OBJETIVO_AMBIGUO');
}
