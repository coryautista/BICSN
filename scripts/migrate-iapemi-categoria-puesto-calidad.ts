import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import ExcelJS from 'exceljs';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

const QUALITY = DATABASE_ENVIRONMENTS.CALIDAD;
const ORG = { org0: '04', org1: 'A2', org2: '01', org3: '01' } as const;
const VERSION = { anio: 2026, letra: 'A', vigencia: '2026-01-01' } as const;
const EXPECTED_SOURCE_VIGENCIA = '2026-06-30';
const EXPECTED_CUTOFF = '2026-10-12';
const EXPECTED_CATEGORIES = 22;
const EXPECTED_ASSIGNMENTS = 29;
const ACTOR = 'IAPEMI_CALIDAD_MIGRATION';
const MOTIVE = 'BOOTSTRAP IAPEMI 2026-A';
const APPLOCK = 'CATEGORIA-PUESTO-04-A2-01-01';

type FormulaValue = { formula?: string; result?: unknown; sharedFormula?: string };
type Category = {
  categoria: string;
  nombre: string;
  sueldo: string;
  compensacion: string;
  ayudas: string;
  ingreso: string;
  baseConfianza: 'B' | 'C';
  porcentaje: string;
  diasAguinaldo: number;
  diasAguinaldoSindicalizado: number | null;
};
type Assignment = { rfc: string; curp: string; categoria: string; baseConfianza: 'B' | 'C' };
type ParsedWorkbook = {
  categories: Category[];
  assignments: Assignment[];
  sourceVigencia: string;
  cutoff: string;
  fileHash: string;
  categoryHash: string;
  assignmentHash: string;
  aguinaldo: { base: number; sindicalizado: number; confianza: number };
};
type Classification =
  | 'MATCH_NUEVO'
  | 'MATCH_SIN_CAMBIOS'
  | 'AFILIADO_NO_ENCONTRADO'
  | 'AFILIADO_AMBIGUO'
  | 'RFC_CURP_NO_CONCILIAN'
  | 'SIN_AFILIADO_ORG_ACTIVO'
  | 'AFILIADO_EN_OTRA_ORGANICA'
  | 'CATEGORIA_NO_ENCONTRADA'
  | 'CATEGORIA_AMBIGUA'
  | 'RFC_DUPLICADO_EN_FUENTE'
  | 'RELACION_EXISTENTE_DIFERENTE';
type Resolution = { classification: Classification; afiliadoOrgId?: number; categoriaPuestoOrgId?: number };
type HashColumns = { file: string; categories: string; assignments: string };

const execute = process.argv.includes('--execute');
const repairPercentage = process.argv.includes('--repair-porcentaje');
const inputArgument = argumentValue('--input') ?? process.argv.find((value) => /\.xlsx$/i.test(value));
const requestedBackupReference = (
  argumentValue('--backup-reference')
  ?? process.argv.find((value) => /^(LOGICAL_SQL|MSDB):/i.test(value))
)?.trim();
if (!inputArgument) throw new Error('ENTRADA_REQUERIDA:--input=<ruta-xlsx>');
if (execute && !process.argv.includes('--confirm-quality=SII-ISSSSPEA')) {
  throw new Error('CONFIRMACION_REQUERIDA:--confirm-quality=SII-ISSSSPEA');
}

const inputPath = resolve(inputArgument);
const parsed = await parseWorkbook(inputPath);

// The environment must be fixed before importing the module that snapshots its configuration.
process.env.SQLSERVER_DB = QUALITY.sqlDatabase;
process.env.FIREBIRD_DATABASE = QUALITY.firebirdDatabase;
assertDatabaseEnvironment('CALIDAD', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);
const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');

