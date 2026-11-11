import 'dotenv/config';
import assert from 'node:assert/strict';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

/**
 * Corrige los porcentajes redondeados de IAPEMI (04/A2) que quedaron en la
 * migracion a Calidad.
 *
 * El TabuladorHash del catalogo NO se toca: es la huella del archivo Excel
 * (incluye sueldo, compensacion y ayudas, que no viven en SQL). Al dejar los
 * porcentajes exactos, las filas vuelven a coincidir con esa huella.
 *
 *   tsx scripts/corregir-porcentajes-iapemi-calidad.ts
 *   tsx scripts/corregir-porcentajes-iapemi-calidad.ts --execute --confirm-quality=SII-ISSSSPEA
 */
const EXECUTE = process.argv.includes('--execute');
const CONFIRM = process.argv.includes('--confirm-quality=SII-ISSSSPEA');
if (EXECUTE && !CONFIRM) throw new Error('CONFIRMACION_REQUERIDA:--confirm-quality=SII-ISSSSPEA');

const TARGET = DATABASE_ENVIRONMENTS.CALIDAD;
process.env.SQLSERVER_DB = TARGET.sqlDatabase;
process.env.FIREBIRD_DATABASE = TARGET.firebirdDatabase;
assertDatabaseEnvironment('CALIDAD', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const ORG = { org0: '04', org1: 'A2', org2: '01', org3: '01' } as const;
const AJUSTES: { categoria: string; porcentaje: number }[] = [
  { categoria: '20B', porcentaje: 75.47489721660246 },
  { categoria: '20D', porcentaje: 85.94114671759151 },
  { categoria: '80C', porcentaje: 64.67195322850702 }
];
const BACKUP_CAT = 'dbo.BAK_CategoriaPuestoOrg_20261111';
const BACKUP_CATALOGO = 'dbo.BAK_CategoriaPuestoCatalogo_20261111';

const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const pool = await connectDatabase();

type CategoriaRow = {
  CategoriaPuestoOrgId: number;
  CategoriaNormalizada: string;
  Porcentaje: number | string;
};

const clave = (categoria: CategoriaRow) => String(categoria.CategoriaNormalizada ?? '').replace(/\s+/g, '').toUpperCase();
const leerCategorias = async (catalogoId: number): Promise<CategoriaRow[]> => (
  await pool.request()
    .input('catalogoId', sql.BigInt, catalogoId)
    .query('SELECT CategoriaPuestoOrgId, CategoriaNormalizada, Porcentaje FROM afi.CategoriaPuestoOrg WHERE CategoriaPuestoCatalogoId = @catalogoId ORDER BY CategoriaNormalizada;')
).recordset as CategoriaRow[];

try {
  const database = String((await pool.request().query('SELECT DB_NAME() AS Nombre')).recordset[0]?.Nombre ?? '');
  assert.equal(database, TARGET.sqlDatabase, 'DESTINO_SQL_NO_PERMITIDO');

  const catalogo = (await pool.request()
    .input('org0', sql.Char(2), ORG.org0)
    .input('org1', sql.Char(2), ORG.org1)
    .input('org2', sql.Char(2), ORG.org2)
    .input('org3', sql.Char(2), ORG.org3)
    .query(`
      SELECT CategoriaPuestoCatalogoId, AnioVigencia, NumeroVersion, Activo, TabuladorHash
      FROM afi.CategoriaPuestoCatalogo
      WHERE Org0=@org0 AND Org1=@org1 AND Org2=@org2 AND Org3=@org3 AND Activo = 1;`)).recordset[0];
  if (!catalogo) throw new Error('CATALOGO_ACTIVO_NO_ENCONTRADO');
  const catalogoId = Number(catalogo.CategoriaPuestoCatalogoId);

  const categorias = await leerCategorias(catalogoId);
  const porNombre = new Map(categorias.map((categoria) => [clave(categoria), categoria]));

  const preview = AJUSTES.map((ajuste) => {
    const actual = porNombre.get(ajuste.categoria);
    if (!actual) throw new Error(`CATEGORIA_NO_ENCONTRADA:${ajuste.categoria}`);
    return {
      categoria: ajuste.categoria,
      categoriaPuestoOrgId: Number(actual.CategoriaPuestoOrgId),
      porcentajeActual: Number(actual.Porcentaje),
      porcentajeNuevo: ajuste.porcentaje,
      cambia: Math.abs(Number(actual.Porcentaje) - ajuste.porcentaje) > 1e-12
    };
  });

  const requiereCambios = preview.some((item) => item.cambia);
  console.log(JSON.stringify({
    mode: EXECUTE ? 'EXECUTE' : 'PREVIEW',
    database,
    catalogoId,
    tabuladorHash: String(catalogo.TabuladorHash ?? '').trim(),
    preview,
    requiereCambios,
    respaldos: EXECUTE && requiereCambios ? [BACKUP_CAT, BACKUP_CATALOGO] : []
  }, null, 2));

  if (!EXECUTE || !requiereCambios) {
    console.log(`CORREGIR_PORCENTAJES_${EXECUTE ? 'SIN_CAMBIOS' : 'PREVIEW_OK'}`);
  } else {
    const existe = async (tabla: string) => Number((await pool.request().query(`SELECT OBJECT_ID('${tabla}', 'U') AS id;`)).recordset[0]?.id ?? 0) !== 0;
    if (await existe(BACKUP_CAT) || await existe(BACKUP_CATALOGO)) throw new Error('RESPALDO_YA_EXISTE');
    await pool.request().query(`SELECT * INTO ${BACKUP_CAT} FROM afi.CategoriaPuestoOrg;`);
    await pool.request().query(`SELECT * INTO ${BACKUP_CATALOGO} FROM afi.CategoriaPuestoCatalogo;`);

    const tx = new sql.Transaction(pool);
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      await new sql.Request(tx).query(`EXEC sys.sp_set_session_context @key = N'CategoriaPuestoAllowUpdate', @value = 1;`);
      for (const item of preview.filter((fila) => fila.cambia)) {
        await new sql.Request(tx)
          .input('id', sql.BigInt, item.categoriaPuestoOrgId)
          .input('porcentaje', sql.Decimal(18, 14), item.porcentajeNuevo)
          .query('UPDATE afi.CategoriaPuestoOrg SET Porcentaje = @porcentaje WHERE CategoriaPuestoOrgId = @id;');
      }
      await new sql.Request(tx).query(`EXEC sys.sp_set_session_context @key = N'CategoriaPuestoAllowUpdate', @value = NULL;`);
      await tx.commit();
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      throw error;
    }

    const verificacion = await leerCategorias(catalogoId);
    const porcentajesOk = AJUSTES.every((ajuste) => {
      const fila = verificacion.find((categoria) => clave(categoria) === ajuste.categoria);
      return fila && Math.abs(Number(fila.Porcentaje) - ajuste.porcentaje) <= 1e-12;
    });
    console.log(JSON.stringify({ porcentajesOk }, null, 2));
    if (!porcentajesOk) {
      console.log('CORREGIR_PORCENTAJES_VERIFICACION_ERROR');
      process.exitCode = 1;
    } else {
      console.log('CORREGIR_PORCENTAJES_OK');
    }
  }
} finally {
  await closeDatabaseConnection();
}
