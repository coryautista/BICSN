import assert from 'node:assert/strict';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';
import { env } from '../src/config/env.js';

const DEVELOPMENT = DATABASE_ENVIRONMENTS.DESARROLLO;
const EXECUTE = process.argv.includes('--execute');
const CONFIRMATION = argument('confirm-development');
const USER = 'CORRECCION_FV_REVISA_1526';
const CURRENT_FV = 2930575.60;
const CORRECT_FV = 2344459.53;
const EXPECTED_FH = 586116.07;
const TARGETS = [
  { periodo: '1426', numeroConcepto: 12 },
  { periodo: '1526', numeroConcepto: 1 }
] as const;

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
      .input('Resource', sql.NVarChar(255), 'BICSN:REVISION:FV:04:24:01:01:1426:1526')
      .query(`DECLARE @Result INT; EXEC @Result=sys.sp_getapplock @Resource=@Resource,@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=10000; SELECT @Result AS Resultado;`);
    assert.ok(Number(lock.recordset[0]?.Resultado) >= 0, 'REVISION_SCOPE_LOCK_NO_ADQUIRIDO');

    const activeTasks = await new sql.Request(transaction).query(`
      SELECT IdRevisionTarea FROM conciliacion.RevisionTarea WITH (UPDLOCK,HOLDLOCK)
      WHERE Organica0='04' AND Organica1='24' AND Organica2='01' AND Organica3='01'
        AND Periodo IN ('1426','1526') AND Estatus IN ('PENDIENTE','PROCESANDO');
    `);
    assert.equal(activeTasks.recordset.length, 0, 'REVISION_TIENE_TAREA_ACTIVA');

    const state = await new sql.Request(transaction).query(`
      SELECT r.*,c.numeroConcepto
      FROM conciliacion.Revision r WITH (UPDLOCK,HOLDLOCK)
      INNER JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision
      WHERE r.Organica0='04' AND r.Organica1='24' AND r.Organica2='01' AND r.Organica3='01'
        AND ((r.Periodo='1426' AND c.numeroConcepto=12)
          OR (r.Periodo='1526' AND c.numeroConcepto=1));
    `);
    assert.equal(state.recordset.length, TARGETS.length, 'REVISION_OBJETIVOS_INCOMPLETOS');

    const operations = state.recordset.map((row) => {
      const target = TARGETS.find((item) =>
        item.periodo === String(row.Periodo).trim() && item.numeroConcepto === Number(row.numeroConcepto));
      assert.ok(target, 'REVISION_OBJETIVO_INESPERADO');
      assert.equal(Number(row.FH), EXPECTED_FH, `FH_INESPERADO_${target.periodo}_${target.numeroConcepto}`);
      const currentFv = Number(row.FV);
      assert.ok(
        currentFv === CURRENT_FV || currentFv === CORRECT_FV,
        `FV_INESPERADO_${target.periodo}_${target.numeroConcepto}`
      );
      return {
        idRevision: String(row.IdRevision),
        periodo: target.periodo,
        numeroConcepto: target.numeroConcepto,
        currentFv,
        operation: currentFv === CORRECT_FV ? 'SIN_CAMBIOS' : 'UPDATE'
      };
    });

    const changed = operations.filter((operation) => operation.operation === 'UPDATE');
    const historyIds: string[] = [];
    if (EXECUTE) {
      for (const operation of changed) {
        const result = await new sql.Request(transaction)
          .input('IdRevision', sql.BigInt, operation.idRevision)
          .input('CorrectFv', sql.Decimal(19, 2), CORRECT_FV)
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
            SET FV=@CorrectFv,FechaActualizacion=SYSDATETIME()
            WHERE IdRevision=@IdRevision;
            SELECT @@ROWCOUNT AS Actualizados;
          `);
        historyIds.push(String(result.recordsets[0][0].IdRevisionHistorico));
        assert.equal(Number(result.recordsets[1][0].Actualizados), 1, 'REVISION_NO_ACTUALIZADA_EXACTAMENTE');
      }
    }

    const output = {
      mode: EXECUTE ? 'EXECUTE' : 'PREVIEW',
      database: DEVELOPMENT.sqlDatabase,
      organica: '04/24/01/01',
      expectedFh: EXPECTED_FH,
      correctedFv: CORRECT_FV,
      operations,
      historyIds
    };
    if (EXECUTE) await transaction.commit(); else await transaction.rollback();
    console.log(JSON.stringify(output, null, 2));
    console.log(`REVISION_FV_1526_${EXECUTE ? 'CORRECTED' : 'PREVIEW'}_OK`);
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  } finally {
    await closeDatabaseConnection();
  }
}

function argument(name: string): string | null {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length) ?? null;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
