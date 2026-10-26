import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { basename, resolve } from "node:path";
import ExcelJS from "exceljs";
import sql from "mssql";
import {
  DATABASE_ENVIRONMENTS,
  assertDatabaseEnvironment,
} from "../src/config/databaseEnvironments.js";

const QUALITY = DATABASE_ENVIRONMENTS.CALIDAD;
const ORG = { org0: "04", org1: "B1", org2: "01", org3: "01" } as const;
const VERSION = { anio: 2026, numero: 1, vigencia: "2026-01-01" } as const;
const EXPECTED_SOURCE_VIGENCIA = "2026-06-30";
const EXPECTED_CUTOFF = "2026-10-12";
const EXPECTED_ASSIGNMENTS = 10;
const ACTOR = "UNITI_CALIDAD_MIGRATION";
const MOTIVE = "BOOTSTRAP UNITI 2026-A AFILIADOS";
const APPLOCK = "UNITI-AFILIADOS-04-B1-01-01";

type FormulaValue = {
  formula?: string;
  result?: unknown;
  sharedFormula?: string;
};
type TabuladorRow = {
  categoria: string;
  sueldo: number;
  baseConfianza: "B" | "C";
  porcentaje: number;
};
type PersonRow = {
  row: number;
  noEmpleado: string | null;
  nombre: string;
  apellidoPaterno: string;
  apellidoMaterno: string;
  sexo: string;
  curp: string;
  rfc: string;
  numeroSeguroSocial: string;
  calle: string;
  numeroExterior: string;
  colonia: string;
  codigoPostal: number;
  municipio: string;
  localidad: string;
  estado: string;
  categoria: string;
  quinquenioMensual: number;
};
type Classification =
  | "ALTA_COMPLETA"
  | "YA_EXISTE_SIN_CAMBIOS"
  | "ORG_COMPLEMENTARIA"
  | "CURP_EXISTE_CON_OTRO_RFC"
  | "CATEGORIA_NO_ENCONTRADA";
type Resolution = {
  classification: Classification;
  persona: PersonRow;
  afiliadoId?: number;
  afiliadoOrgId?: number;
};

const execute = process.argv.includes("--execute");
const confirmed = process.argv.includes("--confirm-quality=SII-ISSSSPEA");
const backupReference = (
  argumentValue("--backup-reference") ??
  process.argv.find((value) => /^(LOGICAL_SQL|MSDB):/i.test(value))
)?.trim();
const inputArgument =
  argumentValue("--input") ??
  process.argv.find((value) => /\.xlsx$/i.test(value));
if (!inputArgument) throw new Error("ENTRADA_REQUERIDA:--input=<ruta-xlsx>");
if (execute && !confirmed)
  throw new Error("CONFIRMACION_REQUERIDA:--confirm-quality=SII-ISSSSPEA");
if (execute && !backupReference)
  throw new Error(
    "RESPALDO_REQUERIDO:--backup-reference=<referencia-verificable>",
  );

const inputPath = resolve(inputArgument);
const parsed = await parseWorkbook(inputPath);

process.env.SQLSERVER_DB = QUALITY.sqlDatabase;
process.env.FIREBIRD_DATABASE = QUALITY.firebirdDatabase;
assertDatabaseEnvironment(
  "CALIDAD",
  process.env.SQLSERVER_DB,
  process.env.FIREBIRD_DATABASE,
);
const { connectDatabase, closeDatabaseConnection } =
  await import("../src/db/mssql.js");

