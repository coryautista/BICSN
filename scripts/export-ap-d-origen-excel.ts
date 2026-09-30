import assert from 'node:assert/strict';
import path from 'node:path';
import ExcelJS from 'exceljs';
import 'dotenv/config';
import { DATABASE_ENVIRONMENTS, PRODUCTION_FIREBIRD_TARGETS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

function argumentValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

const environmentName = (argumentValue('environment') ?? '').toUpperCase();
assert.ok(environmentName === 'DESARROLLO' || environmentName === 'CALIDAD' || environmentName === 'PRODUCCION', 'AMBIENTE_INVALIDO');
const environment = environmentName as 'DESARROLLO' | 'CALIDAD' | 'PRODUCCION';
const target = DATABASE_ENVIRONMENTS[environment];
const output = argumentValue('output');
assert.ok(output, 'OUTPUT_REQUERIDO');

const scope = {
  org0: (argumentValue('org0') ?? '04').toUpperCase().padStart(2, '0'),
  org1: (argumentValue('org1') ?? '24').toUpperCase().padStart(2, '0'),
  org2: (argumentValue('org2') ?? '01').toUpperCase().padStart(2, '0'),
  org3: (argumentValue('org3') ?? '01').toUpperCase().padStart(2, '0'),
};
for (const value of Object.values(scope)) assert.match(value, /^[A-Z0-9]{2}$/, 'ORGANICA_INVALIDA');

process.env.SQLSERVER_DB = target.sqlDatabase;
process.env.FIREBIRD_DATABASE = target.firebirdDatabase;
if (environment === 'PRODUCCION') {
  assert.equal(argumentValue('confirm-firebird'), 'AFILIADOS', 'CONFIRMACION_FIREBIRD_REQUERIDA');
  const productionFirebird = PRODUCTION_FIREBIRD_TARGETS.AFILIADOS;
  process.env.FIREBIRD_HOST = productionFirebird.host;
  process.env.FIREBIRD_PORT = String(productionFirebird.port);
  process.env.FIREBIRD_DATABASE = productionFirebird.database;
}
process.env.FIREBIRD_READ_ONLY = 'true';
process.env.FIREBIRD_CATALOG_ENABLED = 'true';
assertDatabaseEnvironment(environment, process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const firebird = await import('../src/db/firebird.js');
const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
await connectDatabase();
try {
  const requestedQna = argumentValue('qna');
  if (requestedQna) assert.match(requestedQna, /^(0[1-9]|1[0-9]|2[0-4])\d{2}$/, 'QNA_INVALIDA');
  const periods = requestedQna ? [] : await firebird.executeSafeQuery(
    `SELECT DISTINCT QNA
     FROM AP_D_ORIGEN_TODOS
     WHERE ORG0=? AND ORG1=? AND CORG2=? AND CORG3=? AND STATUS='A'`,
    [scope.org0, scope.org1, scope.org2, scope.org3],
    undefined,
    { org0: scope.org0, org1: scope.org1 },
  );
  const qna = requestedQna ?? periods
    .map((row) => String(row.QNA ?? '').trim())
    .filter((value) => /^\d{4}$/.test(value))
    .sort((left, right) => periodSortValue(right) - periodSortValue(left))[0];
  assert.ok(qna, `SIN_QNA_APLICADA_${environment}_${scope.org0}_${scope.org1}_${scope.org2}_${scope.org3}`);

  const params = [qna, scope.org0, scope.org1, scope.org2, scope.org3];
  const [details, summaries] = await Promise.all([
    firebird.executeSafeQuery(
      `SELECT * FROM AP_D_ORIGEN_TODOS
       WHERE QNA=? AND ORG0=? AND ORG1=? AND CORG2=? AND CORG3=?
       ORDER BY NOEMPLEADO, RFC`,
      params,
      undefined,
      { org0: scope.org0, org1: scope.org1 },
    ),
    firebird.executeSafeQuery(
      `SELECT * FROM AP_D_ORIGEN_RESUMEN
       WHERE PERIODO=? AND ORG0=? AND ORG1=? AND ORG2=? AND ORG3=?
       ORDER BY TIPO`,
      params,
      undefined,
      { org0: scope.org0, org1: scope.org1 },
    ),
  ]);
  assert.ok(details.length > 0, 'DETALLE_APLICADO_VACIO');

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'BICSN';
  workbook.created = new Date();
  const metadata = workbook.addWorksheet('METADATOS');
  metadata.addRows([
    ['Ambiente', environment],
    ['SQL Server', target.sqlDatabase],
    ['Firebird', target.firebirdDatabase],
    ['Organica', `${scope.org0}/${scope.org1}/${scope.org2}/${scope.org3}`],
    ['Ultima QNA aplicada', qna],
    ['Filas AP_D_ORIGEN_TODOS', details.length],
    ['Filas AP_D_ORIGEN_RESUMEN', summaries.length],
    ['Generado', new Date()],
    ['Modo', 'Solo lectura'],
  ]);
  metadata.getColumn(1).font = { bold: true };
  metadata.columns = [{ width: 30 }, { width: 45 }];
  addDataSheet(workbook, 'AP_D_ORIGEN_TODOS', details);
  addDataSheet(workbook, 'AP_D_ORIGEN_RESUMEN', summaries);

  const resolvedOutput = path.resolve(output);
  await workbook.xlsx.writeFile(resolvedOutput);
  console.log(JSON.stringify({ environment, qna, scope, detailRows: details.length, summaryRows: summaries.length, output: resolvedOutput }, null, 2));
  console.log('AP_D_ORIGEN_EXCEL_OK');
} finally {
  await firebird.closeFirebirdPool();
  await closeDatabaseConnection();
}

function periodSortValue(period: string): number {
  return (2000 + Number(period.slice(2, 4))) * 100 + Number(period.slice(0, 2));
}

function addDataSheet(workbook: ExcelJS.Workbook, name: string, rows: Record<string, unknown>[]): void {
  const sheet = workbook.addWorksheet(name);
  if (rows.length === 0) {
    sheet.addRow(['Sin registros']);
    return;
  }
  const headers = Object.keys(rows[0]);
  sheet.columns = headers.map((header) => ({ header, key: header, width: Math.min(Math.max(header.length + 2, 12), 35) }));
  for (const row of rows) sheet.addRow(Object.fromEntries(headers.map((header) => [header, excelValue(row[header])])));
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
}

function excelValue(value: unknown): ExcelJS.CellValue {
  if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value instanceof Date) return value;
  if (typeof value === 'bigint') return value.toString();
  if (Buffer.isBuffer(value)) return value.toString('hex');
  return String(value);
}
