import 'dotenv/config';
import assert from 'node:assert/strict';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

/**
 * Reconciliacion del movimiento CS que Firebird ya aplico pero cuya actualizacion
 * SQL fallo despues (Invalid column name 'AfiliadoOrgCategoriaHistoricoId').
 *
 * Solo toca SQL Server: NO vuelve a llamar a Firebird ni crea movimientos.
 *   - Marca el movimiento como aprobado (estatus 'C').
 *   - Cambia al afiliado a numValidacion 7 (Aplicado) y afiliadosComplete = 1.
 *   - Registra el historial de estatus.
 *
 *   tsx scripts/reconciliar-movimiento-cs-produccion.ts --movimiento=91
 *   tsx scripts/reconciliar-movimiento-cs-produccion.ts --movimiento=91 --execute --confirm-prod=SII-ISSSSPEA-PROD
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

const SUFIJO = '20261112';
const BACKUPS = {
  movimiento: `dbo.BAK_Movimiento_${SUFIJO}`,
  afiliado: `dbo.BAK_Afiliado_${SUFIJO}`,
  historial: `dbo.BAK_AfiliadoStatusHistory_${SUFIJO}`
};
const ACTOR = 'RECONCILIACION_CS';
const MOTIVO = 'Reconciliacion de aplicacion BDIsspea (fallo de columna en historico de categoria)';
const OBSERVACIONES = 'Firebird ya tenia el movimiento aplicado; se completa el estado en SQL sin reenviarlo.';

const round2 = (valor: number) => Math.round((valor + Number.EPSILON) * 100) / 100;
const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const pool = await connectDatabase();

try {
  const database = String((await pool.request().query('SELECT DB_NAME() AS Nombre')).recordset[0]?.Nombre ?? '');
  assert.equal(database, TARGET.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  const movimiento = (await pool.request()
    .input('id', sql.Int, MOVIMIENTO_ID)
    .query(`
      SELECT id, afiliadoId, quincenaId, tipoMovimientoId, estatus,
             CONVERT(VARCHAR(19), fechaMovimiento, 120) AS fechaMovimiento,
             CONVERT(VARCHAR(19), createdAt, 120) AS creado,
             observaciones
      FROM afi.Movimiento WITH (UPDLOCK, HOLDLOCK)
      WHERE id = @id;`)).recordset[0];
  if (!movimiento) throw new Error('MOVIMIENTO_NO_ENCONTRADO');

  const afiliado = (await pool.request()
    .input('id', sql.Int, movimiento.afiliadoId)
    .query(`
      SELECT a.id, a.folio, a.nombre, a.apellidoPaterno, a.apellidoMaterno,
             a.numValidacion, a.estatus, a.afiliadosComplete,
             s.nombreStatus AS statusActual
      FROM afi.Afiliado a
      LEFT JOIN afi.AfiliadoStatusControl s ON s.numValidacion = a.numValidacion AND s.activo = 1
      WHERE a.id = @id;`)).recordset[0];
  if (!afiliado) throw new Error('AFILIADO_NO_ENCONTRADO');

  const org = (await pool.request()
    .input('afiliadoId', sql.Int, movimiento.afiliadoId)
    .query(`
      SELECT TOP 1 claveOrganica0, claveOrganica1, interno, sueldo, porcentaje, bc
      FROM afi.AfiliadoOrg WHERE afiliadoId = @afiliadoId AND activo = 1 ORDER BY id DESC;`)).recordset[0];

  const statusNuevo = (await pool.request()
    .input('numValidacion', sql.Int, 7)
    .query('SELECT TOP 1 nombreStatus FROM afi.AfiliadoStatusControl WHERE numValidacion = @numValidacion AND activo = 1;')).recordset[0];

  const baseEsperada = org && org.sueldo !== null && org.porcentaje !== null
    ? round2(Number(org.sueldo) * Number(org.porcentaje) / 100)
    : null;

  const yaReconciliado = String(movimiento.estatus).trim() === 'C' && Number(afiliado.numValidacion) === 7;
  const bloqueos: string[] = [];
  if (Number(movimiento.tipoMovimientoId) !== 5) bloqueos.push('MOVIMIENTO_NO_ES_CS');
  if (!['A', 'C'].includes(String(movimiento.estatus).trim())) bloqueos.push(`MOVIMIENTO_ESTATUS:${movimiento.estatus}`);
  if (![2, 7].includes(Number(afiliado.numValidacion))) bloqueos.push(`AFILIADO_NUMVALIDACION:${afiliado.numValidacion}`);
  if (Number(afiliado.estatus) !== 1) bloqueos.push(`AFILIADO_ESTATUS:${afiliado.estatus}`);
  if (!statusNuevo) bloqueos.push('STATUS_7_NO_DISPONIBLE');

  console.log(JSON.stringify({
    mode: EXECUTE ? 'EXECUTE' : 'PREVIEW',
    database,
    movimiento: { ...movimiento },
    afiliado: { ...afiliado },
    organiza: org ? { ...org } : null,
    baseEsperadaFirebird: baseEsperada,
    yaReconciliado,
    bloqueos,
    respaldos: EXECUTE && bloqueos.length === 0 && !yaReconciliado ? BACKUPS : []
  }, null, 2));

  if (bloqueos.length > 0) {
    console.log('RECONCILIAR_CS_BLOQUEADO');
    process.exitCode = 1;
  } else if (yaReconciliado) {
    console.log('RECONCILIAR_CS_SIN_CAMBIOS');
  } else if (!EXECUTE) {
    console.log('RECONCILIAR_CS_PREVIEW_OK');
  } else {
    const existe = async (tabla: string) =>
      Number((await pool.request().query(`SELECT OBJECT_ID('${tabla}', 'U') AS id;`)).recordset[0]?.id ?? 0) !== 0;
    for (const tabla of Object.values(BACKUPS)) {
      if (await existe(tabla)) throw new Error(`RESPALDO_YA_EXISTE:${tabla}`);
    }
    await pool.request().query(`SELECT * INTO ${BACKUPS.movimiento} FROM afi.Movimiento;`);
    await pool.request().query(`SELECT * INTO ${BACKUPS.afiliado} FROM afi.Afiliado;`);
    await pool.request().query(`SELECT * INTO ${BACKUPS.historial} FROM afi.AfiliadoStatusHistory;`);

    const tx = new sql.Transaction(pool);
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const movimientoActualizado = await new sql.Request(tx)
        .input('id', sql.Int, MOVIMIENTO_ID)
        .query(`UPDATE afi.Movimiento SET estatus = 'C' WHERE id = @id AND tipoMovimientoId = 5 AND estatus = 'A'; SELECT @@ROWCOUNT AS afectadas;`);
      const afectadasMovimiento = Number(movimientoActualizado.recordset[0]?.afectadas ?? 0);

      await new sql.Request(tx)
        .input('id', sql.Int, movimiento.afiliadoId)
        .query(`
          UPDATE afi.Afiliado
          SET numValidacion = 7, afiliadosComplete = 1, updatedAt = GETDATE()
          WHERE id = @id AND numValidacion = 2;`);

      await new sql.Request(tx)
        .input('afiliadoId', sql.Int, movimiento.afiliadoId)
        .input('anterior', sql.Int, Number(afiliado.numValidacion))
        .input('nuevo', sql.Int, 7)
        .input('statusAnterior', sql.NVarChar(100), afiliado.statusActual ?? null)
        .input('statusNuevo', sql.NVarChar(100), String(statusNuevo.nombreStatus))
        .input('motivo', sql.NVarChar(500), MOTIVO)
        .input('observaciones', sql.NVarChar(1000), OBSERVACIONES)
        .input('usuarioId', sql.NVarChar(50), ACTOR)
        .input('ipAddress', sql.NVarChar(45), '127.0.0.1')
        .input('userAgent', sql.NVarChar(500), 'reconciliacion-cs')
        .query(`
          INSERT INTO afi.AfiliadoStatusHistory
            (afiliadoId, numValidacionAnterior, numValidacionNuevo, statusAnterior, statusNuevo,
             motivo, observaciones, usuarioId, fechaCambio, ipAddress, userAgent)
          VALUES
            (@afiliadoId, @anterior, @nuevo, @statusAnterior, @statusNuevo,
             @motivo, @observaciones, @usuarioId, SYSDATETIME(), @ipAddress, @userAgent);`);

      await tx.commit();
      console.log(JSON.stringify({ afectadasMovimiento }, null, 2));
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
          (SELECT numValidacion FROM afi.Afiliado WHERE id = @afiliadoId) AS numValidacion,
          (SELECT afiliadosComplete FROM afi.Afiliado WHERE id = @afiliadoId) AS afiliadosComplete,
          (SELECT COUNT(*) FROM afi.AfiliadoStatusHistory WHERE afiliadoId = @afiliadoId AND usuarioId = '${ACTOR}') AS historial;`)).recordset[0];

    console.log(JSON.stringify({ verificacion, respaldos: BACKUPS }, null, 2));
    const ok = String(verificacion.estatusMovimiento).trim() === 'C'
      && Number(verificacion.numValidacion) === 7
      && Number(verificacion.afiliadosComplete) === 1
      && Number(verificacion.historial) >= 1;
    console.log(ok ? 'RECONCILIAR_CS_OK' : 'RECONCILIAR_CS_VERIFICACION_ERROR');
    if (!ok) process.exitCode = 1;
  }
} finally {
  await closeDatabaseConnection();
}