let transaction: sql.Transaction | undefined;
try {
  const pool = await connectDatabase();
  await assertQualityDatabase(pool);
  transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  await new sql.Request(transaction).batch("SET XACT_ABORT ON;");
  await acquireLock(transaction);

  const migrationFile = await migrationByPrefix("20261025_34");
  const verifierFile = await migrationByPrefix("20261025_35");
  const sequenceMigration = await migrationByPrefix("20261025_36");
  const sequenceVerifier = await migrationByPrefix("20261025_37");
  await runSqlFile(transaction, migrationFile);
  const verifierRows = await runSqlFile(transaction, verifierFile);
  if (
    !verifierRows.some(
      (row) =>
        String(row.Resultado ?? "") ===
        "AFILIADO_ORG_PRECISION_VERIFICACION_OK",
    )
  ) {
    throw new Error(
      "VERIFICADOR_20261025_35_SIN_MARCADOR:AFILIADO_ORG_PRECISION_VERIFICACION_OK",
    );
  }
  await runSqlFile(transaction, sequenceMigration);
  const sequenceRows = await runSqlFile(transaction, sequenceVerifier);
  if (
    !sequenceRows.some(
      (row) =>
        String(row.Resultado ?? "") === "AFILIADO_SEQUENCES_VERIFICACION_OK",
    )
  ) {
    throw new Error(
      "VERIFICADOR_20261025_37_SIN_MARCADOR:AFILIADO_SEQUENCES_VERIFICACION_OK",
    );
  }

  const catalog = await resolveActiveCatalog(transaction);
  const categoryMap = await resolveCategoryMap(
    transaction,
    catalog.id,
    parsed.tabulador,
  );
  const resolutions = await resolvePeople(
    transaction,
    parsed.personas,
    categoryMap,
  );
  const classifications = countClassifications(resolutions);
  const allExecutable = resolutions.every(
    (item) =>
      item.classification === "ALTA_COMPLETA" ||
      item.classification === "ORG_COMPLEMENTARIA" ||
      item.classification === "YA_EXISTE_SIN_CAMBIOS",
  );

  let afiliadosInserted = 0;
  let orgsInserted = 0;
  if (allExecutable && execute) {
    const folioBase = await new sql.Request(transaction).query(
      "SELECT ISNULL(MAX(folio),0) Base FROM afi.Afiliado;",
    );
    let folio = Number(folioBase.recordset[0].Base);
    await setAuditContext(transaction);
    for (const item of resolutions) {
      if (item.classification === "YA_EXISTE_SIN_CAMBIOS") continue;
      const persona = item.persona;
      let afiliadoId = item.afiliadoId;
      if (item.classification === "ALTA_COMPLETA") {
        folio += 1;
        const inserted = await insertAfiliado(transaction, persona, folio);
        afiliadoId = Number(inserted);
        afiliadosInserted += 1;
      }
      const category = categoryMap.get(persona.categoria)!;
      if (item.afiliadoOrgId !== undefined) {
        await new sql.Request(transaction)
          .input("AfiliadoOrgId", sql.BigInt, item.afiliadoOrgId)
          .input(
            "CategoriaPuestoOrgId",
            sql.BigInt,
            category.categoriaPuestoOrgId,
          ).query(`
            UPDATE afi.AfiliadoOrg SET CategoriaPuestoOrgId=@CategoriaPuestoOrgId
            WHERE id=@AfiliadoOrgId AND (CategoriaPuestoOrgId IS NULL OR CategoriaPuestoOrgId<>@CategoriaPuestoOrgId);
          `);
      } else {
        await insertAfiliadoOrg(transaction, afiliadoId!, persona, category);
      }
      orgsInserted += 1;
    }
  }

  const persisted = await verifyPersisted(transaction, catalog.id);
  const summary = {
    environment: "CALIDAD",
    sqlDatabase: QUALITY.sqlDatabase,
    firebirdDatabase: QUALITY.firebirdDatabase,
    firebirdModified: false,
    mode: execute ? "EXECUTE" : "PREVIEW_ROLLBACK",
    inputFile: basename(inputPath),
    counts: {
      personas: parsed.personas.length,
      tabulador: parsed.tabulador.length,
    },
    hashes: { fileSha256: parsed.fileHash },
    catalogo: {
      id: catalog.id,
      vigencia: VERSION.vigencia,
      vigenciaVisible: parsed.sourceVigencia,
    },
    classifications,
    allExecutable,
    wouldWrite: {
      afiliados: countClassifications(resolutions).ALTA_COMPLETA ?? 0,
      afiliadoOrgs:
        (countClassifications(resolutions).ALTA_COMPLETA ?? 0) +
        (countClassifications(resolutions).ORG_COMPLEMENTARIA ?? 0),
    },
    written: execute
      ? { afiliados: afiliadosInserted, afiliadoOrgs: orgsInserted }
      : null,
    persisted,
    backupReference: execute ? backupReference : null,
  };

  if (execute) await transaction.commit();
  else await transaction.rollback();
  transaction = undefined;
  console.log(JSON.stringify(summary, null, 2));
  console.log(
    allExecutable
      ? "UNITI_AFILIADOS_CALIDAD_OK"
      : "UNITI_AFILIADOS_CALIDAD_PENDIENTES",
  );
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

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex").toUpperCase();
}