let transaction: sql.Transaction | undefined;
try {
  const pool = await connectDatabase();
  await assertQualityDatabase(pool);
  const backupReference = execute ? await resolveBackupReference(pool, requestedBackupReference) : null;
  transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  await new sql.Request(transaction).batch('SET XACT_ABORT ON;');
  await acquireLock(transaction);

  const migrationFile = await migrationByPrefix('20261025_32');
  const verifierFile = await migrationByPrefix('20261025_33');
  await runSqlFile(transaction, migrationFile);
  const verifierRows = await runSqlFile(transaction, verifierFile);
  if (!verifierRows.some((row) => String(row.Resultado ?? '') === 'CATEGORIA_PUESTO_VERSIONADO_VERIFICACION_OK')) {
    throw new Error('VERIFICADOR_20261025_33_SIN_MARCADOR:CATEGORIA_PUESTO_VERSIONADO_VERIFICACION_OK');
  }

  if (repairPercentage) await setAuditContext(transaction);
  const hashColumns = await resolveHashColumns(transaction);
  const catalog = await ensureCatalog(transaction, parsed, hashColumns);
  const categoryState = await ensureCategories(transaction, catalog.id, parsed.categories);
  const resolutions = await resolveAssignments(transaction, catalog.id, parsed.assignments);
  const classifications = countClassifications(resolutions);
  const allRelationshipsResolvable = resolutions.length === EXPECTED_ASSIGNMENTS
    && resolutions.every((item) => item.afiliadoOrgId !== undefined && item.categoriaPuestoOrgId !== undefined)
    && new Set(resolutions.map((item) => item.afiliadoOrgId)).size === EXPECTED_ASSIGNMENTS;

  let relationshipsUpdated = 0;
  if (allRelationshipsResolvable) {
    await setAuditContext(transaction);
    for (const item of resolutions) {
      if (item.classification !== 'MATCH_SIN_CAMBIOS') {
        const result = await new sql.Request(transaction)
          .input('AfiliadoOrgId', sql.BigInt, item.afiliadoOrgId!)
          .input('CategoriaPuestoOrgId', sql.BigInt, item.categoriaPuestoOrgId!)
          .query(`
            UPDATE afi.AfiliadoOrg
            SET CategoriaPuestoOrgId=@CategoriaPuestoOrgId
            WHERE id=@AfiliadoOrgId
              AND (CategoriaPuestoOrgId IS NULL OR CategoriaPuestoOrgId<>@CategoriaPuestoOrgId);
          `);
        relationshipsUpdated += Number(result.rowsAffected[0] ?? 0);
      }
    }
  }

  let porcentajeSnapshotUpdated = 0;
  if (repairPercentage) {
    await setAuditContext(transaction);
    const pending = await new sql.Request(transaction)
      .input('CatalogoId', sql.BigInt, catalog.id)
      .query(`
        SELECT COUNT(*) Pendientes
        FROM afi.AfiliadoOrg ao
        JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId=ao.CategoriaPuestoOrgId
        WHERE cp.CategoriaPuestoCatalogoId=@CatalogoId AND ao.activo=1
          AND ao.claveOrganica0='04' AND ao.claveOrganica1='A2' AND ao.claveOrganica2='01' AND ao.claveOrganica3='01'
          AND ao.porcentaje<>cp.Porcentaje;
      `);
    porcentajeSnapshotUpdated = Number(pending.recordset[0].Pendientes);
    await new sql.Request(transaction)
      .input('CatalogoId', sql.BigInt, catalog.id)
      .query(`
        UPDATE ao SET porcentaje=cp.Porcentaje, updatedAt=SYSUTCDATETIME()
        FROM afi.AfiliadoOrg ao
        JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId=ao.CategoriaPuestoOrgId
        WHERE cp.CategoriaPuestoCatalogoId=@CatalogoId AND ao.activo=1
          AND ao.claveOrganica0='04' AND ao.claveOrganica1='A2' AND ao.claveOrganica2='01' AND ao.claveOrganica3='01'
          AND ao.porcentaje<>cp.Porcentaje;
      `);
  }

  const persisted = await verifyPersisted(transaction, catalog.id, parsed, hashColumns, allRelationshipsResolvable);
  const summary = {
    environment: 'CALIDAD',
    sqlDatabase: QUALITY.sqlDatabase,
    firebirdDatabase: QUALITY.firebirdDatabase,
    firebirdModified: false,
    mode: execute ? 'EXECUTE' : 'PREVIEW_ROLLBACK',
    inputFile: basename(inputPath),
    sourceVigencia: parsed.sourceVigencia,
    sourceCutoff: parsed.cutoff,
    version: '2026-A',
    officialVigencia: VERSION.vigencia,
    counts: { categories: parsed.categories.length, assignments: parsed.assignments.length },
    hashes: { fileSha256: parsed.fileHash, categorySha256: parsed.categoryHash, assignmentSha256: parsed.assignmentHash },
    classifications,
    relationshipsEligible: allRelationshipsResolvable,
    wouldWrite: {
      schemaMigration: true,
      catalog: catalog.inserted ? 1 : 0,
      catalogHashesUpdated: catalog.hashesUpdated ? 1 : 0,
      categories: categoryState.inserted,
      categoryPercentagesUpdated: categoryState.percentageUpdates,
      afiliadoOrgPercentagesUpdated: porcentajeSnapshotUpdated,
      relationships: allRelationshipsResolvable ? relationshipsUpdated : 0,
      relationshipWritesSkippedAll: !allRelationshipsResolvable,
    },
    repairPercentage,
    persisted,
    backupReference: execute ? backupReference : null,
  };

  if (execute) await transaction.commit();
  else await transaction.rollback();
  transaction = undefined;
  console.log(JSON.stringify(summary, null, 2));
  console.log(allRelationshipsResolvable
    ? 'IAPEMI_CATALOGO_CALIDAD_OK'
    : 'IAPEMI_CATALOGO_CALIDAD_OK_RELACIONES_PENDIENTES');
} catch (error) {
  if (transaction) await transaction.rollback().catch(() => undefined);
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await closeDatabaseConnection().catch(() => undefined);
}

