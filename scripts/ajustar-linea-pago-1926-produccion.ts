import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';
import { LineaCapturaService } from '../src/modules/reportes/aplicacionesQNA/domain/services/LineaCapturaService.js';

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-production=SII-ISSSSPEA-PROD');
const actor = argument('actor') ?? process.env.USERNAME ?? 'OpenCode';
const backupPath = argument('backup-reference');
const ticket = argument('ticket');
const motivo = argument('motivo');

if (!backupPath) throw new Error('RESPALDO_REQUERIDO:--backup-reference=<ruta>');
if (!ticket) throw new Error('TICKET_REQUERIDO:--ticket=<referencia>');
if (!motivo || motivo.length < 10) throw new Error('MOTIVO_REQUERIDO:--motivo=<detalle>');
if (execute && !confirmed) throw new Error('CONFIRMACION_REQUERIDA:--confirm-production=SII-ISSSSPEA-PROD');

process.env.ACTIVE_DATABASE_ENVIRONMENT = 'PRODUCCION';
process.env.SQLSERVER_DB = DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase;
process.env.FIREBIRD_DATABASE = DATABASE_ENVIRONMENTS.PRODUCCION.firebirdDatabase;
assertDatabaseEnvironment('PRODUCCION', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const backupHash = createHash('sha256').update(await readFile(backupPath)).digest('hex').toUpperCase();
const migrationSql = await readFile(new URL('../database/migrations/20261015_28_create_linea_pago_ajuste.sql', import.meta.url), 'utf8');
const service = new LineaCapturaService();
const expected = {
  id: 10,
  snapshotId: '7',
  org0: '04', org1: '24', periodo: '1926',
  importeOriginal: '706234.79', lineaOriginal: '042419264762230',
  importeAjustado: '706234.78', fechaLimite: '2026-10-20'
};
const fechaLocal = new Date(2026, 9, 20);
const lineaAjustada = service.generarReferencia11({ referencia4: '0424', periodo: '1926', quincena: 19, fechaLimite: fechaLocal, importe: expected.importeAjustado });
const montoAjustado = service.calcularMontoCondensado(expected.importeAjustado);
const dvAjustado = lineaAjustada.substring(13, 15);
if (lineaAjustada !== '042419264762563' || montoAjustado !== 5 || dvAjustado !== '63') throw new Error('REFERENCIA_AJUSTADA_INESPERADA');

const mssql = await import('../src/db/mssql.js');
const pool = await mssql.connectDatabase();
try {
  if (execute) await pool.request().batch(migrationSql);
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const result = await new sql.Request(transaction)
      .input('id', sql.BigInt, expected.id)
      .query(`
        SELECT DB_NAME() BaseSql,l.*,CONVERT(VARCHAR(40),l.Importe) ImporteA2,
          CONVERT(VARCHAR(40),t.TotalGeneralA2) TotalGeneralA2
        FROM pagos.LineaCapturaPeriodo l WITH(UPDLOCK,HOLDLOCK)
        JOIN liquidacion.QnaSnapshotTotal t ON t.LiquidacionSnapshotId=l.LiquidacionSnapshotId
        WHERE l.LineaCapturaPeriodoId=@id;
        ${execute ? `SELECT * FROM pagos.LineaCapturaPeriodoAjuste WITH(UPDLOCK,HOLDLOCK) WHERE LineaCapturaPeriodoId=@id AND Estatus='ACTIVO';` : `SELECT TOP(0) CAST(NULL AS BIGINT) LineaCapturaPeriodoAjusteId;`}
      `);
    const line = result.recordsets[0]?.[0] as any;
    const active = result.recordsets[1]?.[0] as any;
    if (!line) throw new Error('LINEA_PAGO_NO_ENCONTRADA');
    const checks = {
      database: String(line.BaseSql) === DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase,
      scope: String(line.Org0).trim() === expected.org0 && String(line.Org1).trim() === expected.org1 && String(line.Periodo).trim() === expected.periodo,
      snapshot: String(line.LiquidacionSnapshotId) === expected.snapshotId,
      original: String(line.ImporteA2) === expected.importeOriginal && String(line.LineaCaptura) === expected.lineaOriginal,
      snapshotTotal: String(line.TotalGeneralA2) === expected.importeOriginal,
      status: String(line.Estatus) === 'VIGENTE',
      backupHash
    };
    if (Object.entries(checks).some(([key, value]) => key !== 'backupHash' && value !== true)) throw new Error(`PREFLIGHT_INVALIDO:${JSON.stringify(checks)}`);

    let action = 'PREVIEW_INSERT';
    if (active) {
      const same = String(active.ImporteAjustado) === expected.importeAjustado
        && String(active.LineaCapturaAjustada) === lineaAjustada
        && String(active.HashRespaldo) === backupHash;
      if (!same) throw new Error('AJUSTE_ACTIVO_CONFLICTIVO');
      action = 'SIN_CAMBIOS';
    } else if (execute) {
      await new sql.Request(transaction)
        .input('id', sql.BigInt, expected.id)
        .input('snapshotId', sql.BigInt, expected.snapshotId)
        .input('importeOriginal', sql.Decimal(18, 2), expected.importeOriginal)
        .input('lineaOriginal', sql.VarChar(15), expected.lineaOriginal)
        .input('importeAjustado', sql.Decimal(18, 2), expected.importeAjustado)
        .input('lineaAjustada', sql.VarChar(15), lineaAjustada)
        .input('montoAjustado', sql.TinyInt, montoAjustado)
        .input('dvAjustado', sql.VarChar(2), dvAjustado)
        .input('motivo', sql.NVarChar(500), motivo)
        .input('ticket', sql.NVarChar(200), ticket)
        .input('backupPath', sql.NVarChar(500), backupPath)
        .input('backupHash', sql.Char(64), backupHash)
        .input('actor', sql.NVarChar(100), actor)
        .query(`INSERT pagos.LineaCapturaPeriodoAjuste(
          LineaCapturaPeriodoId,LiquidacionSnapshotId,ImporteOriginal,LineaCapturaOriginal,MontoCondensadoOriginal,DigitoVerificadorOriginal,
          ImporteAjustado,LineaCapturaAjustada,MontoCondensadoAjustado,DigitoVerificadorAjustado,Motivo,Ticket,ReferenciaRespaldo,HashRespaldo,Actor)
          SELECT @id,@snapshotId,@importeOriginal,@lineaOriginal,MontoCondensado,DigitoVerificador,
            @importeAjustado,@lineaAjustada,@montoAjustado,@dvAjustado,@motivo,@ticket,@backupPath,@backupHash,@actor
          FROM pagos.LineaCapturaPeriodo WHERE LineaCapturaPeriodoId=@id;`);
      action = 'INSERTADO';
    }
    if (execute) await transaction.commit(); else await transaction.rollback();
    console.log(JSON.stringify({ mode: execute ? 'EXECUTE' : 'PREVIEW', action, checks, effective: { importe: expected.importeAjustado, lineaCaptura: lineaAjustada, montoCondensado: montoAjustado, digitoVerificador: dvAjustado } }, null, 2));
    console.log(`LINEA_PAGO_1926_AJUSTE_${execute ? 'OK' : 'PREVIEW_OK'}`);
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
} finally {
  await mssql.closeDatabaseConnection();
}

function argument(name: string): string | undefined {
  return process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3).trim();
}