function cachedValue(value: ExcelJS.CellValue): {
  cached: boolean;
  result: ExcelJS.CellValue;
} {
  if (
    value &&
    typeof value === "object" &&
    !(value instanceof Date) &&
    "result" in value
  ) {
    return {
      cached: true,
      result: (value as FormulaValue).result as ExcelJS.CellValue,
    };
  }
  return { cached: false, result: value };
}

function numberOrCached(value: ExcelJS.CellValue, location: string): number {
  const { result } = cachedValue(value);
  if (typeof result !== "number" || !Number.isFinite(result))
    throw new Error(`NUMERO_CACHEADO_REQUERIDO:${location}`);
  return result;
}

function moneyCell(value: ExcelJS.CellValue, location: string): number {
  const { result } = cachedValue(value);
  if (
    result === null ||
    result === undefined ||
    String(result).trim() === "" ||
    String(result).trim() === "-"
  )
    return 0;
  if (typeof result !== "number" || !Number.isFinite(result))
    throw new Error(`IMPORTE_INVALIDO:${location}`);
  return result;
}

async function parseWorkbook(path: string): Promise<{
  personas: PersonRow[];
  tabulador: TabuladorRow[];
  fileHash: string;
  sourceVigencia: string;
  cutoff: string;
}> {
  const bytes = await readFile(path);
  const fileHash = sha256(bytes);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  const tabulator = workbook.getWorksheet("TABULADOR");
  const base = workbook.getWorksheet("BASE INFORMACIÓN");
  if (!tabulator || !base)
    throw new Error("HOJAS_REQUERIDAS_FALTANTES:TABULADOR/BASE INFORMACIÓN");

  const sourceVigencia = dateCell(
    tabulator.getCell("B5").value,
    "TABULADOR!B5",
  );
  const cutoff = dateCell(base.getCell("B6").value, "BASE INFORMACIÓN!B6");
  if (sourceVigencia !== EXPECTED_SOURCE_VIGENCIA)
    throw new Error(`VIGENCIA_FUENTE_INVALIDA:${sourceVigencia}`);
  if (cutoff !== EXPECTED_CUTOFF)
    throw new Error(`CORTE_FUENTE_INVALIDO:${cutoff}`);

  const unique = new Map<string, TabuladorRow>();
  for (let row = 12; row <= tabulator.actualRowCount; row += 1) {
    const categoriaRaw = optionalText(tabulator.getCell(row, 1).value);
    if (!categoriaRaw) continue;
    const sueldoCell = moneyOrAbsent(tabulator.getCell(row, 3).value);
    if (sueldoCell === null) continue;
    const categoria = normalizeCategory(categoriaRaw);
    const relation = normalizeRelation(
      textCell(tabulator.getCell(row, 7).value, `TABULADOR!G${row}`),
    );
    const porcentaje = numericCell(
      tabulator.getCell(row, 8).value,
      `TABULADOR!H${row}`,
    );
    const candidate: TabuladorRow = {
      categoria,
      sueldo: sueldoCell,
      baseConfianza: relation,
      porcentaje,
    };
    const canonical = JSON.stringify(candidate);
    const existing = unique.get(categoria);
    if (existing && JSON.stringify(existing) !== canonical) {
      throw new Error(
        `CATEGORIA_DUPLICADA_CON_VALORES_DIFERENTES:${categoria}`,
      );
    }
    unique.set(categoria, candidate);
  }
  const tabulador = [...unique.values()];
  if (tabulador.length !== 4)
    throw new Error(`CATEGORIAS_TABULADOR_ESPERADAS:4:${tabulador.length}`);
  const categoryRelations = new Map(
    tabulador.map((item) => [item.categoria, item.baseConfianza]),
  );

  const personas: PersonRow[] = [];
  for (let row = 12; row <= base.actualRowCount; row += 1) {
    const curpRaw = optionalText(base.getCell(row, 6).value);
    const rfcRaw = optionalText(base.getCell(row, 7).value);
    const categoriaRaw = optionalText(base.getCell(row, 16).value);
    if (!curpRaw && !rfcRaw && !categoriaRaw) continue;
    const noEmpleadoRaw = optionalText(base.getCell(row, 1).value);
    const sexoRaw = normalizeSexo(
      textCell(base.getCell(row, 5).value, `BASE!E${row}`),
    );
    const curp = normalizeIdentifier(
      textCell(base.getCell(row, 6).value, `BASE!F${row}`),
    );
    const rfc = normalizeIdentifier(
      textCell(base.getCell(row, 7).value, `BASE!G${row}`),
    );
    const numeroSeguroSocial = normalizeIdentifier(
      optionalText(base.getCell(row, 8).value) ?? "",
    );
    const calle = textCell(base.getCell(row, 9).value, `BASE!I${row}`).trim();
    const numeroExterior = textCell(
      base.getCell(row, 10).value,
      `BASE!J${row}`,
    ).trim();
    const colonia = textCell(
      base.getCell(row, 11).value,
      `BASE!K${row}`,
    ).trim();
    const codigoPostal = integerCell(
      base.getCell(row, 12).value,
      `BASE!L${row}`,
    );
    const municipio = textCell(
      base.getCell(row, 13).value,
      `BASE!M${row}`,
    ).trim();
    const localidad = textCell(
      base.getCell(row, 14).value,
      `BASE!N${row}`,
    ).trim();
    const estado = textCell(base.getCell(row, 15).value, `BASE!O${row}`).trim();
    const categoria = normalizeCategory(
      textCell(base.getCell(row, 16).value, `BASE!P${row}`),
    );
    const quinquenioMensual = numericCell(
      base.getCell(row, 17).value,
      `BASE!Q${row}`,
    );
    if (curp.length !== 18)
      throw new Error(`CURP_LONGITUD_INVALIDA:FILA_${row}`);
    if (rfc.length < 10 || rfc.length > 13)
      throw new Error(`RFC_LONGITUD_INVALIDA:FILA_${row}`);
    if (!/^\d{5}$/.test(String(codigoPostal)))
      throw new Error(`CODIGO_POSTAL_INVALIDO:FILA_${row}`);
    if (quinquenioMensual < 0)
      throw new Error(`QUINQUENIO_NEGATIVO:FILA_${row}`);
    if (!categoryRelations.has(categoria))
      throw new Error(`CATEGORIA_BASE_NO_EXISTE_EN_TABULADOR:FILA_${row}`);
    personas.push({
      row,
      noEmpleado: noEmpleadoRaw ? noEmpleadoRaw.trim() : null,
      nombre: textCell(base.getCell(row, 2).value, `BASE!B${row}`).trim(),
      apellidoPaterno: textCell(
        base.getCell(row, 3).value,
        `BASE!C${row}`,
      ).trim(),
      apellidoMaterno: textCell(
        base.getCell(row, 4).value,
        `BASE!D${row}`,
      ).trim(),
      sexo: sexoRaw,
      curp,
      rfc,
      numeroSeguroSocial,
      calle,
      numeroExterior,
      colonia,
      codigoPostal,
      municipio,
      localidad,
      estado,
      categoria,
      quinquenioMensual,
    });
  }
  if (personas.length !== EXPECTED_ASSIGNMENTS)
    throw new Error(`ASIGNACIONES_ESPERADAS:${EXPECTED_ASSIGNMENTS}`);
  if (new Set(personas.map((item) => item.curp)).size !== EXPECTED_ASSIGNMENTS)
    throw new Error("CURP_DUPLICADAS_EN_FUENTE");
  return { personas, tabulador, fileHash, sourceVigencia, cutoff };
}