function argumentValue(name: string): string | undefined {
  const inline = process.argv.find((value) => value.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function parseWorkbook(path: string): Promise<ParsedWorkbook> {
  const bytes = await readFile(path);
  const fileHash = sha256(bytes);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  const tabulator = workbook.getWorksheet('TABULADOR');
  const base = workbook.getWorksheet('BASE INFORMACIÓN');
  if (!tabulator || !base) throw new Error('HOJAS_REQUERIDAS_FALTANTES:TABULADOR/BASE INFORMACIÓN');

  const sourceVigencia = dateCell(tabulator.getCell('B5').value, 'TABULADOR!B5');
  const cutoff = dateCell(base.getCell('B6').value, 'BASE INFORMACIÓN!B6');
  if (textCell(tabulator.getCell('B6').value, 'TABULADOR!B6').trim().toUpperCase() !== 'IAPEMI'
    || textCell(base.getCell('B7').value, 'BASE INFORMACIÓN!B7').trim().toUpperCase() !== 'IAPEMI') {
    throw new Error('ENTIDAD_FUENTE_INVALIDA:SE_ESPERA_IAPEMI');
  }
  if (sourceVigencia !== EXPECTED_SOURCE_VIGENCIA) throw new Error(`VIGENCIA_FUENTE_INVALIDA:${sourceVigencia}`);
  if (cutoff !== EXPECTED_CUTOFF) throw new Error(`CORTE_FUENTE_INVALIDO:${cutoff}`);

  const aguinaldo = {
    base: integerCell(tabulator.getCell('B8').value, 'TABULADOR!B8'),
    sindicalizado: integerCell(tabulator.getCell('C8').value, 'TABULADOR!C8'),
    confianza: integerCell(tabulator.getCell('D8').value, 'TABULADOR!D8'),
  };
  if (Object.values(aguinaldo).some((value) => value !== 40)) throw new Error('DIAS_AGUINALDO_INVALIDOS:SE_ESPERAN_40/40/40');

  const categories: Category[] = [];
  for (let row = 12; row <= 33; row += 1) {
    const categoria = normalizeCategory(textCell(tabulator.getCell(row, 1).value, `TABULADOR!A${row}`));
    const nombre = normalizeDescription(textCell(tabulator.getCell(row, 2).value, `TABULADOR!B${row}`));
    const sueldoNumber = numericCell(tabulator.getCell(row, 3).value, `TABULADOR!C${row}`);
    const compensacionNumber = numericCell(tabulator.getCell(row, 4).value, `TABULADOR!D${row}`);
    const ayudasNumber = numericCell(tabulator.getCell(row, 5).value, `TABULADOR!E${row}`);
    const ingresoNumber = cachedNumber(tabulator.getCell(row, 6).value, `TABULADOR!F${row}`);
    const relation = normalizeRelation(textCell(tabulator.getCell(row, 7).value, `TABULADOR!G${row}`));
    const porcentajeRaw = numericCell(tabulator.getCell(row, 8).value, `TABULADOR!H${row}`);
    const porcentajeNumber = displayedNumber(tabulator.getCell(row, 8), `TABULADOR!H${row}`);
    const cotizacionNumber = cachedNumber(tabulator.getCell(row, 10).value, `TABULADOR!J${row}`);
    if (!excelEqual(sueldoNumber + compensacionNumber + ayudasNumber, ingresoNumber)) {
      throw new Error(`TOTAL_TABULADOR_NO_CONCILIA:FILA_${row}`);
    }
    if (!excelEqual(ingresoNumber * porcentajeRaw / 100, cotizacionNumber)) {
      throw new Error(`COTIZACION_TABULADOR_NO_CONCILIA:FILA_${row}`);
    }
    if (!Number.isInteger(porcentajeNumber)) throw new Error(`PORCENTAJE_NO_ENTERO:FILA_${row}`);
    if (porcentajeNumber < 0 || porcentajeNumber > 100) throw new Error(`PORCENTAJE_FUERA_DE_RANGO:FILA_${row}`);
    assertFitsDecimal(String(ingresoNumber), 38, 15, `INGRESO:FILA_${row}`);
    assertFitsDecimal(String(porcentajeNumber), 18, 15, `PORCENTAJE:FILA_${row}`);
    categories.push({
      categoria,
      nombre,
      sueldo: String(sueldoNumber),
      compensacion: String(compensacionNumber),
      ayudas: String(ayudasNumber),
      ingreso: String(ingresoNumber),
      baseConfianza: relation,
      porcentaje: String(porcentajeNumber),
      diasAguinaldo: relation === 'B' ? aguinaldo.base : aguinaldo.confianza,
      diasAguinaldoSindicalizado: relation === 'B' ? aguinaldo.sindicalizado : null,
    });
  }
  if (categories.length !== EXPECTED_CATEGORIES) throw new Error(`CATEGORIAS_ESPERADAS:${EXPECTED_CATEGORIES}`);
  if (new Set(categories.map((item) => item.categoria)).size !== EXPECTED_CATEGORIES) {
    throw new Error('CATEGORIAS_NORMALIZADAS_DUPLICADAS');
  }

  const categoryRelations = new Map(categories.map((item) => [item.categoria, item.baseConfianza]));
  const assignments: Assignment[] = [];
  for (let row = 12; row <= 40; row += 1) {
    const curp = normalizeIdentifier(textCell(base.getCell(row, 6).value, `BASE INFORMACIÓN!F${row}`));
    const rfc = normalizeIdentifier(textCell(base.getCell(row, 7).value, `BASE INFORMACIÓN!G${row}`));
    const categoria = normalizeCategory(textCell(base.getCell(row, 16).value, `BASE INFORMACIÓN!P${row}`));
    const relation = normalizeRelation(cachedText(base.getCell(row, 24).value, `BASE INFORMACIÓN!X${row}`));
    if (!categoryRelations.has(categoria)) throw new Error(`CATEGORIA_BASE_NO_EXISTE_EN_TABULADOR:FILA_${row}`);
    if (categoryRelations.get(categoria) !== relation) throw new Error(`RELACION_BASE_NO_CONCILIA:FILA_${row}`);
    assignments.push({ rfc, curp, categoria, baseConfianza: relation });
  }
  if (assignments.length !== EXPECTED_ASSIGNMENTS) throw new Error(`ASIGNACIONES_ESPERADAS:${EXPECTED_ASSIGNMENTS}`);

  const canonicalCategories = [...categories]
    .sort((a, b) => a.categoria.localeCompare(b.categoria, 'es'))
    .map((item) => [item.categoria, item.nombre, item.sueldo, item.compensacion, item.ayudas, item.ingreso,
      item.baseConfianza, item.porcentaje, item.diasAguinaldo, item.diasAguinaldoSindicalizado]);
  const canonicalAssignments = [...assignments]
    .sort((a, b) => `${a.rfc}|${a.curp}|${a.categoria}`.localeCompare(`${b.rfc}|${b.curp}|${b.categoria}`))
    .map((item) => [item.rfc, item.curp, item.categoria, item.baseConfianza]);
  return {
    categories,
    assignments,
    sourceVigencia,
    cutoff,
    fileHash,
    categoryHash: sha256(JSON.stringify(canonicalCategories)),
    assignmentHash: sha256(JSON.stringify(canonicalAssignments)),
    aguinaldo,
  };
}

function textCell(value: ExcelJS.CellValue, location: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`TEXTO_REQUERIDO:${location}`);
  return value;
}

function numericCell(value: ExcelJS.CellValue, location: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`NUMERO_CACHEADO_REQUERIDO:${location}`);
  return value;
}

