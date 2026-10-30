import {
  DATABASE_ENVIRONMENTS,
  assertDatabaseEnvironment,
} from '../src/config/databaseEnvironments.js';
import { connectDatabase, closeDatabaseConnection, sql } from '../src/db/mssql.js';
import { executeTechnicalQuery } from '../src/db/firebird.js';

/**
 * Backfill de `interno` de las afiliaciones IAPEMI (04/A2) desde Firebird.
 *
 *   npm run preview:backfill:iapemi-internos:calidad
 *   npm run apply:backfill:iapemi-internos:calidad -- --motivo="<motivo>"
 *
 * Nota: en PowerShell el forwarding de `npm run ... -- --motivo=` puede no llegar al
 * script; en ese caso usar la variable de entorno BACKFILL_MOTIVO o invocar el
 * script directo:
 *   $env:BACKFILL_MOTIVO='<motivo>'; npm run apply:backfill:iapemi-internos:calidad
 *   npx tsx scripts/backfill-iapemi-internos-calidad.ts --execute --confirm-quality=SII-ISSSSPEA --motivo="<motivo>"
 *
 * Spec: docs/afiliado/ESPECIFICACION_BACKFILL_INTERNOS_IAPEMI.md
 */

const QUALITY = DATABASE_ENVIRONMENTS.CALIDAD;
const ORG0 = '04';
const ORG1 = 'A2';
const MOTIVO_DEFAULT = 'BACKFILL_INTERNOS_IAPEMI_2026';

const args = process.argv.slice(2);
const execute = args.includes('--execute');
const confirmQuality = args.find((a) => a.startsWith('--confirm-quality='))?.split('=')[1];
const motivo =
  args.find((a) => a.startsWith('--motivo='))?.split('=')[1]
  ?? process.env.BACKFILL_MOTIVO
  ?? MOTIVO_DEFAULT;

if (execute && confirmQuality !== QUALITY.sqlDatabase) {
  console.error(`CONFIRMACION_REQUERIDA: --confirm-quality=${QUALITY.sqlDatabase}`);
  process.exit(1);
}

process.env.SQLSERVER_DB = QUALITY.sqlDatabase;
process.env.FIREBIRD_DATABASE = QUALITY.firebirdDatabase;
assertDatabaseEnvironment('CALIDAD', QUALITY.sqlDatabase, QUALITY.firebirdDatabase);

interface Candidato {
  afiliadoOrgId: number;
  afiliadoId: number;
  curp: string;
  rfc: string | null;
  internoSqlOrg: number | null;
  internoSqlAfiliado: number | null;
  internoFirebird: number | null;
  activoEnFirebird: boolean | null;
  categoriaPuestoOrgId: number | null;
  categoria: string | null;
  nombreCategoria: string | null;
}

function normalizar(valor: unknown): string {
  return String(valor ?? '').trim().toUpperCase();
}

