import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

/**
 * Crea el catálogo versionado 2026-A para 04/24 y enlaza las categorías legacy
 * existentes (CategoriaPuestoCatalogoId NULL) al catálogo.
 *
 * Motivo: el trigger TR_AfiliadoOrgVigente_CategoriaVersionada rechaza altas con
 * categorías legacy (AFILIADO_ORG_VIGENTE_CATEGORIA_INVALIDA).
 *
 *   tsx scripts/crear-catalogo-04-24-calidad.ts             (preview Calidad)
 *   tsx scripts/crear-catalogo-04-24-calidad.ts --execute --confirm-quality=SII-ISSSSPEA
 *   tsx scripts/crear-catalogo-04-24-calidad.ts --environment=PRODUCCION
 *   tsx scripts/crear-catalogo-04-24-calidad.ts --environment=PRODUCCION --execute --confirm-prod=SII-ISSSSPEA-PROD
 */
const EXECUTE = process.argv.includes('--execute');
const ENVIRONMENT = (process.argv.find((arg) => arg.startsWith('--environment='))?.split('=')[1] ?? 'CALIDAD').toUpperCase();
if (ENVIRONMENT !== 'CALIDAD' && ENVIRONMENT !== 'PRODUCCION') {
  throw new Error(`AMBIENTE_NO_PERMITIDO:${ENVIRONMENT}`);
}
const CONFIRM_FLAG = ENVIRONMENT === 'PRODUCCION' ? '--confirm-prod=SII-ISSSSPEA-PROD' : '--confirm-quality=SII-ISSSSPEA';
const CONFIRMED = process.argv.includes(CONFIRM_FLAG);
const TARGET = DATABASE_ENVIRONMENTS[ENVIRONMENT];
const ORG = { org0: '04', org1: '24', org2: '01', org3: '01' } as const;
const VERSION = { anio: 2026, numero: 1, vigenciaInicio: '2026-01-01', fuenteVigenciaVisible: '2026-01-01', fuenteFechaCorte: '2026-11-10' } as const;
const ACTOR = 'ADOPCION_LEGACY_04_24';
const MOTIVO = 'ADOPCION LEGACY 04/24 2026-A';
const APPLOCK = 'CATEGORIA-PUESTO-04-24-01-01';
const SUFIJO = '20261110';

if (EXECUTE && !CONFIRMED) throw new Error(`CONFIRMACION_REQUERIDA:${CONFIRM_FLAG}`);

process.env.SQLSERVER_DB = TARGET.sqlDatabase;
process.env.FIREBIRD_DATABASE = TARGET.firebirdDatabase;
assertDatabaseEnvironment(ENVIRONMENT, process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const pool = await connectDatabase();

const sha = (texto: string) => createHash('sha256').update(texto, 'utf8').digest('hex').toUpperCase();
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v).toFixed(6));