function textCell(value: ExcelJS.CellValue, location: string): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string" || !value.trim())
    throw new Error(`TEXTO_REQUERIDO:${location}`);
  return value;
}

function optionalText(value: ExcelJS.CellValue): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.trim() ? value : null;
  if (typeof value === "number") return String(value);
  return null;
}

function numericCell(value: ExcelJS.CellValue, location: string): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error(`NUMERO_REQUERIDO:${location}`);
  return value;
}

function integerCell(value: ExcelJS.CellValue, location: string): number {
  const number = numericCell(value, location);
  if (!Number.isInteger(number))
    throw new Error(`ENTERO_REQUERIDO:${location}`);
  return number;
}

function dateCell(value: ExcelJS.CellValue, location: string): string {
  if (!(value instanceof Date) || Number.isNaN(value.getTime()))
    throw new Error(`FECHA_REQUERIDA:${location}`);
  return value.toISOString().slice(0, 10);
}

function moneyOrAbsent(value: ExcelJS.CellValue): number | null {
  const { result } = cachedValue(value);
  if (
    result === null ||
    result === undefined ||
    String(result).trim() === "" ||
    String(result).trim() === "-"
  )
    return null;
  if (typeof result !== "number" || !Number.isFinite(result)) return null;
  return result;
}

function normalizeCategory(value: string): string {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}