async function obtenerCandidatos(): Promise<Candidato[]> {
  const pool = await connectDatabase();
  try {
    const result = await pool.request()
      .input('org0', sql.VarChar(30), ORG0)
      .input('org1', sql.VarChar(30), ORG1)
      .query(`
        SELECT
          ao.id AS AfiliadoOrgId,
          ao.afiliadoId,
          TRIM(a.curp) AS curp,
          TRIM(a.rfc) AS rfc,
          ao.interno AS internoOrg,
          a.interno AS internoAfiliado,
          ao.CategoriaPuestoOrgId,
          cp.Categoria,
          cp.NombreCategoria
        FROM afi.AfiliadoOrg ao
        INNER JOIN afi.Afiliado a ON a.id = ao.afiliadoId
        LEFT JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId = ao.CategoriaPuestoOrgId
        WHERE ao.claveOrganica0 = @org0
          AND ao.claveOrganica1 = @org1
          AND ao.interno IS NULL
        ORDER BY ao.id
      `);

    const filas = result.recordset as any[];
    if (filas.length === 0) return [];

    const curps = filas.map((f) => normalizar(f.curp)).filter(Boolean);
    const placeholders = curps.map(() => '?').join(',');

    const personal = await executeTechnicalQuery(
      `SELECT INTERNO, TRIM(UPPER(CURP)) AS CURP FROM PERSONAL WHERE TRIM(UPPER(CURP)) IN (${placeholders})`,
      curps,
    );
    const porCurp = new Map<string, number>();
    for (const p of personal as any[]) {
      porCurp.set(normalizar(p.CURP), Number(p.INTERNO));
    }

    const orgPersonal = await executeTechnicalQuery(
      `SELECT INTERNO, SUELDO, PORCENTAJE, BC FROM ORG_PERSONAL
       WHERE CLAVE_ORGANICA_0 = ? AND CLAVE_ORGANICA_1 = ? AND ACTIVO IN ('A','L')`,
      [ORG0, ORG1],
    );
    const orgsActivos = new Set<number>((orgPersonal as any[]).map((o) => Number(o.INTERNO)));

    return filas.map((f) => {
      const internoFirebird = porCurp.get(normalizar(f.curp)) ?? null;
      return {
        afiliadoOrgId: Number(f.AfiliadoOrgId),
        afiliadoId: Number(f.afiliadoId),
        curp: normalizar(f.curp),
        rfc: f.rfc ? normalizar(f.rfc) : null,
        internoSqlOrg: f.internoOrg ?? null,
        internoSqlAfiliado: f.internoAfiliado ?? null,
        internoFirebird,
        activoEnFirebird: internoFirebird !== null ? orgsActivos.has(internoFirebird) : null,
        categoriaPuestoOrgId: f.CategoriaPuestoOrgId ?? null,
        categoria: f.Categoria ?? null,
        nombreCategoria: f.NombreCategoria ?? null,
      };
    });
  } finally {
    await closeDatabaseConnection();
  }
}

function validarCandidatos(candidatos: Candidato[]): { problemas: string[]; advertencias: string[] } {
  const problemas: string[] = [];
  const advertencias: string[] = [];
  const conInterno = candidatos.filter((c) => c.internoFirebird !== null);

  const porInterno = new Map<number, Candidato[]>();
  for (const c of conInterno) {
    const lista = porInterno.get(c.internoFirebird!) ?? [];
    lista.push(c);
    porInterno.set(c.internoFirebird!, lista);
  }
  for (const [interno, lista] of porInterno) {
    if (lista.length > 1) {
      problemas.push(
        `Interno ${interno} asignado a ${lista.length} filas (${lista.map((c) => c.afiliadoOrgId).join(', ')})`,
      );
    }
  }

  for (const c of candidatos) {
    if (c.internoFirebird === null) {
      problemas.push(`Sin coincidencia en Firebird: fila ${c.afiliadoOrgId} (CURP ${c.curp})`);
    } else if (c.activoEnFirebird === false) {
      // La persona existe en Firebird PERSONAL pero no tiene ORG_PERSONAL activo en
      // la orgánica: se registra como advertencia, no bloquea el backfill.
      advertencias.push(
        `Sin ORG_PERSONAL activo en ${ORG0}/${ORG1}: fila ${c.afiliadoOrgId} (interno ${c.internoFirebird})`,
      );
    }
    if (c.internoSqlOrg !== null || c.internoSqlAfiliado !== null) {
      problemas.push(`Fila ${c.afiliadoOrgId} ya tiene interno: no debe modificarse`);
    }
  }

  return { problemas, advertencias };
}

const candidatos = await obtenerCandidatos();
const aplicables = candidatos.filter((c) => c.internoFirebird !== null);
const sinCoincidencia = candidatos.filter((c) => c.internoFirebird === null);
const validacion = validarCandidatos(aplicables);
const problemas = validacion.problemas;
const advertencias = validacion.advertencias;

