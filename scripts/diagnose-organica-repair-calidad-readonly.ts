/**
 * Reconciliación estrictamente de lectura de intentos anteriores de reparación.
 * Compara los snapshots de SQL Server con las descripciones actuales de Firebird.
 */
const SQL_DATABASE = 'SII-ISSSSPEA';
const FIREBIRD_DATABASE = '/db/db/dbQna1426.fdb';
process.env.SQLSERVER_DB = SQL_DATABASE;
process.env.FIREBIRD_DATABASE = FIREBIRD_DATABASE;
process.env.FIREBIRD_READ_ONLY = 'true';

const { assertDatabaseEnvironment } = await import('../src/config/databaseEnvironments.js');
assertDatabaseEnvironment('CALIDAD', SQL_DATABASE, FIREBIRD_DATABASE);

const [{ connectDatabase, closeDatabaseConnection }, firebird] = await Promise.all([
  import('../src/db/mssql.js'),
  import('../src/db/firebird.js'),
]);

const TABLE_KEYS: Record<string, string[]> = {
  ORGANICA_1: ['CLAVE_ORGANICA_0', 'CLAVE_ORGANICA_1'],
  ORGANICA_2: ['CLAVE_ORGANICA_0', 'CLAVE_ORGANICA_1', 'CLAVE_ORGANICA_2'],
  ORGANICA_3: ['CLAVE_ORGANICA_0', 'CLAVE_ORGANICA_1', 'CLAVE_ORGANICA_2', 'CLAVE_ORGANICA_3'],
};

function rowKey(table: string, keys: Record<string, unknown>): string {
  return `${table}|${TABLE_KEYS[table].map((column) => String(keys[column] ?? '').trim()).join('|')}`;
}