function displayedNumber(cell: ExcelJS.Cell, location: string): number {
  const number = numericCell(cell.value, location);
  const format = String(cell.numFmt ?? 'General');
  const decimalsMatch = format.match(/^[0#]+(?:\.([0#]+))?$/);
  if (!decimalsMatch) return number;
  const decimals = decimalsMatch[1] ? decimalsMatch[1].length : 0;
  return Number(number.toFixed(decimals));
}

function cachedNumber(value: ExcelJS.CellValue, location: string): number {
  if (!value || typeof value !== 'object' || value instanceof Date || !('result' in value)) {
    throw new Error(`RESULTADO_FORMULA_REQUERIDO:${location}`);
  }
  return numericCell((value as FormulaValue).result as ExcelJS.CellValue, location);
}

function cachedText(value: ExcelJS.CellValue, location: string): string {
  if (!value || typeof value !== 'object' || value instanceof Date || !('result' in value)) {
    throw new Error(`RESULTADO_FORMULA_REQUERIDO:${location}`);
  }
  return textCell((value as FormulaValue).result as ExcelJS.CellValue, location);
}

function integerCell(value: ExcelJS.CellValue, location: string): number {
  const number = numericCell(value, location);
  if (!Number.isInteger(number)) throw new Error(`ENTERO_REQUERIDO:${location}`);
  return number;
}

function dateCell(value: ExcelJS.CellValue, location: string): string {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw new Error(`FECHA_REQUERIDA:${location}`);
  return value.toISOString().slice(0, 10);
}

function normalizeCategory(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toUpperCase();
}

function normalizeDescription(value: string): string {
  return value.trim();
}

function normalizeIdentifier(value: string): string {
  return value.trim().replace(/\s+/g, '').toUpperCase();
}

function normalizeRelation(value: string): 'B' | 'C' {
  const normalized = value.trim().replace(/\s+/g, ' ').toUpperCase();
  if (normalized === 'BASE' || normalized === 'B') return 'B';
  if (normalized === 'CONFIANZA' || normalized === 'C') return 'C';
  throw new Error('TIPO_RELACION_LABORAL_INVALIDO');
}

function excelEqual(expected: number, cached: number): boolean {
  return Math.abs(expected - cached) <= Number.EPSILON * 64 * Math.max(1, Math.abs(expected), Math.abs(cached));
}

function assertFitsDecimal(value: string, precision: number, scale: number, location: string): void {
  const match = /^-?(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match || match[1].length > precision - scale || (match[2]?.length ?? 0) > scale) {
    throw new Error(`DECIMAL_NO_REPRESENTABLE_SIN_REDONDEO:${location}`);
  }
}

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex').toUpperCase();
}

async function assertQualityDatabase(pool: sql.ConnectionPool): Promise<void> {
  const result = await pool.request().query('SELECT DB_NAME() AS BaseDatos;');
  const actual = String(result.recordset[0]?.BaseDatos ?? '');
  if (actual !== QUALITY.sqlDatabase) throw new Error(`DESTINO_SQL_NO_PERMITIDO:${actual}`);
}

async function resolveBackupReference(pool: sql.ConnectionPool, provided?: string): Promise<string> {
  if (provided) return provided;
  const result = await pool.request().input('DatabaseName', sql.NVarChar(128), QUALITY.sqlDatabase).query(`
    SELECT TOP (1)
      CONVERT(VARCHAR(36), bs.backup_set_uuid) BackupUuid,
      bs.backup_finish_date BackupFinishDate
    FROM msdb.dbo.backupset bs
    WHERE bs.database_name=@DatabaseName AND bs.type IN ('D','I') AND bs.backup_finish_date IS NOT NULL
    ORDER BY bs.backup_finish_date DESC;
  `);
  const row = result.recordset[0];
  if (!row?.BackupUuid || !(row.BackupFinishDate instanceof Date)) {
    throw new Error('RESPALDO_REQUERIDO:--backup-reference=<referencia-verificable>');
  }
  const ageMilliseconds = Date.now() - row.BackupFinishDate.getTime();
  if (ageMilliseconds < 0 || ageMilliseconds > 24 * 60 * 60 * 1000) {
    throw new Error(`RESPALDO_CALIDAD_MAYOR_A_24_HORAS:${row.BackupFinishDate.toISOString()}`);
  }
  return `MSDB:${String(row.BackupUuid)}:${row.BackupFinishDate.toISOString()}`;
}

async function acquireLock(transaction: sql.Transaction): Promise<void> {
  const result = await new sql.Request(transaction).input('Resource', sql.NVarChar(255), APPLOCK).query(`
    DECLARE @Result INT;
    EXEC @Result=sys.sp_getapplock @Resource=@Resource,@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=0;
    SELECT @Result AS LockResult;
  `);
  if (Number(result.recordset[0]?.LockResult) < 0) throw new Error('IAPEMI_CALIDAD_LOCK_UNAVAILABLE');
}

async function migrationByPrefix(prefix: string): Promise<string> {
  const directory = new URL('../database/migrations/', import.meta.url);
  const matches = (await readdir(directory)).filter((name) => name.startsWith(`${prefix}_`) && name.endsWith('.sql'));
  if (matches.length !== 1) throw new Error(`MIGRACION_${prefix}_ESPERADA_UNICA:ENCONTRADAS_${matches.length}`);
  return matches[0];
}

async function runSqlFile(transaction: sql.Transaction, file: string): Promise<Record<string, unknown>[]> {
  const source = await readFile(new URL(`../database/migrations/${file}`, import.meta.url), 'utf8');
  const rows: Record<string, unknown>[] = [];
  const batches = source.split(/^\s*GO\s*$/gim).map((batch) => batch.trim()).filter(Boolean);
  for (const [index, batch] of batches.entries()) {
    try {
      const result = await new sql.Request(transaction).batch(batch);
      const recordsets = result.recordsets as unknown as Array<Array<Record<string, unknown>>>;
      rows.push(...recordsets.flat());
    } catch (error) {
      const detail = error as { message?: string; lineNumber?: number; procName?: string };
      throw new Error(`${file}:BATCH_${index + 1}:LINE_${detail.lineNumber ?? 'UNKNOWN'}:PROC_${detail.procName ?? 'ADHOC'}:${detail.message ?? String(error)}`);
    }
  }
  return rows;
}

async function resolveHashColumns(transaction: sql.Transaction): Promise<HashColumns> {
  const result = await new sql.Request(transaction).query(`
    SELECT c.name FROM sys.columns c WHERE c.object_id=OBJECT_ID(N'afi.CategoriaPuestoCatalogo');
  `);
  const names = new Set(result.recordset.map((row) => String(row.name)));
  const choose = (purpose: string, candidates: string[]) => {
    const match = candidates.find((name) => names.has(name));
    if (!match) throw new Error(`COLUMNA_HASH_${purpose}_FALTANTE`);
    return match;
  };
  return {
    file: choose('ARCHIVO', ['FuenteHash', 'ArchivoHash', 'HashArchivo', 'FuenteArchivoHash']),
    categories: choose('CATEGORIAS', ['TabuladorHash', 'CategoriasHash', 'HashCategorias', 'CategoriasLogicasHash']),
    assignments: choose('ASIGNACIONES', ['AsignacionesHash', 'HashAsignaciones', 'AsignacionesLogicasHash']),
  };
}

function identifier(name: string): string {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) throw new Error('IDENTIFICADOR_SQL_INVALIDO');
  return `[${name}]`;
}

