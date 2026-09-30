import assert from 'node:assert/strict';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';
import { env } from '../src/config/env.js';

const DEVELOPMENT = DATABASE_ENVIRONMENTS.DESARROLLO;
const EXECUTE = process.argv.includes('--execute');
const CONFIRMATION = argument('confirm-development');
const ID_REVISION = '18';
const PERIODO = '1526';
const SNAPSHOT_QNA = '120482';
const USER = 'CORRECCION_CONCEPTO13_1526';
const FUNDS = ['CAIR', 'FRA', 'FRE', 'PRESTACIONES', 'FH', 'FV', 'VIVIENDA', 'FAA', 'FAE', 'FAT', 'FAI'] as const;
const EXPECTED_CURRENT = {
  CAIR: 0, FRA: 0, FRE: 0, PRESTACIONES: 0, FH: 0, FV: 0, VIVIENDA: 0,
  FAA: -30581.90, FAE: -15295.53, FAT: -45877.43, FAI: -1079
};
const CORRECT_AMOUNTS = {
  CAIR: 0, FRA: 0, FRE: 0, PRESTACIONES: 0, FH: 0, FV: 0, VIVIENDA: 0,
  FAA: 74228, FAE: 37125.13, FAT: 111353.13, FAI: 2916
};

assertDatabaseEnvironment('DESARROLLO', env.sql.database, env.firebird.database);
if (EXECUTE && CONFIRMATION !== DEVELOPMENT.sqlDatabase) {
  throw new Error(`CONFIRMACION_DESARROLLO_REQUERIDA: --confirm-development=${DEVELOPMENT.sqlDatabase}`);
}

async function main(): Promise<void> {
  const { connectDatabase, closeDatabaseConnection, getPool, sql } = await import('../src/db/mssql.js');
  await connectDatabase();
  const transaction = new sql.Transaction(getPool());
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

  try {
    const database = await new sql.Request(transaction).query('SELECT DB_NAME() AS Nombre;');
    assert.equal(String(database.recordset[0]?.Nombre), DEVELOPMENT.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

    const lock = await new sql.Request(transaction)
      .input('Resource', sql.NVarChar(255), 'BICSN:REVISION:13:1526:04:24:01:01')
      .query(`DECLARE @Result INT; EXEC @Result=sys.sp_getapplock @Resource=@Resource,@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=10000; SELECT @Result AS Resultado;`);
    assert.ok(Number(lock.recordset[0]?.Resultado) >= 0, 'REVISION_SCOPE_LOCK_NO_ADQUIRIDO');

    const activeTask = await new sql.Request(transaction).query(`
      SELECT IdRevisionTarea FROM conciliacion.RevisionTarea WITH (UPDLOCK,HOLDLOCK)
      WHERE Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01'
        AND Periodo='1526' AND Estatus IN ('PENDIENTE','PROCESANDO');
    `);
    assert.equal(activeTask.recordset.length, 0, 'REVISION_1526_TIENE_TAREA_ACTIVA');

    const state = await new sql.Request(transaction)
      .input('IdRevision', sql.BigInt, ID_REVISION)
      .query(`
        SELECT r.*,c.numeroConcepto
        FROM conciliacion.Revision r WITH (UPDLOCK,HOLDLOCK)
        INNER JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision
        WHERE r.IdRevision=@IdRevision;
      `);
    const current = state.recordset[0];
    assert.ok(current, 'REVISION_18_NO_ENCONTRADA');
    assert.equal(Number(current.numeroConcepto), 13, 'REVISION_18_NO_ES_CONCEPTO_13');
    assert.equal(String(current.Organica0).trim(), '04');
    assert.equal(String(current.Organica1).trim(), '24');
    assert.equal(String(current.Organica2).trim(), '01');
    assert.equal(String(current.Organica3).trim(), '01');
    assert.equal(String(current.Periodo).trim(), PERIODO);

    const corrected = sameAmounts(current, CORRECT_AMOUNTS);
    if (!corrected) {
      assert.ok(sameAmounts(current, EXPECTED_CURRENT), 'REVISION_18_IMPORTES_ACTUALES_INESPERADOS');
      assert.equal(String(current.LiquidacionSnapshotId), SNAPSHOT_QNA, 'REVISION_18_SNAPSHOT_INESPERADO');
    }

    let historyId: string | null = null;
    if (EXECUTE && !corrected) {
      const result = await new sql.Request(transaction)
        .input('IdRevision', sql.BigInt, ID_REVISION)
        .input('FAA', sql.Decimal(19, 2), CORRECT_AMOUNTS.FAA)
        .input('FAE', sql.Decimal(19, 2), CORRECT_AMOUNTS.FAE)
        .input('FAT', sql.Decimal(19, 2), CORRECT_AMOUNTS.FAT)
        .input('FAI', sql.Decimal(19, 2), CORRECT_AMOUNTS.FAI)
        .input('UsuarioOperacion', sql.NVarChar(100), USER)
        .query(`
          INSERT INTO conciliacion.RevisionHistorico (
            IdRevision,Organica0,Organica1,Organica2,Organica3,Periodo,IdCatalogoRevision,
            CAIR,FRA,FRE,PRESTACIONES,FH,FV,VIVIENDA,FAA,FAE,FAT,FAI,Estatus,Usuario,
            FechaAlta,FechaActualizacion,LiquidacionSnapshotId,TipoOperacion,UsuarioOperacion
          ) OUTPUT INSERTED.IdRevisionHistorico
          SELECT IdRevision,Organica0,Organica1,Organica2,Organica3,Periodo,IdCatalogoRevision,
            CAIR,FRA,FRE,PRESTACIONES,FH,FV,VIVIENDA,FAA,FAE,FAT,FAI,Estatus,Usuario,
            FechaAlta,FechaActualizacion,LiquidacionSnapshotId,'CORRECCION',@UsuarioOperacion
          FROM conciliacion.Revision WHERE IdRevision=@IdRevision;

          UPDATE conciliacion.Revision
          SET FAA=@FAA,FAE=@FAE,FAT=@FAT,FAI=@FAI,FechaActualizacion=SYSDATETIME()
          WHERE IdRevision=@IdRevision;
          SELECT @@ROWCOUNT AS Actualizados;
        `);
      historyId = String(result.recordsets[0][0].IdRevisionHistorico);
      assert.equal(Number(result.recordsets[1][0].Actualizados), 1, 'REVISION_18_NO_ACTUALIZADA_EXACTAMENTE');
    }

    const output = {
      mode: EXECUTE ? 'EXECUTE' : 'PREVIEW',
      database: DEVELOPMENT.sqlDatabase,
      idRevision: ID_REVISION,
      organica: '04/24/01/01',
      periodo: PERIODO,
      concepto: 13,
      operation: corrected ? 'SIN_CAMBIOS' : 'UPDATE',
      currentAmounts: Object.fromEntries(FUNDS.map((fund) => [fund, Number(current[fund])])),
      correctedAmounts: CORRECT_AMOUNTS,
      historyId
    };
    if (EXECUTE) await transaction.commit(); else await transaction.rollback();
    console.log(JSON.stringify(output, null, 2));
    console.log(`REVISION_CONCEPTO13_1526_${EXECUTE ? 'CORRECTED' : 'PREVIEW'}_OK`);
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  } finally {
    await closeDatabaseConnection();
  }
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
