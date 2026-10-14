import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DATABASE_ENVIRONMENTS } from '../src/config/databaseEnvironments.js';

const EXECUTE = process.argv.includes('--execute');
const SQL_CONFIRMATION = argument('confirm-sql');
const ACTOR = argument('actor') ?? '';
const PRODUCTION = DATABASE_ENVIRONMENTS.PRODUCCION;
const FUNDS = ['CAIR', 'FRA', 'FRE', 'PRESTACIONES', 'FH', 'FV', 'VIVIENDA', 'FAA', 'FAE', 'FAT', 'FAI'] as const;
const TARGETS = [
  { idRevision: '40', periodo: '1726', numeroConcepto: 12, snapshotId: '3' },
  { idRevision: '76', periodo: '1826', numeroConcepto: 1, snapshotId: null }
] as const;
const EXPECTED_CURRENT = {
  CAIR: 3414623.49, FRA: 7047613.75, FRE: 39661802.69, PRESTACIONES: 0,
  FH: 595509.67, FV: 2382033.98, VIVIENDA: 0, FAA: 3515189.19,
  FAE: 1757230.52, FAT: 5272419.75, FAI: 116130
};
const CORRECT_AMOUNTS = {
  CAIR: 3414577.92, FRA: 7047511.23, FRE: 39661295.87, PRESTACIONES: 0,
  FH: 595501.70, FV: 2382002.09, VIVIENDA: 0, FAA: 3473765.30,
  FAE: 1736512.38, FAT: 5210277.72, FAI: 114759
};

assert.equal(SQL_CONFIRMATION, PRODUCTION.sqlDatabase, `CONFIRMACION_SQL_REQUERIDA: --confirm-sql=${PRODUCTION.sqlDatabase}`);
if (EXECUTE) assert.ok(ACTOR.length >= 3, 'ACTOR_REQUERIDO');

process.env.ACTIVE_DATABASE_ENVIRONMENT = 'PRODUCCION';
process.env.SQLSERVER_DB = PRODUCTION.sqlDatabase;