console.log(
  JSON.stringify(
    {
      ambiente: 'CALIDAD',
      modo: execute ? 'APPLY' : 'PREVIEW',
      base: QUALITY.sqlDatabase,
      organica: `${ORG0}/${ORG1}`,
      motivo,
      totalSinInterno: candidatos.length,
      aplicables: aplicables.length,
      sinCoincidencia: sinCoincidencia.map((c) => ({
        afiliadoOrgId: c.afiliadoOrgId,
        curp: c.curp,
      })),
      problemas,
      advertencias,
      detalle: aplicables.map((c) => ({
        afiliadoOrgId: c.afiliadoOrgId,
        curp: c.curp,
        internoFirebird: c.internoFirebird,
        categoria: c.categoria,
        nombreCategoria: c.nombreCategoria,
      })),
    },
    null,
    2,
  ),
);

if (!execute) {
  console.log('BACKFILL_IAPEMI_INTERNOS_PREVIEW_OK');
  process.exit(0);
}

if (problemas.length > 0) {
  console.error('VALIDACION_FALLIDA: se aborta sin escribir');
  process.exit(1);
}

const pool = await connectDatabase();
const transaction = pool.transaction();
await transaction.begin();
try {
  // 1. Respaldo
  await transaction.request().query(`
    IF OBJECT_ID('dbo.BackupAfiliadoOrgInterno', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.BackupAfiliadoOrgInterno (
        BackupId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_BackupAfiliadoOrgInterno PRIMARY KEY,
        CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_BackupAfiliadoOrgInterno_CreatedAt DEFAULT (SYSUTCDATETIME()),
        Motivo NVARCHAR(300) NOT NULL,
        Usuario NVARCHAR(100) NOT NULL,
        Entorno NVARCHAR(20) NOT NULL,
        AfiliadoOrgId INT NOT NULL,
        AfiliadoId INT NOT NULL,
        ClaveOrganica0 NVARCHAR(10) NULL,
        ClaveOrganica1 NVARCHAR(10) NULL,
        InternoPrevioOrg INT NULL,
        InternoPrevioAfil INT NULL,
        InternoAsignado INT NOT NULL,
        Curp NVARCHAR(20) NULL,
        Rfc NVARCHAR(20) NULL
      );
    END;
  `);

  for (const c of aplicables) {
    await transaction.request()
      .input('motivo', sql.NVarChar(300), motivo)
      .input('usuario', sql.NVarChar(100), 'BACKFILL_SCRIPT')
      .input('entorno', sql.NVarChar(20), 'CALIDAD')
      .input('afiliadoOrgId', sql.Int, c.afiliadoOrgId)
      .input('afiliadoId', sql.Int, c.afiliadoId)
      .input('org0', sql.VarChar(30), ORG0)
      .input('org1', sql.VarChar(30), ORG1)
      .input('internoPrevioOrg', sql.Int, c.internoSqlOrg)
      .input('internoPrevioAfil', sql.Int, c.internoSqlAfiliado)
      .input('internoAsignado', sql.Int, c.internoFirebird)
      .input('curp', sql.NVarChar(20), c.curp)
      .input('rfc', sql.NVarChar(20), c.rfc)
      .query(`
        INSERT INTO dbo.BackupAfiliadoOrgInterno (
          Motivo, Usuario, Entorno, AfiliadoOrgId, AfiliadoId, ClaveOrganica0, ClaveOrganica1,
          InternoPrevioOrg, InternoPrevioAfil, InternoAsignado, Curp, Rfc
        )
        VALUES (
          @motivo, @usuario, @entorno, @afiliadoOrgId, @afiliadoId, @org0, @org1,
          @internoPrevioOrg, @internoPrevioAfil, @internoAsignado, @curp, @rfc
        );
      `);
  }
  console.log(`[1] respaldo: ${aplicables.length} filas en dbo.BackupAfiliadoOrgInterno`);

  // 2. Actualizaciones
  let actualizadosOrg = 0;
  let actualizadosAfil = 0;
  for (const c of aplicables) {
    const r1 = await transaction.request()
      .input('id', sql.Int, c.afiliadoOrgId)
      .input('interno', sql.Int, c.internoFirebird)
      .query(`
        UPDATE afi.AfiliadoOrg
        SET interno = @interno
        WHERE id = @id AND interno IS NULL;
        SELECT @@ROWCOUNT AS actualizadas;
      `);
    actualizadosOrg += Number(r1.recordset[0]?.actualizadas ?? 0);

    const r2 = await transaction.request()
      .input('id', sql.Int, c.afiliadoId)
      .input('interno', sql.Int, c.internoFirebird)
      .query(`
        UPDATE afi.Afiliado
        SET interno = @interno
        WHERE id = @id AND interno IS NULL;
        SELECT @@ROWCOUNT AS actualizadas;
      `);
    actualizadosAfil += Number(r2.recordset[0]?.actualizadas ?? 0);
  }
  console.log(`[2] afi.AfiliadoOrg: ${actualizadosOrg} filas | afi.Afiliado: ${actualizadosAfil} filas`);

  if (actualizadosOrg !== aplicables.length) {
    throw new Error(`ACTUALIZACION_INCOMPLETA: ${actualizadosOrg}/${aplicables.length}`);
  }

  await transaction.commit();
  console.log('BACKFILL_IAPEMI_INTERNOS_APPLIED_OK');
} catch (error: any) {
  await transaction.rollback();
  console.error('BACKFILL_FALLIDO', error.message);
  process.exitCode = 1;
} finally {
  await closeDatabaseConnection();
}

