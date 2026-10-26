import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import sql from "mssql";
import {
  DATABASE_ENVIRONMENTS,
  assertDatabaseEnvironment,
} from "../src/config/databaseEnvironments.js";

const QUALITY = DATABASE_ENVIRONMENTS.CALIDAD;
const inputArgument =
  argumentValue("--input") ??
  process.argv.find((value) => /\.xlsx$/i.test(value));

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
  const database = await pool.request().query("SELECT DB_NAME() BaseDatos;");
  const actual = String(database.recordset[0]?.BaseDatos ?? "");
  if (actual !== QUALITY.sqlDatabase)
    throw new Error(`DESTINO_SQL_NO_PERMITIDO:${actual}`);

  transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  await new sql.Request(transaction).batch(
    "SET XACT_ABORT ON; SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;",
  );
  const verifier = await migrationByPrefix("20261025_33");
  const verifierRows = await runSqlFile(transaction, verifier);
  if (
    !verifierRows.some(
      (row) =>
        String(row.Resultado ?? "") ===
        "CATEGORIA_PUESTO_VERSIONADO_VERIFICACION_OK",
    )
  ) {
    throw new Error(
      "VERIFICADOR_20261025_33_SIN_MARCADOR:CATEGORIA_PUESTO_VERSIONADO_VERIFICACION_OK",
    );
  }

  const hashColumns = await resolveHashColumns(transaction);
  const hashes = `${identifier(hashColumns.file)} ArchivoHash,${identifier(hashColumns.categories)} CategoriasHash,${identifier(hashColumns.assignments)} AsignacionesHash`;
  const catalogResult = await new sql.Request(transaction).query(`
    SELECT CategoriaPuestoCatalogoId,${hashes}
    FROM afi.CategoriaPuestoCatalogo
    WHERE Org0='04' AND Org1='B1' AND Org2='01' AND Org3='01'
      AND AnioVigencia=2026 AND NumeroVersion=1 AND Activo=1
      AND LetraVersion='A' AND VigenciaInicio='20260101' AND VigenciaFin IS NULL
      AND FuenteVigenciaVisible='20260630' AND FuenteFechaCorte='20261012';
  `);
  if (catalogResult.recordset.length !== 1)
    throw new Error(
      `CATALOGO_UNITI_2026_A_ACTIVO_ESPERADO_UNICO:${catalogResult.recordset.length}`,
    );
  const catalog = catalogResult.recordset[0];
  for (const name of ["ArchivoHash", "CategoriasHash", "AsignacionesHash"]) {
    if (!/^[0-9A-F]{64}$/.test(String(catalog[name]).trim()))
      throw new Error(`HASH_CATALOGO_INVALIDO:${name}`);
  }

  const catalogId = Number(catalog.CategoriaPuestoCatalogoId);
  const aggregate = await new sql.Request(transaction).input(
    "CatalogoId",
    sql.BigInt,
    catalogId,
  ).query(`
    SELECT
      (SELECT COUNT(*) FROM afi.CategoriaPuestoCatalogo WHERE CategoriaPuestoCatalogoId=@CatalogoId) Catalogos,
      (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE CategoriaPuestoCatalogoId=@CatalogoId) Categorias,
      (SELECT COUNT(DISTINCT Categoria) FROM afi.CategoriaPuestoOrg WHERE CategoriaPuestoCatalogoId=@CatalogoId) CategoriasUnicas,
      (SELECT COUNT(*) FROM afi.AfiliadoOrgCategoriaHistorico WHERE CategoriaPuestoCatalogoIdNuevo=@CatalogoId) Historicos,
      (SELECT COUNT(*) FROM afi.AfiliadoOrg ao JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId=ao.CategoriaPuestoOrgId
        WHERE cp.CategoriaPuestoCatalogoId=@CatalogoId AND ao.activo=1
          AND ao.claveOrganica0='04' AND ao.claveOrganica1='B1' AND ao.claveOrganica2='01' AND ao.claveOrganica3='01') Relaciones,
      (SELECT COUNT(*) FROM afi.AfiliadoOrg ao JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId=ao.CategoriaPuestoOrgId
        WHERE cp.CategoriaPuestoCatalogoId=@CatalogoId AND
          (ao.claveOrganica0<>'04' OR ao.claveOrganica1<>'B1' OR ao.claveOrganica2<>'01' OR ao.claveOrganica3<>'01')) RelacionesFueraOrganica,
      (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE CategoriaPuestoCatalogoId=@CatalogoId AND
        (Nivel<>3 OR Org0<>'04' OR Org1<>'B1' OR Org2<>'01' OR Org3<>'01' OR VigenciaInicio<>'20260101'
         OR VigenciaFin IS NOT NULL OR BaseConfianza NOT IN ('B','C') OR Porcentaje<0 OR Porcentaje>100
         OR Sindicalizado IS NOT NULL OR DiasAguinaldo<>40 OR (BaseConfianza='B' AND DiasAguinaldoSindicalizado<>40)
         OR (BaseConfianza='C' AND DiasAguinaldoSindicalizado IS NOT NULL))) CategoriasInvalidas;
  `);
  const counts = Object.fromEntries(
    Object.entries(aggregate.recordset[0]).map(([key, value]) => [
      key,
      Number(value),
    ]),
  );
  if (
    counts.Catalogos !== 1 ||
    counts.Categorias !== 4 ||
    counts.CategoriasUnicas !== 4 ||
    counts.RelacionesFueraOrganica !== 0 ||
    counts.CategoriasInvalidas !== 0
  ) {
    throw new Error(
      `UNITI_CALIDAD_VERIFICACION_INCONSISTENTE:${JSON.stringify(counts)}`,
    );
  }
  if (counts.Relaciones === 10 && counts.Historicos !== 10) {
    throw new Error(
      `UNITI_CALIDAD_IDEMPOTENCIA_HISTORICO_INVALIDA:${counts.Historicos}`,
    );
  }

  let sourceHashComparison: { provided: boolean; matches: boolean } = {
    provided: false,
    matches: false,
  };
  if (inputArgument) {
    const sourceHash = createHash("sha256")
      .update(await readFile(resolve(inputArgument)))
      .digest("hex")
      .toUpperCase();
    sourceHashComparison = {
      provided: true,
      matches: sourceHash === String(catalog.ArchivoHash).trim(),
    };
    if (!sourceHashComparison.matches)
      throw new Error("ARCHIVO_FUENTE_NO_COINCIDE_CON_CATALOGO");
  }

  await transaction.rollback();
  transaction = undefined;
  console.log(
    JSON.stringify(
      {
        environment: "CALIDAD",
        sqlDatabase: QUALITY.sqlDatabase,
        firebirdDatabase: QUALITY.firebirdDatabase,
        readOnly: true,
        schemaMarker: "CATEGORIA_PUESTO_VERSIONADO_VERIFICACION_OK",
        counts,
        catalogHashesPresent: true,
        sourceHashComparison,
      },
      null,
      2,
    ),
  );
  console.log(
    counts.Relaciones === 10 && counts.Historicos === 10
      ? "UNITI_CALIDAD_VERIFICACION_OK"
      : "UNITI_CALIDAD_VERIFICACION_OK_RELACIONES_PENDIENTES",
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

async function migrationByPrefix(prefix: string): Promise<string> {
  const matches = (
    await readdir(new URL("../database/migrations/", import.meta.url))
  ).filter((name) => name.startsWith(`${prefix}_`) && name.endsWith(".sql"));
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
      const recordsets = result.recordsets as unknown as Array<
        Array<Record<string, unknown>>
      >;
      rows.push(...recordsets.flat());
    } catch (error) {
      const detail = error as {
        message?: string;
        lineNumber?: number;
        procName?: string;
      };
      throw new Error(
        `${file}:BATCH_${index + 1}:LINE_${detail.lineNumber ?? "UNKNOWN"}:PROC_${detail.procName ?? "ADHOC"}:${detail.message ?? String(error)}`,
      );
    }
  }
  return rows;
}

async function resolveHashColumns(
  transaction: sql.Transaction,
): Promise<{ file: string; categories: string; assignments: string }> {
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
    file: choose("ARCHIVO", [
      "FuenteHash",
      "ArchivoHash",
      "HashArchivo",
      "FuenteArchivoHash",
    ]),
    categories: choose("CATEGORIAS", [
      "TabuladorHash",
      "CategoriasHash",
      "HashCategorias",
      "CategoriasLogicasHash",
    ]),
    assignments: choose("ASIGNACIONES", [
      "AsignacionesHash",
      "HashAsignaciones",
      "AsignacionesLogicasHash",
    ]),
  };
}

function identifier(name: string): string {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name))
    throw new Error("IDENTIFICADOR_SQL_INVALIDO");
  return `[${name}]`;
}