try {
  const database = String((await pool.request().query('SELECT DB_NAME() AS Nombre')).recordset[0]?.Nombre ?? '');
  assert.equal(database, TARGET.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  const categorias = (await pool.request()
    .input('org0', sql.Char(2), ORG.org0)
    .input('org1', sql.Char(2), ORG.org1)
    .input('org2', sql.Char(2), ORG.org2)
    .input('org3', sql.Char(2), ORG.org3)
    .query(`
      SELECT CategoriaPuestoOrgId, Categoria, NombreCategoria, CategoriaNormalizada,
        IngresoBrutoMensual, Porcentaje, BaseConfianza, Sindicalizado,
        DiasAguinaldo, DiasAguinaldoSindicalizado,
        CONVERT(VARCHAR(10), VigenciaInicio, 120) AS VigenciaInicio,
        CONVERT(VARCHAR(10), VigenciaFin, 120) AS VigenciaFin,
        CategoriaPuestoCatalogoId
      FROM afi.CategoriaPuestoOrg
      WHERE Org0=@org0 AND Org1=@org1 AND Org2=@org2 AND Org3=@org3
      ORDER BY CategoriaNormalizada;`)).recordset as Array<Record<string, any>>;

  const legacy = categorias.filter((c) => c.CategoriaPuestoCatalogoId === null);
  const yaVersionadas = categorias.length - legacy.length;

  const catalogoActual = (await pool.request()
    .input('org0', sql.Char(2), ORG.org0)
    .input('org1', sql.Char(2), ORG.org1)
    .input('org2', sql.Char(2), ORG.org2)
    .input('org3', sql.Char(2), ORG.org3)
    .query(`
      SELECT CategoriaPuestoCatalogoId, AnioVigencia, NumeroVersion, Activo
      FROM afi.CategoriaPuestoCatalogo
      WHERE Org0=@org0 AND Org1=@org1 AND Org2=@org2 AND Org3=@org3;`)).recordset;

  const canonico = JSON.stringify(legacy.map((c) => ({
    categoria: c.CategoriaNormalizada,
    nombre: c.NombreCategoria,
    ingreso: num(c.IngresoBrutoMensual),
    porcentaje: num(c.Porcentaje),
    bc: c.BaseConfianza,
    sindicalizado: Boolean(c.Sindicalizado),
    diasAguinaldo: Number(c.DiasAguinaldo),
    diasAguinaldoSindicalizado: c.DiasAguinaldoSindicalizado === null ? null : Number(c.DiasAguinaldoSindicalizado),
    vigenciaInicio: c.VigenciaInicio,
    vigenciaFin: c.VigenciaFin,
  })));
  const hashes = {
    fuente: sha([MOTIVO, ORG.org0, ORG.org1, ORG.org2, ORG.org3, VERSION.anio, VERSION.numero].join('|')),
    tabulador: sha(canonico),
    asignaciones: sha('[]'),
  };

  console.log(JSON.stringify({
    mode: EXECUTE ? 'EXECUTE' : 'PREVIEW',
    environment: ENVIRONMENT,
    database,
    ambito: '04/24/01/01',
    version: VERSION,
    categoriasTotales: categorias.length,
    categoriasLegacy: legacy.length,
    categoriasYaVersionadas: yaVersionadas,
    catalogosExistentes: catalogoActual,
    hashes,
  }, null, 2));

  if (catalogoActual.length > 0) {
    console.error('[error] ya existe al menos un catálogo para 04/24/01/01; aborta para no duplicar.');
    process.exit(1);
  }
  if (legacy.length === 0) {
    console.error('[error] no hay categorías legacy para enlazar; aborta.');
    process.exit(1);
  }
  if (!EXECUTE) {
    console.log('CREAR_CATALOGO_04_24_PREVIEW_OK');
    process.exit(0);
  }

  const bakCategorias = `dbo.BAK_CategoriaPuestoOrg_0424_${SUFIJO}`;
  const bakCatalogos = `dbo.BAK_CategoriaPuestoCatalogo_${SUFIJO}`;
  for (const bak of [bakCategorias, bakCatalogos]) {
    const r = await pool.request().input('n', bak).query("SELECT OBJECT_ID(@n,'U') AS id;");
    if (r.recordset[0].id !== null) {
      console.error(`[error] ya existe ${bak}; aborta para no sobrescribir el respaldo.`);
      process.exit(1);
    }
  }

  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    await new sql.Request(tx).input('lock', sql.NVarChar(255), APPLOCK).query(`
      SET NOCOUNT ON;
      DECLARE @r INT;
      EXEC @r = sys.sp_getapplock @Resource=@lock, @LockMode=N'Exclusive', @LockOwner=N'Transaction', @LockTimeout=10000;
      IF @r < 0 THROW 51902, 'CATALOGO_04_24_LOCK_UNAVAILABLE', 1;
    `);

    await new sql.Request(tx).query(`
      SELECT * INTO ${bakCatalogos} FROM afi.CategoriaPuestoCatalogo;
      SELECT * INTO ${bakCategorias} FROM afi.CategoriaPuestoOrg WHERE Org0='04' AND Org1='24';
    `);

    const insertado = await new sql.Request(tx)
      .input('org0', sql.VarChar(2), ORG.org0)
      .input('org1', sql.VarChar(2), ORG.org1)
      .input('org2', sql.VarChar(2), ORG.org2)
      .input('org3', sql.VarChar(2), ORG.org3)
      .input('anio', sql.SmallInt, VERSION.anio)
      .input('numero', sql.SmallInt, VERSION.numero)
      .input('vigenciaInicio', sql.Date, VERSION.vigenciaInicio)
      .input('fuenteHash', sql.Char(64), hashes.fuente)
      .input('tabuladorHash', sql.Char(64), hashes.tabulador)
      .input('asignacionesHash', sql.Char(64), hashes.asignaciones)
      .input('fuenteVigenciaVisible', sql.Date, VERSION.fuenteVigenciaVisible)
      .input('fuenteFechaCorte', sql.Date, VERSION.fuenteFechaCorte)
      .input('createdBy', sql.NVarChar(100), ACTOR)
      .query(`
        INSERT INTO afi.CategoriaPuestoCatalogo
          (Org0, Org1, Org2, Org3, AnioVigencia, NumeroVersion, VigenciaInicio, VigenciaFin, Activo,
           FuenteHash, TabuladorHash, AsignacionesHash, FuenteVigenciaVisible, FuenteFechaCorte, CreatedBy)
        OUTPUT INSERTED.CategoriaPuestoCatalogoId AS id
        VALUES (@org0, @org1, @org2, @org3, @anio, @numero, @vigenciaInicio, NULL, 1,
           @fuenteHash, @tabuladorHash, @asignacionesHash, @fuenteVigenciaVisible, @fuenteFechaCorte, @createdBy);
      `);
    const catalogoId = Number(insertado.recordset[0].id);

    const actualizadas = await new sql.Request(tx)
      .input('catalogoId', sql.BigInt, catalogoId)
      .input('org0', sql.Char(2), ORG.org0)
      .input('org1', sql.Char(2), ORG.org1)
      .input('org2', sql.Char(2), ORG.org2)
      .input('org3', sql.Char(2), ORG.org3)
      .query(`
        UPDATE afi.CategoriaPuestoOrg
        SET CategoriaPuestoCatalogoId = @catalogoId
        WHERE Org0=@org0 AND Org1=@org1 AND Org2=@org2 AND Org3=@org3
          AND CategoriaPuestoCatalogoId IS NULL;
        SELECT @@ROWCOUNT AS filas;
      `);
    const filas = Number(actualizadas.recordset[0].filas);
    assert.equal(filas, legacy.length, `FILAS_ENLAZADAS_INESPERADAS:${filas}/${legacy.length}`);

    await tx.commit();
    console.log(JSON.stringify({ catalogoId, filasEnlazadas: filas, respaldos: [bakCatalogos, bakCategorias] }, null, 2));
    console.log('CREAR_CATALOGO_04_24_APPLIED_OK');
  } catch (error) {
    await tx.rollback().catch(() => undefined);
    throw error;
  }

  const verificacion = await pool.request()
    .input('org0', sql.Char(2), ORG.org0)
    .input('org1', sql.Char(2), ORG.org1)
    .query(`
      SELECT
        (SELECT COUNT(*) FROM afi.CategoriaPuestoCatalogo WHERE Org0=@org0 AND Org1=@org1 AND Activo=1) AS catalogosActivos,
        (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE Org0=@org0 AND Org1=@org1 AND CategoriaPuestoCatalogoId IS NULL) AS categoriasLegacyRestantes,
        (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE Org0=@org0 AND Org1=@org1 AND CategoriaPuestoCatalogoId IS NOT NULL) AS categoriasVersionadas;
    `);
  console.log('[verificación]', JSON.stringify(verificacion.recordset[0]));
} finally {
  await closeDatabaseConnection();
}