async function main(): Promise<void> {
  const pool = await connectDatabase();
  try {
    const snapshotResult = await pool.request().query(`
      IF OBJECT_ID('dbo.RespaldoNombresOrganicaFirebird', 'U') IS NULL
        SELECT CAST(NULL AS BIGINT) AS RespaldoId, CAST(NULL AS DATETIME2) AS CreatedAt,
          CAST(NULL AS NVARCHAR(300)) AS Motivo, CAST(NULL AS BIT) AS Ejecutado,
          CAST(NULL AS NVARCHAR(30)) AS Tabla, CAST(NULL AS NVARCHAR(200)) AS Claves,
          CAST(NULL AS NVARCHAR(255)) AS TextoOriginal, CAST(NULL AS NVARCHAR(255)) AS TextoCorregido,
          CAST(NULL AS NVARCHAR(5)) AS Estatus WHERE 1 = 0;
      ELSE
        SELECT RespaldoId, CreatedAt, Motivo, Ejecutado, Tabla, Claves,
          TextoOriginal, TextoCorregido, Estatus
        FROM dbo.RespaldoNombresOrganicaFirebird
        ORDER BY RespaldoId;
    `);
    const snapshots = snapshotResult.recordset as Array<Record<string, any>>;
    const charsetMetadata = await firebird.executeTechnicalQuery(`
      SELECT TRIM(RF.RDB$RELATION_NAME) AS RELATION_NAME,
        TRIM(RF.RDB$FIELD_NAME) AS FIELD_NAME,
        F.RDB$FIELD_LENGTH AS FIELD_LENGTH,
        TRIM(CS.RDB$CHARACTER_SET_NAME) AS CHARACTER_SET_NAME
      FROM RDB$RELATION_FIELDS RF
      JOIN RDB$FIELDS F ON F.RDB$FIELD_NAME = RF.RDB$FIELD_SOURCE
      LEFT JOIN RDB$CHARACTER_SETS CS ON CS.RDB$CHARACTER_SET_ID = F.RDB$CHARACTER_SET_ID
      WHERE RF.RDB$RELATION_NAME IN ('ORGANICA_1', 'ORGANICA_2', 'ORGANICA_3')
        AND RF.RDB$FIELD_NAME = 'DESCRIPCION'
      ORDER BY RF.RDB$RELATION_NAME
    `);

    const current = new Map<string, string>();
    const byteSamples: Array<Record<string, unknown>> = [];
    const castComparisons = new Map<string, Record<string, unknown>>();
    for (const [table, keys] of Object.entries(TABLE_KEYS)) {
      const selectKeys = keys.join(', ');
      const rawByteColumns = Array.from({ length: 80 }, (_, index) =>
        `ASCII_VAL(SUBSTRING(CAST(DESCRIPCION AS VARCHAR(160) CHARACTER SET OCTETS) FROM ${index + 1} FOR 1)) AS B${index + 1}`,
      ).join(', ');
      const result = await firebird.executeTechnicalQuery(
        `SELECT ${selectKeys}, DESCRIPCION, OCTET_LENGTH(DESCRIPCION) AS OCTETS,
          CAST(DESCRIPCION AS VARCHAR(160) CHARACTER SET WIN1252) AS TEXT_WIN1252,
          CAST(DESCRIPCION AS VARCHAR(160) CHARACTER SET DOS850) AS TEXT_DOS850,
          ${rawByteColumns} FROM ${table}`,
        [],
        120000,
      );
      for (const row of result as Array<Record<string, unknown>>) {
        const keyValues = Object.fromEntries(keys.map((column) => [column, row[column]]));
        const description = String(row.DESCRIPCION ?? '').trim();
        current.set(rowKey(table, keyValues), description);
        if (description.includes('\uFFFD')) {
          const castKey = `${table}|${description}`;
          castComparisons.set(castKey, {
            tabla: table,
            descripcionNormal: description,
            win1252: String(row.TEXT_WIN1252 ?? '').trim(),
            dos850: String(row.TEXT_DOS850 ?? '').trim(),
          });
          const byteLength = Math.min(Number(row.OCTETS) || 0, 80);
          byteSamples.push({
            tabla: table,
            claves: keyValues,
            descripcion: description,
            longitudBytes: Number(row.OCTETS),
            bytesHex: Array.from({ length: byteLength }, (_, index) => {
              const value = Number(row[`B${index + 1}`]);
              return Number.isFinite(value) ? value.toString(16).padStart(2, '0').toUpperCase() : '??';
            }).join(' '),
          });
        }
      }
    }

    const groups = new Map<string, { total: number; original: number; corregido: number; otro: number; ausente: number; otroEnScope: number; otroFueraScope: number }>();
    const discrepancias = new Map<string, Record<string, unknown> & { vecesEnRespaldo: number }>();
    for (const snapshot of snapshots) {
      let keys: Record<string, unknown>;
      try {
        keys = JSON.parse(String(snapshot.Claves));
      } catch {
        keys = {};
      }
      const table = String(snapshot.Tabla ?? '');
      const currentValue = current.get(rowKey(table, keys));
      const state = currentValue === undefined
        ? 'ausente'
        : currentValue === String(snapshot.TextoOriginal ?? '').trim()
          ? 'original'
          : currentValue === String(snapshot.TextoCorregido ?? '').trim()
            ? 'corregido'
            : 'otro';
      const groupKey = `${snapshot.Motivo}|Ejecutado=${snapshot.Ejecutado}`;
      const group = groups.get(groupKey) ?? { total: 0, original: 0, corregido: 0, otro: 0, ausente: 0, otroEnScope: 0, otroFueraScope: 0 };
      group.total += 1;
      group[state] += 1;
      const inScope = String(keys.CLAVE_ORGANICA_0 ?? '').trim() === '04'
        && String(keys.CLAVE_ORGANICA_1 ?? '').trim() === '24';
      if (state === 'otro') group[inScope ? 'otroEnScope' : 'otroFueraScope'] += 1;
      groups.set(groupKey, group);
      if (state !== 'original') {
        const discrepancyKey = `${rowKey(table, keys)}|${String(snapshot.TextoOriginal ?? '').trim()}`;
        const previous = discrepancias.get(discrepancyKey);
        discrepancias.set(discrepancyKey, {
          respaldoId: snapshot.RespaldoId,
          motivo: snapshot.Motivo,
          ejecutado: snapshot.Ejecutado,
          tabla: table,
          claves: keys,
          enScope04_24: inScope,
          estadoActual: state,
          original: snapshot.TextoOriginal,
          propuesto: snapshot.TextoCorregido,
          actual: currentValue ?? null,
          vecesEnRespaldo: (previous?.vecesEnRespaldo ?? 0) + 1,
        });
      }
    }
    const discrepanciasUnicas = [...discrepancias.values()];
    const interpreted = [...castComparisons.values()];
    const rawByteExamples = byteSamples.filter((sample) => {
      const raw = String(sample.bytesHex ?? '');
      const description = String(sample.descripcion ?? '');
      return /\bA5\b/.test(raw) || description.includes('FONDO ASUNCI') || description.includes('PSIQUIATR');
    });

    console.log(JSON.stringify({
      ambiente: 'CALIDAD',
      sqlServer: SQL_DATABASE,
      firebird: FIREBIRD_DATABASE,
      modo: 'READ_ONLY',
      charsetDeclaradoColumnas: charsetMetadata,
      resumenCast: {
        textosDaniados: interpreted.length,
        castWin1252ConReemplazo: interpreted.filter((row) => String(row.win1252).includes('\uFFFD')).length,
        castWin1252ConYen: interpreted.filter((row) => String(row.win1252).includes('¥')).length,
        castWin1252Ejemplos: interpreted.filter((row) =>
          String(row.descripcionNormal).includes('FONDO ASUNCI')
          || String(row.descripcionNormal).includes('PSIQUIATR')
          || String(row.win1252).includes('¥'),
        ),
      },
      muestrasBytesCrudos: byteSamples.length,
      muestrasBytesCrudosSeleccionadas: rawByteExamples,
      snapshots: snapshots.length,
      grupos: Object.fromEntries(groups),
      discrepanciasNoOriginales: snapshots.length - [...groups.values()].reduce((sum, group) => sum + group.original, 0),
      clavesConDiscrepancia: discrepanciasUnicas.length,
      muestrasDiscrepancias: discrepanciasUnicas,
    }, null, 2));
  } finally {
    await Promise.allSettled([closeDatabaseConnection(), firebird.closeFirebirdPool()]);
  }
}

await main();
