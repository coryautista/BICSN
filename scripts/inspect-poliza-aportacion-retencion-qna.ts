import {
  DATABASE_ENVIRONMENTS,
  assertDatabaseEnvironment,
} from '../src/config/databaseEnvironments.js';

function argValue(name: string): string | undefined {
  return process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split('=')[1];
}

const environmentArg = argValue('environment')?.toUpperCase();
const environment = environmentArg === 'DESARROLLO' ? 'DESARROLLO' : 'CALIDAD';
const pair = DATABASE_ENVIRONMENTS[environment];

process.env.SQLSERVER_DB = pair.sqlDatabase;
process.env.FIREBIRD_DATABASE = pair.firebirdDatabase;
process.env.FIREBIRD_READ_ONLY = 'true';
assertDatabaseEnvironment(environment, pair.sqlDatabase, pair.firebirdDatabase);

const firebird = await import('../src/db/firebird.js');
const procedureName = (argValue('procedure') ?? 'AQ_POL_APORTACION_RETENCION_QNA').toUpperCase();

if (!/^[A-Z0-9_]+$/.test(procedureName)) {
  throw new Error('Nombre de procedimiento inválido');
}

const sourceStart = Number(argValue('source-start') ?? 1);
if (!Number.isInteger(sourceStart) || sourceStart < 1) {
  throw new Error('source-start inválido');
}

const org0 = argValue('org0');
const org1 = argValue('org1');
const sample = argValue('sample');

let mssqlModule: typeof import('../src/db/mssql.js') | undefined;
if (sample) {
  mssqlModule = await import('../src/db/mssql.js');
  await mssqlModule.connectDatabase();
}

try {
  if (process.argv.includes('--list-periods')) {
    if (!org0 || !org1) throw new Error('Se requieren --org0 y --org1');
    const periods = await firebird.executeTechnicalQuery(
      `SELECT DISTINCT PERIODO
       FROM APORTACION_QUINCENAL_RESUMEN
       WHERE ORG0 = ? AND ORG1 = ?
       ORDER BY PERIODO DESC`,
      [org0, org1],
    );
    console.log(JSON.stringify({ environment, org0, org1, periods }, null, 2));
  } else if (sample) {
    if (!org0 || !org1) throw new Error('Se requieren --org0 y --org1');
    const rows = await firebird.executeSafeQuery(
      `SELECT MOVCUENTA, MOVCARGO, MOVABONO, MOVCONCEPTO
       FROM ${procedureName}(?, ?, ?)`,
      [org0, org1, sample],
      60000,
      { org0, org1 },
    );
    const totalCargo = rows.reduce((sum, row) => sum + Number(row.MOVCARGO ?? 0), 0);
    const totalAbono = rows.reduce((sum, row) => sum + Number(row.MOVABONO ?? 0), 0);
    console.log(
      JSON.stringify(
        {
          environment,
          firebirdDatabase: pair.firebirdDatabase,
          procedureName,
          org0,
          org1,
          sample,
          rowCount: rows.length,
          totalCargo,
          totalAbono,
          rows,
        },
        null,
        2,
      ),
    );
  } else {
    const procedures = await firebird.executeTechnicalQuery(
      `SELECT TRIM(RDB$PROCEDURE_NAME) AS PROCEDURE_NAME
       FROM RDB$PROCEDURES
       WHERE TRIM(RDB$PROCEDURE_NAME) CONTAINING '${procedureName}'
       ORDER BY RDB$PROCEDURE_NAME`,
    );

    const parameters = await firebird.executeTechnicalQuery(
      `SELECT TRIM(pp.RDB$PARAMETER_NAME) AS PARAM_NAME,
              pp.RDB$PARAMETER_TYPE AS PARAM_TYPE,
              pp.RDB$PARAMETER_NUMBER AS PARAM_NUMBER,
              f.RDB$FIELD_TYPE AS FIELD_TYPE,
              f.RDB$FIELD_LENGTH AS FIELD_LENGTH,
              f.RDB$FIELD_SCALE AS FIELD_SCALE,
              f.RDB$FIELD_SUB_TYPE AS FIELD_SUB_TYPE
       FROM RDB$PROCEDURE_PARAMETERS pp
       JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = pp.RDB$FIELD_SOURCE
       WHERE TRIM(pp.RDB$PROCEDURE_NAME) = '${procedureName}'
       ORDER BY pp.RDB$PARAMETER_TYPE, pp.RDB$PARAMETER_NUMBER`,
    );

    const source = await firebird.executeTechnicalQuery(
      `SELECT TRIM(RDB$PROCEDURE_NAME) AS PROCEDURE_NAME,
              CAST(SUBSTRING(RDB$PROCEDURE_SOURCE FROM ${sourceStart} FOR 8000) AS VARCHAR(8000)) AS PROCEDURE_SOURCE
       FROM RDB$PROCEDURES
       WHERE TRIM(RDB$PROCEDURE_NAME) = '${procedureName}'`,
    );

    console.log(
      JSON.stringify(
        {
          environment,
          firebirdDatabase: pair.firebirdDatabase,
          procedureName,
          sourceStart,
          procedures,
          parameters,
          source: source[0]?.PROCEDURE_SOURCE ?? null,
        },
        null,
        2,
      ),
    );
    process.exitCode = procedures.length > 0 ? 0 : 1;
  }
} finally {
  await firebird.closeFirebirdPool();
  if (mssqlModule) await mssqlModule.closeDatabaseConnection();
}