// 3. VerificaciÃƒÂ³n post-ejecuciÃƒÂ³n
const pool2 = await connectDatabase();
try {
  const pendientes = await pool2.request()
    .input('org0', sql.VarChar(30), ORG0)
    .input('org1', sql.VarChar(30), ORG1)
    .query(`
      SELECT COUNT(*) AS pendientes
      FROM afi.AfiliadoOrg ao
      WHERE ao.claveOrganica0 = @org0 AND ao.claveOrganica1 = @org1 AND ao.interno IS NULL
    `);
  const conInterno = await pool2.request()
    .input('org0', sql.VarChar(30), ORG0)
    .input('org1', sql.VarChar(30), ORG1)
    .query(`
      SELECT COUNT(*) AS con_interno
      FROM afi.AfiliadoOrg ao
      WHERE ao.claveOrganica0 = @org0 AND ao.claveOrganica1 = @org1 AND ao.interno IS NOT NULL
    `);
  const duplicados = await pool2.request()
    .input('org0', sql.VarChar(30), ORG0)
    .input('org1', sql.VarChar(30), ORG1)
    .query(`
      SELECT ao.interno, COUNT(*) AS filas, STRING_AGG(CONVERT(VARCHAR(10), ao.id), ',') AS ids
      FROM afi.AfiliadoOrg ao
      WHERE ao.claveOrganica0 = @org0 AND ao.claveOrganica1 = @org1 AND ao.interno IS NOT NULL
      GROUP BY ao.interno
      HAVING COUNT(*) > 1
    `);
  const respaldo = await pool2.request()
    .input('motivo', sql.NVarChar(300), motivo)
    .query(`
      SELECT CASE
        WHEN OBJECT_ID('dbo.BackupAfiliadoOrgInterno', 'U') IS NULL THEN 0
        ELSE (SELECT COUNT(*) FROM dbo.BackupAfiliadoOrgInterno WHERE Motivo = @motivo)
      END AS filas
    `);

  console.log(
    JSON.stringify(
      {
        pendientes: Number(pendientes.recordset[0].pendientes),
        conInterno: Number(conInterno.recordset[0].con_interno),
        backupFilas: Number(respaldo.recordset[0].filas),
        internosRepetidos: duplicados.recordset,
      },
      null,
      2,
    ),
  );
} finally {
  await closeDatabaseConnection();
}
