import 'dotenv/config';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sql from 'mssql';
import { randomUUID } from 'node:crypto';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

/**
 * Carga la relacion vigente (asignacion de categoria) de los afiliados de AMOVEA
 * (04/B2) que aun no la tienen, SOLO si el monto de Firebird coincide exacto al
 * centavo con el sueldo de la categoria (bruto x porcentaje).
 *
 * El JSON de Firebird se genera con la consulta a PERSONAL/ORG_PERSONAL:
 *   [{ curp, interno, org1, sueldo, porcentaje, bc, activo }, ...]
 *
 *   tsx scripts/cargar-relaciones-amovea-calidad.ts --fb-json=<ruta>
 *   tsx scripts/cargar-relaciones-amovea-calidad.ts --fb-json=<ruta> --execute --confirm-quality=SII-ISSSSPEA
 */
const arg = (name: string): string | undefined =>
  process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const FB_JSON = arg('fb-json');
const EXECUTE = process.argv.includes('--execute');
if (!FB_JSON) throw new Error('ARGUMENTO_REQUERIDO:--fb-json=<ruta>');
if (EXECUTE && !process.argv.includes('--confirm-quality=SII-ISSSSPEA')) {
  throw new Error('CONFIRMACION_REQUERIDA:--confirm-quality=SII-ISSSSPEA');
}