function normalizeIdentifier(value: string): string {
  return value.trim().replace(/\s+/g, "").toUpperCase();
}

function normalizeRelation(value: string): "B" | "C" {
  const normalized = value.trim().replace(/\s+/g, " ").toUpperCase();
  if (normalized === "BASE" || normalized === "B") return "B";
  if (normalized === "CONFIANZA" || normalized === "C") return "C";
  throw new Error("TIPO_RELACION_LABORAL_INVALIDO");
}

function normalizeSexo(value: string): string {
  const normalized = value.trim().toUpperCase();
  if (normalized.startsWith("H")) return "H";
  if (normalized.startsWith("M") || normalized.startsWith("F")) return "M";
  throw new Error(`SEXO_INVALIDO:${value}`);
}

async function assertQualityDatabase(pool: sql.ConnectionPool): Promise<void> {
  const result = await pool.request().query("SELECT DB_NAME() AS BaseDatos;");
  const actual = String(result.recordset[0]?.BaseDatos ?? "");
  if (actual !== QUALITY.sqlDatabase)
    throw new Error(`DESTINO_SQL_NO_PERMITIDO:${actual}`);
}

async function acquireLock(transaction: sql.Transaction): Promise<void> {
  const result = await new sql.Request(transaction).input(
    "Resource",
    sql.NVarChar(255),
    APPLOCK,
  ).query(`
    DECLARE @Result INT;
    EXEC @Result=sys.sp_getapplock @Resource=@Resource,@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=0;
    SELECT @Result AS LockResult;
  `);
  if (Number(result.recordset[0]?.LockResult) < 0)
    throw new Error("UNITI_AFILIADOS_LOCK_UNAVAILABLE");
}

async function migrationByPrefix(prefix: string): Promise<string> {
  const directory = new URL("../database/migrations/", import.meta.url);
  const matches = (await readdir(directory)).filter(
    (name) => name.startsWith(`${prefix}_`) && name.endsWith(".sql"),
  );
  if (matches.length !== 1)
    throw new Error(
      `MIGRACION_${prefix}_ESPERADA_UNICA:ENCONTRADAS_${matches.length}`,
    );
  return matches[0];
}

async function runSqlFile(
  transaction: sql.Transaction,
  file: string,
): Promise<Record<string, unknown>[]> {
  const source = await readFile(
    new URL(`../database/migrations/${file}`, import.meta.url),
    "utf8",
  );
  const rows: Record<string, unknown>[] = [];
  const batches = source
    .split(/^\s*GO\s*$/gim)
    .map((batch) => batch.trim())
    .filter(Boolean);
  for (const [index, batch] of batches.entries()) {
    try {
      const result = await new sql.Request(transaction).batch(batch);
      rows.push(
        ...(
          (result.recordsets ?? []) as unknown as Array<
            Array<Record<string, unknown>>
          >
        ).flat(),
      );
    } catch (error) {
      const detail = error as { message?: string; lineNumber?: number };
      throw new Error(
        `${file}:BATCH_${index + 1}:LINE_${detail.lineNumber ?? "UNKNOWN"}:${detail.message ?? String(error)}`,
      );
    }
  }
  return rows;
}