async function ensureCatalog(
  transaction: sql.Transaction,
  parsedWorkbook: ParsedWorkbook,
  hashColumns: HashColumns,
): Promise<{ id: number; inserted: boolean; hashesUpdated: boolean }> {
  const hashes = `${identifier(hashColumns.file)} ArchivoHash,${identifier(hashColumns.categories)} CategoriasHash,${identifier(hashColumns.assignments)} AsignacionesHash`;
  const request = new sql.Request(transaction)
    .input('Org0', sql.Char(2), ORG.org0).input('Org1', sql.Char(2), ORG.org1)
    .input('Org2', sql.VarChar(2), ORG.org2).input('Org3', sql.VarChar(2), ORG.org3)
    .input('Anio', sql.SmallInt, VERSION.anio).input('NumeroVersion', sql.SmallInt, 1);
  const existing = await request.query(`
    SELECT CategoriaPuestoCatalogoId,Activo,LetraVersion,VigenciaInicio,VigenciaFin,
      FuenteVigenciaVisible,FuenteFechaCorte,${hashes}
    FROM afi.CategoriaPuestoCatalogo WITH (UPDLOCK,HOLDLOCK)
    WHERE Org0=@Org0 AND Org1=@Org1 AND Org2=@Org2 AND Org3=@Org3
      AND AnioVigencia=@Anio AND NumeroVersion=@NumeroVersion;
  `);
  if (existing.recordset.length > 1) throw new Error('CATALOGO_2026_A_DUPLICADO');
  if (existing.recordset.length === 1) {
    const row = existing.recordset[0];
    const visibleDate = row.FuenteVigenciaVisible instanceof Date
      ? row.FuenteVigenciaVisible.toISOString().slice(0, 10) : String(row.FuenteVigenciaVisible).slice(0, 10);
    const cutoffDate = row.FuenteFechaCorte instanceof Date
      ? row.FuenteFechaCorte.toISOString().slice(0, 10) : String(row.FuenteFechaCorte).slice(0, 10);
    const officialDate = row.VigenciaInicio instanceof Date
      ? row.VigenciaInicio.toISOString().slice(0, 10) : String(row.VigenciaInicio).slice(0, 10);
    if (!Boolean(row.Activo) || String(row.LetraVersion).trim() !== VERSION.letra
      || officialDate !== VERSION.vigencia || row.VigenciaFin != null
      || visibleDate !== parsedWorkbook.sourceVigencia || cutoffDate !== parsedWorkbook.cutoff) {
      throw new Error('CATALOGO_2026_A_EXISTE_CON_HASH_DIFERENTE');
    }
    const hashesMatch = String(row.ArchivoHash).trim() === parsedWorkbook.fileHash
      && String(row.CategoriasHash).trim() === parsedWorkbook.categoryHash
      && String(row.AsignacionesHash).trim() === parsedWorkbook.assignmentHash;
    if (!hashesMatch && !repairPercentage) throw new Error('CATALOGO_2026_A_EXISTE_CON_HASH_DIFERENTE');
    if (!hashesMatch) {
      await new sql.Request(transaction)
        .input('CatalogoId', sql.BigInt, Number(row.CategoriaPuestoCatalogoId))
        .input('ArchivoHash', sql.Char(64), parsedWorkbook.fileHash)
        .input('CategoriasHash', sql.Char(64), parsedWorkbook.categoryHash)
        .input('AsignacionesHash', sql.Char(64), parsedWorkbook.assignmentHash)
        .query(`
          UPDATE afi.CategoriaPuestoCatalogo
          SET ${identifier(hashColumns.file)}=@ArchivoHash,
              ${identifier(hashColumns.categories)}=@CategoriasHash,
              ${identifier(hashColumns.assignments)}=@AsignacionesHash
          WHERE CategoriaPuestoCatalogoId=@CatalogoId;
        `);
    }
    return { id: Number(row.CategoriaPuestoCatalogoId), inserted: false, hashesUpdated: !hashesMatch };
  }

  const active = await new sql.Request(transaction)
    .input('Org0', sql.Char(2), ORG.org0).input('Org1', sql.Char(2), ORG.org1)
    .input('Org2', sql.VarChar(2), ORG.org2).input('Org3', sql.VarChar(2), ORG.org3)
    .query('SELECT COUNT(*) Total FROM afi.CategoriaPuestoCatalogo WITH (UPDLOCK,HOLDLOCK) WHERE Org0=@Org0 AND Org1=@Org1 AND Org2=@Org2 AND Org3=@Org3 AND Activo=1;');
  if (Number(active.recordset[0].Total) !== 0) throw new Error('YA_EXISTE_CATALOGO_ACTIVO_PARA_ORGANICA');

  const inserted = await new sql.Request(transaction)
    .input('Org0', sql.Char(2), ORG.org0).input('Org1', sql.Char(2), ORG.org1)
    .input('Org2', sql.VarChar(2), ORG.org2).input('Org3', sql.VarChar(2), ORG.org3)
    .input('Anio', sql.SmallInt, VERSION.anio).input('NumeroVersion', sql.SmallInt, 1)
    .input('Vigencia', sql.Date, VERSION.vigencia)
    .input('FuenteVigencia', sql.Date, parsedWorkbook.sourceVigencia)
    .input('FuenteCorte', sql.Date, parsedWorkbook.cutoff)
    .input('ArchivoHash', sql.Char(64), parsedWorkbook.fileHash)
    .input('CategoriasHash', sql.Char(64), parsedWorkbook.categoryHash)
    .input('AsignacionesHash', sql.Char(64), parsedWorkbook.assignmentHash)
    .input('CreatedBy', sql.NVarChar(100), ACTOR)
    .query(`
      INSERT afi.CategoriaPuestoCatalogo
        (Org0,Org1,Org2,Org3,AnioVigencia,NumeroVersion,VigenciaInicio,VigenciaFin,Activo,CategoriaPuestoCatalogoOrigenId,
         ${identifier(hashColumns.file)},${identifier(hashColumns.categories)},${identifier(hashColumns.assignments)},
         FuenteVigenciaVisible,FuenteFechaCorte,CreatedBy)
      OUTPUT INSERTED.CategoriaPuestoCatalogoId
       VALUES (@Org0,@Org1,@Org2,@Org3,@Anio,@NumeroVersion,@Vigencia,NULL,1,NULL,@ArchivoHash,@CategoriasHash,@AsignacionesHash,
        @FuenteVigencia,@FuenteCorte,@CreatedBy);
    `);
  return { id: Number(inserted.recordset[0].CategoriaPuestoCatalogoId), inserted: true, hashesUpdated: false };
}

