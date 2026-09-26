import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, PRODUCTION_FIREBIRD_TARGETS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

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

assert.equal(environment, 'PRODUCCION', 'SOLO_PRODUCCION_IMPLEMENTADA');
assert.match(periodo, /^(0[1-9]|1[0-9]|2[0-4])\d{2}$/, 'PERIODO_INVALIDO');
assert.equal(expectedFirebirdPeriod, periodo, 'PERIODO_FIREBIRD_ESPERADO_NO_COINCIDE');
for (const [name, value] of Object.entries({ org0, org1, org2, org3 })) assert.match(value, /^\d{2}$/, `${name.toUpperCase()}_INVALIDA`);
if (execute) {
  assert.equal(args.get('--confirm-sql'), DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase, 'CONFIRMACION_SQL_REQUERIDA');
  assert.equal(args.get('--confirm-firebird'), 'AFILIADOS', 'CONFIRMACION_FIREBIRD_REQUERIDA');
  assert.ok(reason.length >= 10, 'MOTIVO_REQUERIDO');
  assert.ok(actor.length >= 3, 'ACTOR_REQUERIDO');
}

const firebird = PRODUCTION_FIREBIRD_TARGETS.AFILIADOS;
process.env.ACTIVE_DATABASE_ENVIRONMENT = 'PRODUCCION';
process.env.SQLSERVER_DB = DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase;
process.env.FIREBIRD_HOST = firebird.host;
process.env.FIREBIRD_PORT = String(firebird.port);
process.env.FIREBIRD_DATABASE = firebird.database;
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
        .input('Json', sql.NVarChar(sql.MAX), evidence).input('Motivo', sql.NVarChar(500), effectiveReason)
        .input('Hash', sql.Char(64), evidenceHash).input('Actor', sql.NVarChar(100), effectiveActor)
        .query(`INSERT liquidacion.QnaReversionAdministrativa(ReversionUuid,Ambiente,BaseSql,FirebirdDestino,EntidadId,Anio,Quincena,
          Organica0,Organica1,Organica2,Organica3,QnaProcesoId,LiquidacionSnapshotId,QnaAplicacionIntentoId,AfectacionObjetivoId,
          AfectacionSiguienteId,PeriodoFirebirdObservado,EstadoAnteriorJson,Motivo,EvidenciaHash,Actor)
          VALUES(@Uuid,'PRODUCCION',DB_NAME(),'10.20.1.8:3050:Afiliados',@EntidadId,@Anio,@Quincena,@Org0,@Org1,@Org2,@Org3,
          @ProcesoId,@SnapshotId,@IntentoId,@AfectacionId,@SiguienteId,@Periodo,@Json,@Motivo,@Hash,@Actor)`);

      const removed = await new sql.Request(transaction).input('Id', sql.BigInt, state.next.AfectacionId)
        .query(`DELETE afec.BitacoraAfectacionOrg WHERE AfectacionId=@Id AND Accion='APLICAR' AND Resultado='OK' AND AplicacionMovimientosFinalizada=0`);
      assert.equal(removed.rowsAffected[0], 1, 'BITACORA_SIGUIENTE_NO_ELIMINADA');

      const reopened = await new sql.Request(transaction).input('Id', sql.BigInt, state.target.AfectacionId)
        .input('Motivo', sql.NVarChar(4000), `Reversion SQL administrativa: ${effectiveReason}`).input('Actor', sql.NVarChar(100), effectiveActor)
        .query(`UPDATE afec.BitacoraAfectacionOrg SET Accion='APLICAR',Resultado='OK',Mensaje=@Motivo,Usuario=@Actor,ModifiedAt=SYSUTCDATETIME()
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
    console.log(JSON.stringify({ environment, execute, scope: { org0, org1, org2, org3 }, periodo, nextPeriodo,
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
      SELECT TOP(1) p.EntidadId,p.QnaProcesoId,o.LiquidacionSnapshotId,s.VersionEsquema,s.Estado,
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
        (SELECT COUNT(*) FROM conciliacion.RevisionTarea WHERE Organica0=@Org0 AND Organica1=@Org1 AND Periodo=@Periodo) Revisiones;`);
  const sets = result.recordsets as any[][];
  return { auditTableExists: sets[0][0]?.AuditTableExists ? 1 : 0, target: sets[1][0], next: sets[2][0], process: sets[3][0], attempt: sets[4][0], nextDependencies: sets[5][0], preserved: sets[6][0] };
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
}