async function resolveActiveCatalog(
  transaction: sql.Transaction,
): Promise<{ id: number }> {
  const result = await new sql.Request(transaction).query(`
    SELECT CategoriaPuestoCatalogoId, FuenteHash
    FROM afi.CategoriaPuestoCatalogo WITH (UPDLOCK, HOLDLOCK)
    WHERE Org0='04' AND Org1='B1' AND Org2='01' AND Org3='01'
      AND AnioVigencia=2026 AND NumeroVersion=1 AND Activo=1;
  `);
  if (result.recordset.length !== 1)
    throw new Error("CATALOGO_UNITI_2026_A_ACTIVO_ESPERADO_UNICO");
  if (String(result.recordset[0].FuenteHash).trim() !== parsed.fileHash) {
    throw new Error("ARCHIVO_FUENTE_NO_COINCIDE_CON_CATALOGO_APLICADO");
  }
  return { id: Number(result.recordset[0].CategoriaPuestoCatalogoId) };
}

async function resolveCategoryMap(
  transaction: sql.Transaction,
  catalogId: number,
  tabulador: TabuladorRow[],
): Promise<
  Map<
    string,
    {
      categoriaPuestoOrgId: number;
      sueldo: string;
      baseConfianza: string;
      porcentaje: string;
    }
  >
> {
  const result = await new sql.Request(transaction).input(
    "CatalogoId",
    sql.BigInt,
    catalogId,
  ).query(`
    SELECT Categoria, CategoriaPuestoOrgId FROM afi.CategoriaPuestoOrg
    WHERE CategoriaPuestoCatalogoId=@CatalogoId;
  `);
  const byName = new Map(
    result.recordset.map((row) => [
      String(row.Categoria).trim().toUpperCase(),
      Number(row.CategoriaPuestoOrgId),
    ]),
  );
  const map = new Map<
    string,
    {
      categoriaPuestoOrgId: number;
      sueldo: string;
      baseConfianza: string;
      porcentaje: string;
    }
  >();
  for (const item of tabulador) {
    const id = byName.get(item.categoria);
    if (!id)
      throw new Error(`CATEGORIA_TABULADOR_NO_PERSISTIDA:${item.categoria}`);
    map.set(item.categoria, {
      categoriaPuestoOrgId: id,
      sueldo: String(item.sueldo),
      baseConfianza: item.baseConfianza,
      porcentaje: String(item.porcentaje),
    });
  }
  return map;
}

async function resolvePeople(
  transaction: sql.Transaction,
  personas: PersonRow[],
  categoryMap: Map<string, unknown>,
): Promise<Resolution[]> {
  const resolutions: Resolution[] = [];
  for (const persona of personas) {
    if (!categoryMap.has(persona.categoria)) {
      resolutions.push({ classification: "CATEGORIA_NO_ENCONTRADA", persona });
      continue;
    }
    const matches = await new sql.Request(transaction)
      .input("CURP", sql.VarChar(18), persona.curp)
      .query(
        "SELECT id, rfc FROM afi.Afiliado WITH (UPDLOCK, HOLDLOCK) WHERE curp=@CURP;",
      );
    if (matches.recordset.length > 1)
      throw new Error(`CURP_AMBIGUA_EN_BD:FILA_${persona.row}`);
    if (matches.recordset.length === 1) {
      const existingRfc = normalizeIdentifier(
        String(matches.recordset[0].rfc ?? ""),
      );
      if (existingRfc !== persona.rfc) {
        resolutions.push({
          classification: "CURP_EXISTE_CON_OTRO_RFC",
          persona,
        });
        continue;
      }
      const afiliadoId = Number(matches.recordset[0].id);
      const org = await new sql.Request(transaction).input(
        "AfiliadoId",
        sql.Int,
        afiliadoId,
      ).query(`
        SELECT id, CategoriaPuestoOrgId FROM afi.AfiliadoOrg WITH (UPDLOCK, HOLDLOCK)
        WHERE afiliadoId=@AfiliadoId AND activo=1
          AND claveOrganica0='04' AND claveOrganica1='B1' AND claveOrganica2='01' AND claveOrganica3='01';
      `);
      if (org.recordset.length === 0) {
        resolutions.push({
          classification: "ORG_COMPLEMENTARIA",
          persona,
          afiliadoId,
        });
        continue;
      }
      const currentCategory =
        org.recordset[0].CategoriaPuestoOrgId == null
          ? null
          : Number(org.recordset[0].CategoriaPuestoOrgId);
      const wanted = (
        categoryMap.get(persona.categoria) as { categoriaPuestoOrgId: number }
      ).categoriaPuestoOrgId;
      resolutions.push({
        classification:
          currentCategory === wanted
            ? "YA_EXISTE_SIN_CAMBIOS"
            : "ORG_COMPLEMENTARIA",
        persona,
        afiliadoId,
        afiliadoOrgId: Number(org.recordset[0].id),
      });
      continue;
    }
    resolutions.push({ classification: "ALTA_COMPLETA", persona });
  }
  return resolutions;
}