async function ensureCategories(
  transaction: sql.Transaction,
  catalogId: number,
  categories: Category[],
): Promise<{ inserted: number }> {
  let inserted = 0;
  let percentageUpdates = 0;
  for (const category of categories) {
    const existing = await new sql.Request(transaction)
      .input('CatalogoId', sql.BigInt, catalogId).input('Categoria', sql.NVarChar(200), category.categoria)
      .query(`
        SELECT CategoriaPuestoOrgId,Nivel,Org0,Org1,Org2,Org3,Categoria,NombreCategoria,
          CONVERT(VARCHAR(80),IngresoBrutoMensual) IngresoBrutoMensual,VigenciaInicio,VigenciaFin,
          BaseConfianza,CONVERT(VARCHAR(80),Porcentaje) Porcentaje,Sindicalizado,DiasAguinaldo,DiasAguinaldoSindicalizado
        FROM afi.CategoriaPuestoOrg WITH (UPDLOCK,HOLDLOCK)
        WHERE CategoriaPuestoCatalogoId=@CatalogoId AND Categoria=@Categoria;
      `);
    if (existing.recordset.length > 1) throw new Error(`CATEGORIA_PERSISTIDA_DUPLICADA:${category.categoria}`);
    if (existing.recordset.length === 0) {
      await new sql.Request(transaction)
        .input('CatalogoId', sql.BigInt, catalogId).input('Nivel', sql.TinyInt, 3)
        .input('Org0', sql.Char(2), ORG.org0).input('Org1', sql.Char(2), ORG.org1)
        .input('Org2', sql.Char(2), ORG.org2).input('Org3', sql.Char(2), ORG.org3)
        .input('Categoria', sql.NVarChar(200), category.categoria).input('Nombre', sql.NVarChar(200), category.nombre)
        .input('Ingreso', sql.VarChar(80), category.ingreso).input('Vigencia', sql.DateTime2, VERSION.vigencia)
        .input('BaseConfianza', sql.NVarChar(1), category.baseConfianza)
        .input('Porcentaje', sql.VarChar(80), category.porcentaje)
        .input('Dias', sql.SmallInt, category.diasAguinaldo)
        .input('DiasSindicalizado', sql.SmallInt, category.diasAguinaldoSindicalizado)
        .query(`
          INSERT afi.CategoriaPuestoOrg
            (CategoriaPuestoCatalogoId,Nivel,Org0,Org1,Org2,Org3,Categoria,NombreCategoria,IngresoBrutoMensual,
             VigenciaInicio,VigenciaFin,BaseConfianza,Porcentaje,Sindicalizado,DiasAguinaldo,DiasAguinaldoSindicalizado)
           VALUES (@CatalogoId,@Nivel,@Org0,@Org1,@Org2,@Org3,@Categoria,@Nombre,CONVERT(DECIMAL(38,15),@Ingreso),
              @Vigencia,NULL,@BaseConfianza,CONVERT(DECIMAL(18,15),@Porcentaje),NULL,@Dias,@DiasSindicalizado);
        `);
      inserted += 1;
    } else {
      const differences = categoryDifferences(existing.recordset[0], category);
      if (differences.length === 1 && differences[0] === 'porcentaje' && repairPercentage) {
        await new sql.Request(transaction)
          .input('CategoriaPuestoOrgId', sql.BigInt, Number(existing.recordset[0].CategoriaPuestoOrgId))
          .input('Porcentaje', sql.VarChar(80), category.porcentaje)
          .query(`
            UPDATE afi.CategoriaPuestoOrg
            SET Porcentaje=CONVERT(DECIMAL(18,15),@Porcentaje)
            WHERE CategoriaPuestoOrgId=@CategoriaPuestoOrgId;
          `);
        percentageUpdates += 1;
      } else {
        assertCategoryRow(existing.recordset[0], category);
      }
    }
  }
  const all = await new sql.Request(transaction).input('CatalogoId', sql.BigInt, catalogId)
    .query('SELECT COUNT(*) Total,COUNT(DISTINCT Categoria) Unicas FROM afi.CategoriaPuestoOrg WHERE CategoriaPuestoCatalogoId=@CatalogoId;');
  if (Number(all.recordset[0].Total) !== EXPECTED_CATEGORIES || Number(all.recordset[0].Unicas) !== EXPECTED_CATEGORIES) {
    throw new Error('CONTEO_CATEGORIAS_PERSISTIDAS_INVALIDO');
  }
  return { inserted, percentageUpdates };
}

