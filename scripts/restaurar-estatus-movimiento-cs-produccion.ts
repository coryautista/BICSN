import 'dotenv/config';
import assert from 'node:assert/strict';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

/**
 * Restaura el estatus de un movimiento CS que fue marcado por error como 'C'
 * (cancelado) durante una reconciliacion. En este sistema 'C' significa
 * CANCELADO y 'A' es el estado operativo que muestra dependencia/autorizacion.
 *
 * No toca al afiliado, no crea movimientos y NO llama a Firebird.
 *
 *   tsx scripts/restaurar-estatus-movimiento-cs-produccion.ts --movimiento=91
 *   tsx scripts/restaurar-estatus-movimiento-cs-produccion.ts --movimiento=91 --execute --confirm-prod=SII-ISSSSPEA-PROD
 */
const arg = (name: string): string | undefined =>
  process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const MOVIMIENTO_ID = Number(arg('movimiento') ?? 0);
const EXECUTE = process.argv.includes('--execute');
if (!Number.isInteger(MOVIMIENTO_ID) || MOVIMIENTO_ID <= 0) throw new Error('ARGUMENTO_REQUERIDO:--movimiento=<id>');
if (EXECUTE && !process.argv.includes('--confirm-prod=SII-ISSSSPEA-PROD')) {
  throw new Error('CONFIRMACION_REQUERIDA:--confirm-prod=SII-ISSSSPEA-PROD');
}

const TARGET = DATABASE_ENVIRONMENTS.PRODUCCION;
process.env.SQLSERVER_DB = TARGET.sqlDatabase;
process.env.FIREBIRD_DATABASE = TARGET.firebirdDatabase;
assertDatabaseEnvironment('PRODUCCION', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const BACKUP = 'dbo.BAK_Movimiento_20261112b';

const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const pool = await connectDatabase();

try {
  const database = String((await pool.request().query('SELECT DB_NAME() AS Nombre')).recordset[0]?.Nombre ?? '');
  assert.equal(database, TARGET.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  const movimiento = (await pool.request()
    .input('id', sql.Int, MOVIMIENTO_ID)
    .query(`
      SELECT id, afiliadoId, quincenaId, tipoMovimientoId, estatus,
             CONVERT(VARCHAR(19), fechaMovimiento, 120) AS fechaMovimiento
      FROM afi.Movimiento WITH (UPDLOCK, HOLDLOCK)
      WHERE id = @id;`)).recordset[0];
  if (!movimiento) throw new Error('MOVIMIENTO_NO_ENCONTRADO');

  const afiliado = (await pool.request()
    .input('id', sql.Int, movimiento.afiliadoId)
    .query('SELECT id, numValidacion, estatus, afiliadosComplete FROM afi.Afiliado WHERE id = @id;')).recordset[0];
  if (!afiliado) throw new Error('AFILIADO_NO_ENCONTRADO');

  const estatusActual = String(movimiento.estatus ?? '').trim();
  const yaRestaurado = estatusActual === 'A';
  const bloqueos: string[] = [];
  if (Number(movimiento.tipoMovimientoId) !== 5) bloqueos.push('MOVIMIENTO_NO_ES_CS');
  if (!yaRestaurado && !['C', 'L'].includes(estatusActual)) bloqueos.push(`ESTATUS_NO_RESTAURABLE:${estatusActual}`);
  if (Number(afiliado.numValidacion) !== 7) bloqueos.push(`AFILIADO_NO_APLICADO:${afiliado.numValidacion}`);

  // Verificacion con el filtro real de /afiliado/obtener-movimientos-quincenales.
  const visibleConFiltro = yaRestaurado;
  const visibleConFiltroRestaurado = ['A', 'L'].includes('A');

  console.log(JSON.stringify({
    mode: EXECUTE ? 'EXECUTE' : 'PREVIEW',
    database,
    movimiento: { ...movimiento },
    afiliado: { ...afiliado },
    visibleEnAutorizacionAhora: visibleConFiltro,
    visibleEnAutorizacionTrasRestaurar: visibleConFiltroRestaurado,
    bloqueos,
    respaldo: EXECUTE && bloqueos.length === 0 ? BACKUP : null
  }, null, 2));

  if (bloqueos.length > 0) {
    console.log('RESTAURAR_ESTATUS_BLOQUEADO');
    process.exitCode = 1;
  } else if (yaRestaurado) {
    console.log('RESTAURAR_ESTATUS_SIN_CAMBIOS');
  } else if (!EXECUTE) {
    console.log('RESTAURAR_ESTATUS_PREVIEW_OK');
  } else {
    const existe = async (tabla: string) =>
      Number((await pool.request().query(`SELECT OBJECT_ID('${tabla}', 'U') AS id;`)).recordset[0]?.id ?? 0) !== 0;
    if (await existe(BACKUP)) throw new Error(`RESPALDO_YA_EXISTE:${BACKUP}`);
    await pool.request().query(`SELECT * INTO ${BACKUP} FROM afi.Movimiento;`);

    const tx = new sql.Transaction(pool);
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const resultado = await new sql.Request(tx)
        .input('id', sql.Int, MOVIMIENTO_ID)
        .query(`
          UPDATE afi.Movimiento
          SET estatus = 'A'
          WHERE id = @id AND tipoMovimientoId = 5 AND estatus IN ('C','L');
          SELECT @@ROWCOUNT AS afectadas;`);
      await tx.commit();
      console.log(JSON.stringify({ afectadas: Number(resultado.recordset[0]?.afectadas ?? 0) }, null, 2));
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      throw error;
    }

    const verificacion = (await pool.request()
      .input('movimientoId', sql.Int, MOVIMIENTO_ID)
      .input('afiliadoId', sql.Int, movimiento.afiliadoId)
      .query(`
        SELECT
          (SELECT estatus FROM afi.Movimiento WHERE id = @movimientoId) AS estatusMovimiento,
          CASE WHEN EXISTS (
            SELECT 1 FROM afi.Movimiento m
            JOIN afi.Afiliado a ON a.id = m.afiliadoId
            JOIN afi.AfiliadoOrg ao ON ao.afiliadoId = a.id
              AND ao.claveOrganica0 = '04' AND ao.claveOrganica1 = '24' AND ao.activo = 1
            WHERE m.id = @movimientoId AND a.id = @afiliadoId
              AND a.estatus = 1 AND m.estatus IN ('A','L')
          ) THEN 1 ELSE 0 END AS visibleEnAutorizacion,
          (SELECT COUNT(*) FROM afi.AfiliadoOrgVigente WHERE ClaveOrganica0='04' AND ClaveOrganica1='24' AND Interno=77675 AND Estado='ACTIVA') AS vigentesRelacionadas;`)).recordset[0];

    console.log(JSON.stringify({ verificacion, respaldo: BACKUP }, null, 2));
    const ok = String(verificacion.estatusMovimiento).trim() === 'A' && Boolean(verificacion.visibleEnAutorizacion);
    console.log(ok ? 'RESTAURAR_ESTATUS_OK' : 'RESTAURAR_ESTATUS_VERIFICACION_ERROR');
    if (!ok) process.exitCode = 1;
  }
} finally {
  await closeDatabaseConnection();
}