function countClassifications(items: Resolution[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items)
    counts[item.classification] = (counts[item.classification] ?? 0) + 1;
  return counts;
}

async function setAuditContext(transaction: sql.Transaction): Promise<void> {
  const request = new sql.Request(transaction)
    .input("Actor", sql.NVarChar(100), ACTOR)
    .input("Motivo", sql.NVarChar(500), MOTIVE)
    .input("Vigencia", sql.Date, VERSION.vigencia);
  await request.query(`
    DECLARE @OperacionUuid UNIQUEIDENTIFIER = NEWID();
    EXEC sys.sp_set_session_context @key=N'userId',@value=@Actor;
    EXEC sys.sp_set_session_context @key=N'CategoriaPuestoOperacionUuid',@value=@OperacionUuid;
    EXEC sys.sp_set_session_context @key=N'CategoriaPuestoMotivo',@value=@Motivo;
    EXEC sys.sp_set_session_context @key=N'CategoriaPuestoActor',@value=@Actor;
    EXEC sys.sp_set_session_context @key=N'CategoriaPuestoFechaEfectiva',@value=@Vigencia;
  `);
}

async function insertAfiliado(
  transaction: sql.Transaction,
  persona: PersonRow,
  folio: number,
): Promise<number> {
  const result = await new sql.Request(transaction)
    .input("folio", sql.Int, folio)
    .input("apellidoPaterno", sql.NVarChar(255), persona.apellidoPaterno)
    .input("apellidoMaterno", sql.NVarChar(255), persona.apellidoMaterno)
    .input("nombre", sql.NVarChar(200), persona.nombre)
    .input("curp", sql.VarChar(18), persona.curp)
    .input("rfc", sql.VarChar(13), persona.rfc)
    .input(
      "numeroSeguroSocial",
      sql.VarChar(50),
      persona.numeroSeguroSocial || null,
    )
    .input("domicilioCalle", sql.NVarChar(255), persona.calle)
    .input("domicilioNumeroExterior", sql.VarChar(50), persona.numeroExterior)
    .input("domicilioColonia", sql.NVarChar(255), persona.colonia)
    .input("domicilioCodigoPostal", sql.Int, persona.codigoPostal)
    .input("codigoPostal", sql.Int, persona.codigoPostal)
    .input("sexo", sql.Char(1), persona.sexo)
    .input("noEmpleado", sql.VarChar(20), persona.noEmpleado)
    .input("localidad", sql.NVarChar(150), persona.localidad)
    .input("municipio", sql.NVarChar(150), persona.municipio)
    .input("estado", sql.NVarChar(150), persona.estado)
    .input("afiliadosComplete", sql.Int, 1).query(`
      INSERT INTO afi.Afiliado (
        folio, apellidoPaterno, apellidoMaterno, nombre, curp, rfc,
        numeroSeguroSocial, domicilioCalle, domicilioNumeroExterior,
        domicilioColonia, domicilioCodigoPostal, sexo, noEmpleado,
        localidad, municipio, estado, codigoPostal, afiliadosComplete
      )
      OUTPUT INSERTED.id
      VALUES (
        @folio, @apellidoPaterno, @apellidoMaterno, @nombre, @curp, @rfc,
        @numeroSeguroSocial, @domicilioCalle, @domicilioNumeroExterior,
        @domicilioColonia, @domicilioCodigoPostal, @sexo, @noEmpleado,
        @localidad, @municipio, @estado, @codigoPostal, @afiliadosComplete
      );
    `);
  return Number(result.recordset[0].id);
}