const TARGET = DATABASE_ENVIRONMENTS.CALIDAD;
process.env.SQLSERVER_DB = TARGET.sqlDatabase;
process.env.FIREBIRD_DATABASE = TARGET.firebirdDatabase;
assertDatabaseEnvironment('CALIDAD', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const ORG = { org0: '04', org1: 'B2', org2: '01', org3: '01' } as const;
const FECHA_INICIO = '2026-01-01';
const MOTIVO = 'BOOTSTRAP AMOVEA 2026-A AFILIADOS';
const ACTOR = 'BOOTSTRAP_AMOVEA_20261111';
const BACKUP_VIGENTE = 'dbo.BAK_AfiliadoOrgVigente_20261111';
const BACKUP_AFILIADO_ORG = 'dbo.BAK_AfiliadoOrg_20261111';

interface FbRow {
  curp: string;
  interno: number;
  org1: string;
  sueldo: number | null;
  porcentaje: number | null;
  bc: string | null;
  activo: string | null;
}

interface SqlRow {
  afiliadoOrgId: number;
  afiliadoId: number;
  curp: string;
  internoSql: number | null;
  claveOrganica2: string | null;
  claveOrganica3: string | null;
  categoriaPuestoOrgId: number;
  categoria: string;
  ingresoBrutoMensual: number;
  porcentaje: number;
  baseConfianza: string | null;
  categoriaPuestoCatalogoId: number | null;
}

interface VigenteRow {
  AfiliadoOrgVigenteId: number;
  AfiliadoId: number;
  Interno: number;
  ClaveOrganica1: string | null;
  CategoriaPuestoOrgId: number | null;
  SueldoBrutoMensual: number | null;
}

const centavos = (valor: number) => Math.round((valor + Number.EPSILON) * 100);
const fbRows = JSON.parse((await readFile(FB_JSON, 'utf8')).replace(/^\uFEFF/, '')) as FbRow[];
const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const pool = await connectDatabase();

type Clasificacion = 'ELEGIBLE' | 'YA_VIGENTE' | 'SIN_PERSONAL' | 'OTRA_ORGANICA' | 'MONTO_DISTINTO' | 'INTERNO_CONFLICTO' | 'SIN_BC';

interface Evaluacion {
  fila: SqlRow;
  clasificacion: Clasificacion;
  interno: number | null;
  fbSueldo: number | null;
  sueldoCategoria: number;
  detalle?: string;
}

try {
  const database = String((await pool.request().query('SELECT DB_NAME() AS Nombre')).recordset[0]?.Nombre ?? '');
  assert.equal(database, TARGET.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  const filas = (await pool.request()
    .input('org0', sql.Char(2), ORG.org0)
    .input('org1', sql.Char(2), ORG.org1)
    .query(`
      SELECT ao.id AS afiliadoOrgId, ao.afiliadoId, UPPER(LTRIM(RTRIM(a.curp))) AS curp,
             a.interno AS internoSql, ao.claveOrganica2 AS claveOrganica2, ao.claveOrganica3 AS claveOrganica3,
             cp.CategoriaPuestoOrgId AS categoriaPuestoOrgId, cp.Categoria AS categoria,
             cp.IngresoBrutoMensual AS ingresoBrutoMensual, cp.Porcentaje AS porcentaje,
             cp.BaseConfianza AS baseConfianza, cp.CategoriaPuestoCatalogoId AS categoriaPuestoCatalogoId
      FROM afi.AfiliadoOrg ao
      JOIN afi.Afiliado a ON a.id = ao.afiliadoId
      JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId = ao.CategoriaPuestoOrgId
      WHERE ao.claveOrganica0 = @org0 AND ao.claveOrganica1 = @org1 AND ao.activo = 1
      ORDER BY a.curp;`)).recordset as SqlRow[];
  if (filas.length === 0) throw new Error('SIN_AFILIADOS_AMOVEA');

  const vigentes = (await pool.request().query(`
    SELECT AfiliadoOrgVigenteId, AfiliadoId, Interno, ClaveOrganica1, CategoriaPuestoOrgId, SueldoBrutoMensual
    FROM afi.AfiliadoOrgVigente WHERE Estado = 'ACTIVA';`)).recordset as VigenteRow[];
  const vigentesPorInterno = new Map(vigentes.map((fila) => [Number(fila.Interno), fila]));
  const vigentesPorAfiliado = new Map(vigentes.map((fila) => [Number(fila.AfiliadoId), fila]));

  const fbPorCurp = new Map<string, FbRow[]>();
  for (const fila of fbRows) {
    const clave = String(fila.curp ?? '').trim().toUpperCase();
    if (!clave) continue;
    fbPorCurp.set(clave, [...(fbPorCurp.get(clave) ?? []), fila]);
  }

  const evaluaciones: Evaluacion[] = filas.map((fila) => {
    const sueldoCategoria = centavos(Number(fila.ingresoBrutoMensual) * Number(fila.porcentaje) / 100) / 100;
    const candidatos = fbPorCurp.get(fila.curp) ?? [];
    if (candidatos.length === 0) {
      return { fila, clasificacion: 'SIN_PERSONAL', interno: null, fbSueldo: null, sueldoCategoria };
    }
    const propias = candidatos.filter((filaFb) => {
      const org1 = String(filaFb.org1 ?? '').trim();
      const activo = String(filaFb.activo ?? '').trim();
      return org1 === ORG.org1 && (activo === 'A' || activo === 'L');
    });
    if (propias.length === 0) {
      return { fila, clasificacion: 'OTRA_ORGANICA', interno: candidatos[0]?.interno ?? null, fbSueldo: candidatos[0]?.sueldo ?? null, sueldoCategoria };
    }
    const fb = propias[0];
    const interno = Number(fb.interno);
    if (fila.internoSql !== null && Number(fila.internoSql) !== interno) {
      return { fila, clasificacion: 'INTERNO_CONFLICTO', interno, fbSueldo: fb.sueldo ?? null, sueldoCategoria, detalle: `SQL=${fila.internoSql}` };
    }
    if (vigentesPorInterno.has(interno) || vigentesPorAfiliado.has(Number(fila.afiliadoId))) {
      return { fila, clasificacion: 'YA_VIGENTE', interno, fbSueldo: fb.sueldo ?? null, sueldoCategoria };
    }
    if (fb.sueldo === null || fb.bc === null) {
      return { fila, clasificacion: 'SIN_BC', interno, fbSueldo: fb.sueldo ?? null, sueldoCategoria };
    }
    // Sin tolerancia: igual al centavo.
    if (centavos(Number(fb.sueldo)) !== centavos(sueldoCategoria)) {
      return {
        fila,
        clasificacion: 'MONTO_DISTINTO',
        interno,
        fbSueldo: fb.sueldo,
        sueldoCategoria,
        detalle: `fb=${Number(fb.sueldo).toFixed(2)} categoria=${sueldoCategoria.toFixed(2)}`
      };
    }
    return { fila, clasificacion: 'ELEGIBLE', interno, fbSueldo: fb.sueldo, sueldoCategoria };
  });

  const resumen = evaluaciones.reduce<Record<string, number>>((acc, item) => {
    acc[item.clasificacion] = (acc[item.clasificacion] ?? 0) + 1;
    return acc;
  }, {});
  const elegibles = evaluaciones.filter((item) => item.clasificacion === 'ELEGIBLE');

  console.log(JSON.stringify({
    mode: EXECUTE ? 'EXECUTE' : 'PREVIEW',
    database,
    total: filas.length,
    resumen,
    elegibles: elegibles.map((item) => ({
      curp: item.fila.curp,
      interno: item.interno,
      categoria: item.fila.categoria,
      sueldo: item.sueldoCategoria,
      bc: item.fila.baseConfianza
    })),
    noElegibles: evaluaciones
      .filter((item) => item.clasificacion === 'MONTO_DISTINTO')
      .slice(0, 20)
      .map((item) => ({ curp: item.fila.curp, categoria: item.fila.categoria, ...{ detalle: item.detalle } }))
  }, null, 2));

  if (!EXECUTE) {
    console.log('CARGAR_RELACIONES_AMOVEA_PREVIEW_OK');
  } else if (elegibles.length === 0) {
    console.log('CARGAR_RELACIONES_AMOVEA_SIN_CAMBIOS');
  } else {
    const existe = async (tabla: string) =>
      Number((await pool.request().query(`SELECT OBJECT_ID('${tabla}', 'U') AS id;`)).recordset[0]?.id ?? 0) !== 0;
    if (await existe(BACKUP_VIGENTE) || await existe(BACKUP_AFILIADO_ORG)) throw new Error('RESPALDO_YA_EXISTE');
    await pool.request().query(`SELECT * INTO ${BACKUP_VIGENTE} FROM afi.AfiliadoOrgVigente;`);
    await pool.request().query(`SELECT * INTO ${BACKUP_AFILIADO_ORG} FROM afi.AfiliadoOrg;`);

    const tx = new sql.Transaction(pool);
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const insertados: { curp: string; interno: number; afiliadoOrgVigenteId: number }[] = [];
    try {
      const applock = await new sql.Request(tx).query(`
        DECLARE @res INT;
        EXEC @res = sp_getapplock @Resource = 'AMOVEA-RELACIONES-20261111', @LockMode = 'Exclusive', @LockTimeout = 15000;
        SELECT @res AS res;`);
      if (Number(applock.recordset[0]?.res) < 0) throw new Error('APPLOCK_NO_OBTENIDO');

      await new sql.Request(tx).query(`
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = '${FECHA_INICIO}';
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = N'${MOTIVO}';
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = N'${ACTOR}';`);

      for (const item of elegibles) {
        const interno = Number(item.interno);
        await new sql.Request(tx)
          .input('afiliadoOrgId', sql.BigInt, item.fila.afiliadoOrgId)
          .input('interno', sql.Int, interno)
          .query('UPDATE afi.AfiliadoOrg SET interno = @interno WHERE id = @afiliadoOrgId AND interno IS NULL;');

        const resultado = await new sql.Request(tx)
          .input('afiliadoId', sql.Int, item.fila.afiliadoId)
          .input('interno', sql.Int, interno)
          .input('org0', sql.VarChar(30), ORG.org0)
          .input('org1', sql.VarChar(30), ORG.org1)
          .input('org2', sql.VarChar(30), item.fila.claveOrganica2 ?? ORG.org2)
          .input('org3', sql.VarChar(30), item.fila.claveOrganica3 ?? ORG.org3)
          .input('categoriaPuestoOrgId', sql.BigInt, item.fila.categoriaPuestoOrgId)
          .input('sueldo', sql.Decimal(18, 2), item.sueldoCategoria)
          .input('porcentaje', sql.Decimal(9, 4), item.fila.porcentaje)
          .input('bc', sql.VarChar(30), item.fila.baseConfianza)
          .input('afiliadoOrgIdOrigen', sql.BigInt, item.fila.afiliadoOrgId)
          .input('fechaInicio', sql.Date, FECHA_INICIO)
          .input('actor', sql.NVarChar(100), ACTOR)
          .input('operacionUuid', sql.UniqueIdentifier, randomUUID())
          .query(`
            EXEC sys.sp_set_session_context @key = N'CategoriaPuestoOperacionUuid', @value = @operacionUuid;
            DECLARE @ids TABLE (id BIGINT);
            INSERT INTO afi.AfiliadoOrgVigente (
              AfiliadoId, Interno, ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3,
              CategoriaPuestoOrgId, SueldoBrutoMensual, Porcentaje, Bc,
              Estado, FechaInicio, AfiliadoOrgIdOrigen, CreatedBy
            )
            OUTPUT INSERTED.AfiliadoOrgVigenteId INTO @ids (id)
            VALUES (
              @afiliadoId, @interno, @org0, @org1, @org2, @org3,
              @categoriaPuestoOrgId, @sueldo, @porcentaje, @bc,
              'ACTIVA', @fechaInicio, @afiliadoOrgIdOrigen, @actor
            );
            SELECT TOP 1 id FROM @ids;`);
        insertados.push({ curp: item.fila.curp, interno, afiliadoOrgVigenteId: Number(resultado.recordset[0]?.id ?? 0) });
      }

      await new sql.Request(tx).query(`
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = NULL;
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = NULL;
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = NULL;
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoOperacionUuid', @value = NULL;`);
      await tx.commit();
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      throw error;
    }

    const verificacion = (await pool.request().query(`
      SELECT COUNT(*) AS total, SUM(CASE WHEN CategoriaPuestoOrgId IS NOT NULL AND SueldoBrutoMensual IS NOT NULL THEN 1 ELSE 0 END) AS con_datos
      FROM afi.AfiliadoOrgVigente WHERE ClaveOrganica0='04' AND ClaveOrganica1='B2' AND Estado='ACTIVA';`)).recordset[0];

    console.log(JSON.stringify({ insertados: insertados.length, muestra: insertados.slice(0, 5), verificacion, respaldos: [BACKUP_VIGENTE, BACKUP_AFILIADO_ORG] }, null, 2));
    console.log('CARGAR_RELACIONES_AMOVEA_OK');
  }
} finally {
  await closeDatabaseConnection();
}