function categoryDifferences(row: Record<string, unknown>, expected: Category): string[] {
  const date = row.VigenciaInicio instanceof Date ? row.VigenciaInicio.toISOString().slice(0, 10) : String(row.VigenciaInicio).slice(0, 10);
  const actual = {
    nivel: Number(row.Nivel), org0: String(row.Org0).trim(), org1: String(row.Org1).trim(),
    org2: String(row.Org2).trim(), org3: String(row.Org3).trim(), categoria: String(row.Categoria),
    nombre: String(row.NombreCategoria), ingreso: decimalCanonical(String(row.IngresoBrutoMensual)),
    vigencia: date, vigenciaFin: row.VigenciaFin, baseConfianza: String(row.BaseConfianza),
    porcentaje: decimalCanonical(String(row.Porcentaje)), sindicalizado: row.Sindicalizado,
    dias: Number(row.DiasAguinaldo), diasSindicalizado: row.DiasAguinaldoSindicalizado == null ? null : Number(row.DiasAguinaldoSindicalizado),
  };
  const wanted = {
    nivel: 3, ...ORG, categoria: expected.categoria, nombre: expected.nombre,
    ingreso: decimalCanonical(expected.ingreso), vigencia: VERSION.vigencia, vigenciaFin: null,
    baseConfianza: expected.baseConfianza, porcentaje: decimalCanonical(expected.porcentaje), sindicalizado: null,
    dias: expected.diasAguinaldo, diasSindicalizado: expected.diasAguinaldoSindicalizado,
  };
  return Object.keys(wanted).filter((key) => JSON.stringify((actual as Record<string, unknown>)[key])
    !== JSON.stringify((wanted as Record<string, unknown>)[key]));
}

function assertCategoryRow(row: Record<string, unknown>, expected: Category): void {
  const differences = categoryDifferences(row, expected);
  if (differences.length) throw new Error(`CATEGORIA_EXISTENTE_DIFIERE:${expected.categoria}:${differences.join(',')}`);
}

function decimalCanonical(value: string): string {
  const normalized = value.trim().replace(/^\+/, '');
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) throw new Error('DECIMAL_PERSISTIDO_INVALIDO');
  const [integer, fraction = ''] = normalized.split('.');
  const cleanFraction = fraction.replace(/0+$/, '');
  return cleanFraction ? `${integer}.${cleanFraction}` : integer;
}