async function insertAfiliadoOrg(
  transaction: sql.Transaction,
  afiliadoId: number,
  persona: PersonRow,
  category: {
    categoriaPuestoOrgId: number;
    sueldo: string;
    baseConfianza: string;
    porcentaje: string;
  },
): Promise<void> {
  const orgs1 = `${ORG.org0}${ORG.org1}`;
  const orgs2 = `${ORG.org0}${ORG.org1}${ORG.org2}`;
  const orgs3 = `${orgs2}${ORG.org3}`;
  await new sql.Request(transaction)
    .input("afiliadoId", sql.Int, afiliadoId)
    .input("clave0", sql.VarChar(30), ORG.org0)
    .input("clave1", sql.VarChar(30), ORG.org1)
    .input("clave2", sql.VarChar(30), ORG.org2)
    .input("clave3", sql.VarChar(30), ORG.org3)
    .input("sueldo", sql.VarChar(80), category.sueldo)
    .input("quinquenios", sql.VarChar(80), String(persona.quinquenioMensual))
    .input("fechaMovAlt", sql.Date, VERSION.vigencia)
    .input("orgs1", sql.VarChar(200), orgs1)
    .input("orgs2", sql.VarChar(200), orgs2)
    .input("orgs3", sql.VarChar(200), orgs3)
    .input("orgs4", sql.VarChar(200), orgs3)
    .input("dSueldo", sql.VarChar(200), category.sueldo)
    .input("dQuinquenios", sql.VarChar(200), String(persona.quinquenioMensual))
    .input("aplicar", sql.Bit, true)
    .input("bc", sql.VarChar(30), category.baseConfianza)
    .input("porcentaje", sql.VarChar(80), category.porcentaje)
    .input("categoriaPuestoOrgId", sql.BigInt, category.categoriaPuestoOrgId)
    .query(`
      INSERT INTO afi.AfiliadoOrg (
        afiliadoId, claveOrganica0, claveOrganica1, claveOrganica2, claveOrganica3,
        sueldo, otrasPrestaciones, quinquenios, activo, fechaMovAlt,
        orgs1, orgs2, orgs3, orgs4, dSueldo, dOtrasPrestaciones, dQuinquenios,
        aplicar, bc, porcentaje, CategoriaPuestoOrgId
      )
      VALUES (
        @afiliadoId, @clave0, @clave1, @clave2, @clave3,
        CONVERT(DECIMAL(38,15),@sueldo), 0, CONVERT(DECIMAL(38,15),@quinquenios), 1, @fechaMovAlt,
        @orgs1, @orgs2, @orgs3, @orgs4, @dSueldo, '0', @dQuinquenios,
        @aplicar, @bc, CONVERT(DECIMAL(18,15),@porcentaje), @categoriaPuestoOrgId
      );
    `);
}

async function verifyPersisted(
  transaction: sql.Transaction,
  catalogId: number,
): Promise<Record<string, number>> {
  const result = await new sql.Request(transaction).input(
    "CatalogoId",
    sql.BigInt,
    catalogId,
  ).query(`
    SELECT
      (SELECT COUNT(*) FROM afi.AfiliadoOrg ao JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId=ao.CategoriaPuestoOrgId
        WHERE cp.CategoriaPuestoCatalogoId=@CatalogoId AND ao.activo=1
          AND ao.claveOrganica0='04' AND ao.claveOrganica1='B1' AND ao.claveOrganica2='01' AND ao.claveOrganica3='01') Relaciones,
      (SELECT COUNT(*) FROM afi.AfiliadoOrgCategoriaHistorico h WHERE h.CategoriaPuestoCatalogoIdNuevo=@CatalogoId) Historicos,
      (SELECT COUNT(*) FROM afi.AfiliadoOrg WHERE claveOrganica0='04' AND claveOrganica1='B1' AND activo=1) OrgsUniti;
  `);
  return Object.fromEntries(
    Object.entries(result.recordset[0]).map(([key, value]) => [
      key,
      Number(value),
    ]),
  );
}