async function main(): Promise<void> {
  const { connectDatabase, closeDatabaseConnection, getPool, sql } = await import('../src/db/mssql.js');
  await connectDatabase();
  const transaction = new sql.Transaction(getPool());
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

  try {
    const database = await new sql.Request(transaction).query('SELECT DB_NAME() AS Nombre;');
    assert.equal(String(database.recordset[0]?.Nombre), PRODUCTION.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

    const lock = await new sql.Request(transaction)
      .input('Resource', sql.NVarChar(255), 'BICSN:REVISION:SALDO:04:24:01:01:1726:1826')
      .query(`DECLARE @Result INT;
        EXEC @Result=sys.sp_getapplock @Resource=@Resource,@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=15000;
        SELECT @Result AS Resultado;`);
    assert.ok(Number(lock.recordset[0]?.Resultado) >= 0, 'REVISION_SCOPE_LOCK_NO_ADQUIRIDO');

    const activeTasks = await new sql.Request(transaction).query(`
      SELECT IdRevisionTarea FROM conciliacion.RevisionTarea WITH (UPDLOCK,HOLDLOCK)
      WHERE Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01'
        AND Periodo IN ('1726','1826') AND Estatus IN ('PENDIENTE','PROCESANDO');
    `);
    assert.equal(activeTasks.recordset.length, 0, 'REVISION_TIENE_TAREA_ACTIVA');

    const state = await new sql.Request(transaction).query(`
      SELECT r.*,c.numeroConcepto
      FROM conciliacion.Revision r WITH (UPDLOCK,HOLDLOCK)
      INNER JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision
      WHERE r.IdRevision IN (40,76)
      ORDER BY r.IdRevision;
    `);
    assert.equal(state.recordset.length, TARGETS.length, 'REVISION_OBJETIVOS_INCOMPLETOS');

    const operations = state.recordset.map((row) => {
      const target = TARGETS.find((item) => item.idRevision === String(row.IdRevision));
      assert.ok(target, 'REVISION_OBJETIVO_INESPERADO');
      assert.equal(String(row.Organica0).trim(), '04');
      assert.equal(String(row.Organica1).trim(), '24');
      assert.equal(String(row.Organica2).trim(), '01');
      assert.equal(String(row.Organica3).trim(), '01');
      assert.equal(String(row.Periodo).trim(), target.periodo);
      assert.equal(Number(row.numeroConcepto), target.numeroConcepto);
      assert.equal(String(row.Estatus).trim(), 'A');
      assert.equal(row.LiquidacionSnapshotId == null ? null : String(row.LiquidacionSnapshotId), target.snapshotId);
      const corrected = sameAmounts(row, CORRECT_AMOUNTS);
      assert.ok(corrected || sameAmounts(row, EXPECTED_CURRENT), `IMPORTES_ACTUALES_INESPERADOS_${target.periodo}_C${target.numeroConcepto}`);
      return { ...target, operation: corrected ? 'SIN_CAMBIOS' : 'UPDATE', currentAmounts: amounts(row) };
    });

    const evidence = JSON.stringify({ database: PRODUCTION.sqlDatabase, organica: '04/24/01/01', operations, correctAmounts: CORRECT_AMOUNTS });
    const evidenceHash = createHash('sha256').update(evidence).digest('hex').toUpperCase();
    const historyIds: string[] = [];

    if (EXECUTE) {
      for (const operation of operations.filter((item) => item.operation === 'UPDATE')) {
        const request = new sql.Request(transaction)
          .input('IdRevision', sql.BigInt, operation.idRevision)
          .input('CAIR', sql.Decimal(19, 2), CORRECT_AMOUNTS.CAIR)
          .input('FRA', sql.Decimal(19, 2), CORRECT_AMOUNTS.FRA)
          .input('FRE', sql.Decimal(19, 2), CORRECT_AMOUNTS.FRE)
          .input('FH', sql.Decimal(19, 2), CORRECT_AMOUNTS.FH)
          .input('FV', sql.Decimal(19, 2), CORRECT_AMOUNTS.FV)
          .input('FAA', sql.Decimal(19, 2), CORRECT_AMOUNTS.FAA)
          .input('FAE', sql.Decimal(19, 2), CORRECT_AMOUNTS.FAE)
          .input('FAT', sql.Decimal(19, 2), CORRECT_AMOUNTS.FAT)
          .input('FAI', sql.Decimal(19, 2), CORRECT_AMOUNTS.FAI)
          .input('Actor', sql.NVarChar(100), ACTOR);
        const result = await request.query(`
          INSERT INTO conciliacion.RevisionHistorico (
            IdRevision,Organica0,Organica1,Organica2,Organica3,Periodo,IdCatalogoRevision,
            CAIR,FRA,FRE,PRESTACIONES,FH,FV,VIVIENDA,FAA,FAE,FAT,FAI,Estatus,Usuario,
            FechaAlta,FechaActualizacion,LiquidacionSnapshotId,TipoOperacion,UsuarioOperacion
          ) OUTPUT INSERTED.IdRevisionHistorico
          SELECT IdRevision,Organica0,Organica1,Organica2,Organica3,Periodo,IdCatalogoRevision,
            CAIR,FRA,FRE,PRESTACIONES,FH,FV,VIVIENDA,FAA,FAE,FAT,FAI,Estatus,Usuario,
            FechaAlta,FechaActualizacion,LiquidacionSnapshotId,'CORRECCION',@Actor
          FROM conciliacion.Revision WHERE IdRevision=@IdRevision;

          UPDATE conciliacion.Revision SET
            CAIR=@CAIR,FRA=@FRA,FRE=@FRE,FH=@FH,FV=@FV,FAA=@FAA,FAE=@FAE,FAT=@FAT,FAI=@FAI,
            FechaActualizacion=SYSDATETIME()
          WHERE IdRevision=@IdRevision;
          SELECT @@ROWCOUNT AS Actualizados;
        `);
        assert.equal(Number(result.recordsets[1][0]?.Actualizados), 1, `REVISION_${operation.idRevision}_NO_ACTUALIZADA_EXACTAMENTE`);
        historyIds.push(String(result.recordsets[0][0].IdRevisionHistorico));
      }
    }

    const verification = await new sql.Request(transaction).query(`
      SELECT r.*,c.numeroConcepto FROM conciliacion.Revision r
      INNER JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision
      WHERE r.IdRevision IN (40,76) ORDER BY r.IdRevision;
    `);
    if (EXECUTE) {
      assert.equal(historyIds.length, operations.filter((item) => item.operation === 'UPDATE').length, 'HISTORICOS_INCOMPLETOS');
      for (const row of verification.recordset) assert.ok(sameAmounts(row, CORRECT_AMOUNTS), `VERIFICACION_REVISION_${row.IdRevision}_FALLO`);
      assert.deepEqual(amounts(verification.recordset[0]), amounts(verification.recordset[1]), 'SALDO_1726_1826_NO_COINCIDE');
    }

    const output = { mode: EXECUTE ? 'EXECUTE' : 'PREVIEW', database: PRODUCTION.sqlDatabase, organica: '04/24/01/01', operations,
      correctAmounts: CORRECT_AMOUNTS, evidenceHash, actor: EXECUTE ? ACTOR : null, historyIds };
    if (EXECUTE) await transaction.commit(); else await transaction.rollback();
    console.log(JSON.stringify(output, null, 2));
    console.log(`REVISION_SALDO_1726_1826_${EXECUTE ? 'CORRECTED' : 'PREVIEW'}_OK`);
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  } finally {
    await closeDatabaseConnection();
  }
}

function amounts(row: Record<string, unknown>): Record<(typeof FUNDS)[number], number> {
  return Object.fromEntries(FUNDS.map((fund) => [fund, Number(row[fund])])) as Record<(typeof FUNDS)[number], number>;
}

function sameAmounts(row: Record<string, unknown>, expected: Record<(typeof FUNDS)[number], number>): boolean {
  return FUNDS.every((fund) => Number(row[fund]) === expected[fund]);
}

function argument(name: string): string | null {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length) ?? null;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