async function resolveAssignments(
  transaction: sql.Transaction,
  catalogId: number,
  assignments: Assignment[],
): Promise<Resolution[]> {
  const pairCounts = new Map<string, number>();
  for (const item of assignments) {
    const key = `${item.rfc}|${item.curp}`;
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
  }
  const resolutions: Resolution[] = [];
  for (const item of assignments) {
    if ((pairCounts.get(`${item.rfc}|${item.curp}`) ?? 0) > 1) {
      resolutions.push({ classification: 'RFC_DUPLICADO_EN_FUENTE' });
      continue;
    }
    const category = await new sql.Request(transaction)
      .input('CatalogoId', sql.BigInt, catalogId).input('Categoria', sql.NVarChar(200), item.categoria)
      .query('SELECT CategoriaPuestoOrgId FROM afi.CategoriaPuestoOrg WHERE CategoriaPuestoCatalogoId=@CatalogoId AND Categoria=@Categoria;');
    if (category.recordset.length === 0) {
      resolutions.push({ classification: 'CATEGORIA_NO_ENCONTRADA' });
      continue;
    }
    if (category.recordset.length > 1) {
      resolutions.push({ classification: 'CATEGORIA_AMBIGUA' });
      continue;
    }
    const matches = await new sql.Request(transaction)
      .input('RFC', sql.NVarChar(20), item.rfc).input('CURP', sql.NVarChar(25), item.curp)
      .query(`
        SELECT id FROM afi.Afiliado
        WHERE UPPER(REPLACE(LTRIM(RTRIM(rfc)),N' ',N''))=@RFC
          AND UPPER(REPLACE(LTRIM(RTRIM(curp)),N' ',N''))=@CURP;
      `);
    if (matches.recordset.length === 0) {
      const partial = await new sql.Request(transaction)
        .input('RFC', sql.NVarChar(20), item.rfc).input('CURP', sql.NVarChar(25), item.curp)
        .query(`
          SELECT
            SUM(CASE WHEN UPPER(REPLACE(LTRIM(RTRIM(rfc)),N' ',N''))=@RFC THEN 1 ELSE 0 END) RfcMatches,
            SUM(CASE WHEN UPPER(REPLACE(LTRIM(RTRIM(curp)),N' ',N''))=@CURP THEN 1 ELSE 0 END) CurpMatches
          FROM afi.Afiliado;
        `);
      const conflict = Number(partial.recordset[0].RfcMatches) > 0 && Number(partial.recordset[0].CurpMatches) > 0;
      resolutions.push({ classification: conflict ? 'RFC_CURP_NO_CONCILIAN' : 'AFILIADO_NO_ENCONTRADO' });
      continue;
    }
    if (matches.recordset.length > 1) {
      resolutions.push({ classification: 'AFILIADO_AMBIGUO' });
      continue;
    }
    const afiliadoId = Number(matches.recordset[0].id);
    const organizations = await new sql.Request(transaction).input('AfiliadoId', sql.Int, afiliadoId).query(`
      SELECT id,claveOrganica0,claveOrganica1,claveOrganica2,claveOrganica3,CategoriaPuestoOrgId
      FROM afi.AfiliadoOrg
      WHERE afiliadoId=@AfiliadoId AND activo=1;
    `);
    const exact = organizations.recordset.filter((row) => String(row.claveOrganica0).trim() === ORG.org0
      && String(row.claveOrganica1).trim() === ORG.org1 && String(row.claveOrganica2).trim() === ORG.org2
      && String(row.claveOrganica3).trim() === ORG.org3);
    if (exact.length === 0) {
      resolutions.push({ classification: organizations.recordset.length ? 'AFILIADO_EN_OTRA_ORGANICA' : 'SIN_AFILIADO_ORG_ACTIVO' });
      continue;
    }
    if (exact.length > 1) {
      resolutions.push({ classification: 'AFILIADO_AMBIGUO' });
      continue;
    }
    const categoryId = Number(category.recordset[0].CategoriaPuestoOrgId);
    const current = exact[0].CategoriaPuestoOrgId == null ? null : Number(exact[0].CategoriaPuestoOrgId);
    resolutions.push({
      classification: current === categoryId ? 'MATCH_SIN_CAMBIOS' : current === null ? 'MATCH_NUEVO' : 'RELACION_EXISTENTE_DIFERENTE',
      afiliadoOrgId: Number(exact[0].id),
      categoriaPuestoOrgId: categoryId,
    });
  }
  return resolutions;
}

function countClassifications(items: Resolution[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item.classification] = (counts[item.classification] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

async function setAuditContext(transaction: sql.Transaction): Promise<void> {
  const request = new sql.Request(transaction)
    .input('Actor', sql.NVarChar(100), ACTOR).input('Motivo', sql.NVarChar(300), MOTIVE)
    .input('Vigencia', sql.Date, VERSION.vigencia);
  await request.query(`
    EXEC sys.sp_set_session_context @key=N'userId',@value=@Actor;
    EXEC sys.sp_set_session_context @key=N'CategoriaPuestoMotivo',@value=@Motivo;
    EXEC sys.sp_set_session_context @key=N'CategoriaPuestoActor',@value=@Actor;
    EXEC sys.sp_set_session_context @key=N'CategoriaPuestoFechaEfectiva',@value=@Vigencia;
  `);
  if (repairPercentage) {
    await new sql.Request(transaction).query(`EXEC sys.sp_set_session_context @key=N'CategoriaPuestoAllowUpdate',@value=1;`);
  }
}

async function verifyPersisted(
  transaction: sql.Transaction,
  catalogId: number,
  parsedWorkbook: ParsedWorkbook,
  hashColumns: HashColumns,
  expectRelationships: boolean,
): Promise<Record<string, number>> {
  const result = await new sql.Request(transaction).input('CatalogoId', sql.BigInt, catalogId).query(`
    SELECT
      (SELECT COUNT(*) FROM afi.CategoriaPuestoCatalogo WHERE CategoriaPuestoCatalogoId=@CatalogoId
        AND ${identifier(hashColumns.file)}='${parsedWorkbook.fileHash}'
        AND ${identifier(hashColumns.categories)}='${parsedWorkbook.categoryHash}'
        AND ${identifier(hashColumns.assignments)}='${parsedWorkbook.assignmentHash}') Catalogs,
      (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE CategoriaPuestoCatalogoId=@CatalogoId) Categories,
      (SELECT COUNT(*) FROM afi.AfiliadoOrg ao JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId=ao.CategoriaPuestoOrgId
        WHERE cp.CategoriaPuestoCatalogoId=@CatalogoId AND ao.activo=1
          AND ao.claveOrganica0='04' AND ao.claveOrganica1='A2' AND ao.claveOrganica2='01' AND ao.claveOrganica3='01') Relationships,
      (SELECT COUNT(*) FROM afi.AfiliadoOrgCategoriaHistorico h WHERE h.CategoriaPuestoCatalogoIdNuevo=@CatalogoId) History;
  `);
  const state = Object.fromEntries(Object.entries(result.recordset[0]).map(([key, value]) => [key, Number(value)]));
  if (state.Catalogs !== 1 || state.Categories !== EXPECTED_CATEGORIES) throw new Error('VERIFICACION_PERSISTENCIA_CATALOGO_INVALIDA');
  if (expectRelationships && (state.Relationships !== EXPECTED_ASSIGNMENTS || state.History !== EXPECTED_ASSIGNMENTS)) {
    throw new Error('VERIFICACION_PERSISTENCIA_RELACIONES_INVALIDA');
  }
  return state;
}
