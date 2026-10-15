import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS } from '../src/config/databaseEnvironments.js';

const args = new Set(process.argv.slice(2));
const execute = args.has('--execute');
assert.ok(args.has('--confirm-production=SII-ISSSSPEA-PROD'), 'CONFIRMACION_PRODUCTIVA_REQUERIDA');
assert.ok(args.has('--confirm-firebird-zero=AFILIADOS'), 'CONFIRMACION_CALCULO_FIREBIRD_REQUERIDA');

process.env.ACTIVE_DATABASE_ENVIRONMENT = 'PRODUCCION';
process.env.SQLSERVER_DB = DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase;
const EXPECTED = { CAIR: 2957.14, FRA: 6653.39, FRE: 32897.77, PRESTACIONES: 0, FH: 517.53,
  FV: 2069.99, VIVIENDA: 0, FAA: 7430.63, FAE: 3715.38, FAT: 11146.01, FAI: 220 };
const FUNDS = Object.keys(EXPECTED) as Array<keyof typeof EXPECTED>;
const UUID = '18a52c34-ba1c-4dca-b963-bb329a6541c9';

const db = await import('../src/db/mssql.js');
const pool = await db.connectDatabase();
const transaction = new sql.Transaction(pool);
await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
try {
  const lock = await new sql.Request(transaction).query(`DECLARE @r INT;
    EXEC @r=sys.sp_getapplock @Resource='BICSN:REVISA:04:24:01:01:1926:C4',@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=15000;
    SELECT @r Resultado;`);
  assert.ok(Number(lock.recordset[0]?.Resultado) >= 0, 'REVISION_SCOPE_LOCK_NO_ADQUIRIDO');

  const state = await new sql.Request(transaction).input('Uuid', sql.UniqueIdentifier, UUID).query(`
    SELECT DB_NAME() BaseSql,r.*,c.numeroConcepto
    FROM conciliacion.Revision r WITH(UPDLOCK,HOLDLOCK)
    JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision
    WHERE r.IdRevision=91;
    SELECT IdRevisionTarea FROM conciliacion.RevisionTarea WITH(UPDLOCK,HOLDLOCK)
    WHERE Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01' AND Periodo='1926'
      AND Estatus IN ('PENDIENTE','PROCESANDO');
    SELECT o.OperacionId,v.EstadoActual FROM ajustes.Operacion o
    JOIN ajustes.vOperacionEstado v ON v.OperacionId=o.OperacionId WHERE o.OperacionUuid=@Uuid;
  `);
  const revision = state.recordsets[0][0];
  assert.ok(revision, 'REVISION_91_NO_ENCONTRADA');
  assert.equal(String(revision.BaseSql), DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase);
  assert.equal(`${revision.Organica0}/${revision.Organica1}/${revision.Organica2}/${revision.Organica3}`, '04/24/01/01');
  assert.equal(String(revision.Periodo).trim(), '1926');
  assert.equal(Number(revision.numeroConcepto), 4);
  assert.equal(String(revision.Estatus).trim(), 'A');
  assert.equal(state.recordsets[1].length, 0, 'REVISION_TIENE_TAREA_ACTIVA');
  assert.equal(state.recordsets[2].length, 1, 'EXPEDIENTE_AJUSTE_NO_ENCONTRADO');
  assert.ok(['FIREBIRD_CONFIRMADO','REVISA_RECONCILIADA','COMPLETADA'].includes(String(state.recordsets[2][0].EstadoActual)),
    'ESTADO_EXPEDIENTE_NO_PERMITE_RECONCILIAR');

  const alreadyZero = FUNDS.every((fund) => Number(revision[fund]) === 0);
  assert.ok(alreadyZero || FUNDS.every((fund) => Number(revision[fund]) === EXPECTED[fund]), 'IMPORTES_REVISA_INESPERADOS');
  const evidence = JSON.stringify({ database: revision.BaseSql, idRevision: 91, periodo: '1926', concepto: 4,
    organica: '04/24/01/01', previous: Object.fromEntries(FUNDS.map((fund) => [fund, Number(revision[fund])])),
    calculated: Object.fromEntries(FUNDS.map((fund) => [fund, 0])), firebird: { target: 'AFILIADOS', registros: 0 } });
  const hash = createHash('sha256').update(evidence).digest('hex').toUpperCase();
  let historyId: string | null = null;

  if (execute && !alreadyZero) {
    const update = await new sql.Request(transaction)
      .input('Actor', sql.NVarChar(100), 'omg')
      .input('OperacionId', sql.BigInt, state.recordsets[2][0].OperacionId)
      .input('Hash', sql.Char(64), hash)
      .input('Evidence', sql.NVarChar(sql.MAX), evidence)
      .query(`
        INSERT INTO conciliacion.RevisionHistorico(IdRevision,Organica0,Organica1,Organica2,Organica3,Periodo,
          IdCatalogoRevision,CAIR,FRA,FRE,PRESTACIONES,FH,FV,VIVIENDA,FAA,FAE,FAT,FAI,Estatus,Usuario,
          FechaAlta,FechaActualizacion,LiquidacionSnapshotId,TipoOperacion,UsuarioOperacion)
        OUTPUT INSERTED.IdRevisionHistorico
        SELECT IdRevision,Organica0,Organica1,Organica2,Organica3,Periodo,IdCatalogoRevision,
          CAIR,FRA,FRE,PRESTACIONES,FH,FV,VIVIENDA,FAA,FAE,FAT,FAI,Estatus,Usuario,
          FechaAlta,FechaActualizacion,LiquidacionSnapshotId,'REVERSION_BAJA',@Actor
        FROM conciliacion.Revision WHERE IdRevision=91;

        UPDATE conciliacion.Revision SET CAIR=0,FRA=0,FRE=0,PRESTACIONES=0,FH=0,FV=0,VIVIENDA=0,
          FAA=0,FAE=0,FAT=0,FAI=0,FechaActualizacion=SYSDATETIME() WHERE IdRevision=91;
        SELECT @@ROWCOUNT Actualizados;

        INSERT INTO ajustes.OperacionEvento(OperacionId,TipoEvento,Detalle,EvidenciaJson,EvidenciaHash,Actor)
        VALUES(@OperacionId,'REVISA_RECONCILIADA','Concepto 4 de REVISA 1926 recalculado desde AFILIADOS: 0 bajas.',@Evidence,@Hash,@Actor),
          (@OperacionId,'COMPLETADA','Reversion de baja completada en SQL, Firebird y REVISA.',NULL,@Hash,@Actor);
      `);
    historyId = String(update.recordsets[0][0].IdRevisionHistorico);
    assert.equal(Number(update.recordsets[1][0].Actualizados), 1, 'REVISION_NO_ACTUALIZADA_EXACTAMENTE');
  }

  const verify = await new sql.Request(transaction).input('Uuid', sql.UniqueIdentifier, UUID).query(`
    SELECT r.CAIR,r.FRA,r.FRE,r.PRESTACIONES,r.FH,r.FV,r.VIVIENDA,r.FAA,r.FAE,r.FAT,r.FAI
    FROM conciliacion.Revision r WHERE r.IdRevision=91;
    SELECT v.EstadoActual FROM ajustes.vOperacionEstado v WHERE v.OperacionUuid=@Uuid;
  `);
  if (execute) {
    assert.ok(FUNDS.every((fund) => Number(verify.recordsets[0][0][fund]) === 0), 'VERIFICACION_IMPORTES_FALLO');
    assert.equal(String(verify.recordsets[1][0].EstadoActual), 'COMPLETADA');
    await transaction.commit();
  } else {
    await transaction.rollback();
  }
  console.log(JSON.stringify({ mode: execute ? 'EXECUTE' : 'PREVIEW', idRevision: 91, alreadyZero,
    previous: Object.fromEntries(FUNDS.map((fund) => [fund, Number(revision[fund])])), calculated: 'ALL_ZERO',
    firebirdRegistros: 0, evidenceHash: hash, historyId,
    finalState: execute ? 'COMPLETADA' : String(state.recordsets[2][0].EstadoActual) }, null, 2));
  console.log(`REVISA_CONCEPTO4_1926_PRODUCCION_${execute ? 'CORRECTED' : 'PREVIEW'}_OK`);
} catch (error) {
  await transaction.rollback().catch(() => undefined);
  throw error;
} finally {
  await db.closeDatabaseConnection();
}
