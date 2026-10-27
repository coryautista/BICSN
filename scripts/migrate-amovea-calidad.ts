import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';
import { ORG, VIGENCIA, parseAmovea, type Category, type Person } from './amovea-source.js';

const stage = process.argv.find((x) => x.startsWith('--stage='))?.slice(8);
const input = process.argv.find((x) => x.startsWith('--input='))?.slice(8);
const backup = process.argv.find((x) => x.startsWith('--backup='))?.slice(9);
const execute = process.argv.includes('--execute');
if (!['catalog', 'people'].includes(stage ?? '') || !input)
  throw new Error('REQUERIDO: --stage=catalog|people --input=<xlsx>');
if (execute && !process.argv.includes('--confirm-quality=SII-ISSSSPEA'))
  throw new Error('CONFIRMACION_CALIDAD_REQUERIDA');
if (execute) {
  if (!backup) throw new Error('RESPALDO_REQUERIDO:--backup=<ruta>');
  const bytes = await readFile(resolve(backup));
  const text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.toString('utf16le') : bytes.toString('utf8');
  if (
    createHash('sha256').update(bytes).digest('hex').toUpperCase() !==
      '56E8BCA249D37610581A1765D51732ABD735E2CB596322DB332F1E96B9ADF44D' ||
    !text.includes('BOOTSTRAP UNITI 2026-A AFILIADOS') ||
    !text.includes('CREATE DATABASE [SII-ISSSSPEA]')
  ) {
    throw new Error('RESPALDO_CALIDAD_NO_COINCIDE_O_ANTERIOR_A_UNITI');
  }
}
const parsed = await parseAmovea(resolve(input));
const target = DATABASE_ENVIRONMENTS.CALIDAD;
process.env.SQLSERVER_DB = target.sqlDatabase;
process.env.FIREBIRD_DATABASE = target.firebirdDatabase;
assertDatabaseEnvironment('CALIDAD', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);
const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const pool = await connectDatabase();
let transaction: sql.Transaction | undefined;

const query = (text: string, bind?: (req: sql.Request) => sql.Request) =>
  (bind ? bind(new sql.Request(transaction!)) : new sql.Request(transaction!)).query(text);
const orgFilter = `Org0='04' AND Org1='B2' AND Org2='01' AND Org3='01'`;
const personOrgFilter = `claveOrganica0='04' AND claveOrganica1='B2' AND claveOrganica2='01' AND claveOrganica3='01'`;
try {
  const check = await pool.request().query('SELECT DB_NAME() AS Nombre');
  if (check.recordset[0].Nombre !== target.sqlDatabase) throw new Error('DESTINO_SQL_NO_PERMITIDO');
  transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  await new sql.Request(transaction).batch('SET XACT_ABORT ON');
  const lock = await query(`DECLARE @result INT; EXEC @result=sys.sp_getapplock
    @Resource=N'AMOVEA-CALIDAD-04-B2-01-01',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
    SELECT @result AS Resultado;`);
  if (Number(lock.recordset[0].Resultado) < 0) throw new Error('AMOVEA_LOCK_UNAVAILABLE');
  const catalogRows =
    await query(`SELECT CategoriaPuestoCatalogoId, Activo, FuenteHash, TabuladorHash, AsignacionesHash,
      LetraVersion, VigenciaInicio, FuenteVigenciaVisible, FuenteFechaCorte, VigenciaFin
    FROM afi.CategoriaPuestoCatalogo WITH (UPDLOCK,HOLDLOCK) WHERE ${orgFilter} AND AnioVigencia=2026 AND NumeroVersion=1`);
  if (catalogRows.recordset.length > 1) throw new Error('CATALOGO_AMOVEA_DUPLICADO');
  let catalogId: number | null = null;
  if (catalogRows.recordset.length) {
    const c = catalogRows.recordset[0];
    const day = (d: Date) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
    if (
      !c.Activo ||
      String(c.LetraVersion).trim() !== 'A' ||
      day(c.VigenciaInicio) !== VIGENCIA ||
      c.VigenciaFin !== null ||
      day(c.FuenteVigenciaVisible) !== parsed.sourceVigencia ||
      day(c.FuenteFechaCorte) !== parsed.cutoff ||
      String(c.FuenteHash).trim() !== parsed.fileHash ||
      String(c.TabuladorHash).trim() !== parsed.categoryHash ||
      String(c.AsignacionesHash).trim() !== parsed.assignmentHash
    )
      throw new Error('CATALOGO_AMOVEA_EXISTENTE_DIFIERE');
    catalogId = Number(c.CategoriaPuestoCatalogoId);
  }
  if (stage === 'people' && catalogId === null) throw new Error('EJECUTAR_CATALOGO_ANTES_DE_AFILIADOS');
  if (stage === 'catalog' && catalogId === null) {
    const active = await query(
      `SELECT COUNT(*) N FROM afi.CategoriaPuestoCatalogo WITH (UPDLOCK,HOLDLOCK) WHERE ${orgFilter} AND Activo=1`,
    );
    if (Number(active.recordset[0].N) !== 0) throw new Error('YA_EXISTE_OTRO_CATALOGO_ACTIVO');
    if (execute) {
      const inserted = await query(
        `INSERT afi.CategoriaPuestoCatalogo
        (Org0,Org1,Org2,Org3,AnioVigencia,NumeroVersion,VigenciaInicio,VigenciaFin,Activo,CategoriaPuestoCatalogoOrigenId,
         FuenteHash,TabuladorHash,AsignacionesHash,FuenteVigenciaVisible,FuenteFechaCorte,CreatedBy)
        OUTPUT INSERTED.CategoriaPuestoCatalogoId
        VALUES ('04','B2','01','01',2026,1,@Vigencia,NULL,1,NULL,@File,@Categories,@Assignments,@Visible,@Cutoff,N'AMOVEA_CALIDAD_MIGRATION')`,
        (r) =>
          r
            .input('Vigencia', sql.Date, VIGENCIA)
            .input('File', sql.Char(64), parsed.fileHash)
            .input('Categories', sql.Char(64), parsed.categoryHash)
            .input('Assignments', sql.Char(64), parsed.assignmentHash)
            .input('Visible', sql.Date, parsed.sourceVigencia)
            .input('Cutoff', sql.Date, parsed.cutoff),
      );
      catalogId = Number(inserted.recordset[0].CategoriaPuestoCatalogoId);
    }
  }
  let categoriesInserted = 0;
  const existingCategories =
    catalogId === null
      ? []
      : (
          await query(
            `SELECT CategoriaPuestoOrgId,Categoria,NombreCategoria,
      CONVERT(VARCHAR(80),IngresoBrutoMensual) Ingreso,CONVERT(VARCHAR(80),Porcentaje) Porcentaje,
      Nivel,Org0,Org1,Org2,Org3,BaseConfianza,VigenciaInicio,VigenciaFin,Sindicalizado,DiasAguinaldo,DiasAguinaldoSindicalizado
    FROM afi.CategoriaPuestoOrg WITH (UPDLOCK,HOLDLOCK) WHERE CategoriaPuestoCatalogoId=@Catalog`,
            (r) => r.input('Catalog', sql.BigInt, catalogId),
          )
        ).recordset;
  if (
    new Set(existingCategories.map((x) => String(x.Categoria))).size !== existingCategories.length ||
    existingCategories.length > 25
  )
    throw new Error('CATEGORIAS_AMOVEA_PERSISTIDAS_DUPLICADAS_O_EXTRAS');
  const categoryIds = new Map<string, number>();
  for (const cat of parsed.categories) {
    const current = existingCategories.find((x) => String(x.Categoria) === cat.categoria);
    if (current) {
      const dec = (x: unknown) =>
        String(x)
          .trim()
          .replace(/(\.\d*?)0+$/, '$1')
          .replace(/\.$/, '');
      if (
        String(current.NombreCategoria) !== cat.nombre ||
        dec(current.Ingreso) !== dec(cat.ingreso) ||
        dec(current.Porcentaje) !== dec(cat.porcentaje) ||
        String(current.BaseConfianza) !== cat.baseConfianza ||
        current.Nivel !== 3 ||
        String(current.Org0).trim() !== ORG.org0 ||
        String(current.Org1).trim() !== ORG.org1 ||
        String(current.Org2).trim() !== ORG.org2 ||
        String(current.Org3).trim() !== ORG.org3 ||
        current.VigenciaFin !== null ||
        current.Sindicalizado !== null ||
        Number(current.DiasAguinaldo) !== 40 ||
        (current.DiasAguinaldoSindicalizado == null ? null : Number(current.DiasAguinaldoSindicalizado)) !==
          cat.diasAguinaldoSindicalizado
      ) {
        throw new Error(`CATEGORIA_EXISTENTE_DIFIERE:${cat.categoria}`);
      }
      categoryIds.set(cat.categoria, Number(current.CategoriaPuestoOrgId));
    } else if (stage === 'catalog') {
      categoriesInserted++;
      if (execute) {
        const row = await query(
          `INSERT afi.CategoriaPuestoOrg
          (CategoriaPuestoCatalogoId,Nivel,Org0,Org1,Org2,Org3,Categoria,NombreCategoria,IngresoBrutoMensual,
           VigenciaInicio,VigenciaFin,BaseConfianza,Porcentaje,Sindicalizado,DiasAguinaldo,DiasAguinaldoSindicalizado)
          OUTPUT INSERTED.CategoriaPuestoOrgId
          VALUES (@Catalog,3,'04','B2','01','01',@Code,@Name,CONVERT(DECIMAL(38,15),@Income),
           @Vigencia,NULL,@Relation,CONVERT(DECIMAL(18,15),@Rate),NULL,40,@UnionDays)`,
          (r) =>
            r
              .input('Catalog', sql.BigInt, catalogId)
              .input('Code', sql.NVarChar(200), cat.categoria)
              .input('Name', sql.NVarChar(200), cat.nombre)
              .input('Income', sql.VarChar(80), cat.ingreso)
              .input('Vigencia', sql.DateTime2, VIGENCIA)
              .input('Relation', sql.NVarChar(1), cat.baseConfianza)
              .input('Rate', sql.VarChar(80), cat.porcentaje)
              .input('UnionDays', sql.SmallInt, cat.diasAguinaldoSindicalizado),
        );
        categoryIds.set(cat.categoria, Number(row.recordset[0].CategoriaPuestoOrgId));
      }
    } else throw new Error(`CATEGORIA_NO_PERSISTIDA:${cat.categoria}`);
  }

  const counts: Record<string, number> = {};
  const excluded: number[] = [];
  let peopleInserted = 0;
  let orgsInserted = 0;
  if (stage === 'people') {
    const folioResult = await query('SELECT ISNULL(MAX(folio),0) AS Base FROM afi.Afiliado;');
    let folio = Number(folioResult.recordset[0].Base);
    if (execute)
      await query(
        `DECLARE @uuid UNIQUEIDENTIFIER=NEWID();
      EXEC sys.sp_set_session_context @key=N'userId',@value=N'AMOVEA_CALIDAD_MIGRATION';
      EXEC sys.sp_set_session_context @key=N'CategoriaPuestoOperacionUuid',@value=@uuid;
      EXEC sys.sp_set_session_context @key=N'CategoriaPuestoMotivo',@value=N'BOOTSTRAP AMOVEA 2026-A AFILIADOS';
      EXEC sys.sp_set_session_context @key=N'CategoriaPuestoActor',@value=N'AMOVEA_CALIDAD_MIGRATION';
      EXEC sys.sp_set_session_context @key=N'CategoriaPuestoFechaEfectiva',@value=@Vigencia;`,
        (r) => r.input('Vigencia', sql.Date, VIGENCIA),
      );
    for (const person of parsed.people) {
      const matches = await query(
        'SELECT id,rfc FROM afi.Afiliado WITH (UPDLOCK,HOLDLOCK) WHERE curp=@Curp OR rfc=@Rfc',
        (r) => r.input('Curp', sql.VarChar(18), person.curp).input('Rfc', sql.VarChar(13), person.rfc),
      );
      if (
        matches.recordset.length > 1 ||
        (matches.recordset.length === 1 && String(matches.recordset[0].rfc).trim().toUpperCase() !== person.rfc)
      ) {
        throw new Error(`CONFLICTO_RFC_CURP:FILA_${person.row}`);
      }
      let afiliadoId = matches.recordset.length ? Number(matches.recordset[0].id) : null;
      let orgId: number | null = null;
      let otherActiveOrg = false;
      if (afiliadoId !== null) {
        const orgs = await query(
          `SELECT id,CategoriaPuestoOrgId,claveOrganica0,claveOrganica1,claveOrganica2,claveOrganica3
          FROM afi.AfiliadoOrg WITH (UPDLOCK,HOLDLOCK)
          WHERE afiliadoId=@Id AND activo=1`,
          (r) => r.input('Id', sql.Int, afiliadoId),
        );
        if (orgs.recordset.length > 1) throw new Error(`ORGANICA_ACTIVA_DUPLICADA:FILA_${person.row}`);
        const active = orgs.recordset[0];
        const inB2 =
          active &&
          `${active.claveOrganica0}/${active.claveOrganica1}/${active.claveOrganica2}/${active.claveOrganica3}` ===
            `${ORG.org0}/${ORG.org1}/${ORG.org2}/${ORG.org3}`;
        if (active && inB2) {
          orgId = Number(active.id);
          if (Number(active.CategoriaPuestoOrgId) !== categoryIds.get(person.categoria))
            throw new Error(`RELACION_EXISTENTE_DIFIERE:FILA_${person.row}`);
        } else if (active) {
          otherActiveOrg = true;
        }
      }
      if (otherActiveOrg) {
        counts.EXCLUIDA_OTRA_ORGANICA = (counts.EXCLUIDA_OTRA_ORGANICA ?? 0) + 1;
        excluded.push(person.row);
        continue;
      }
      const classification =
        orgId !== null ? 'YA_EXISTE_SIN_CAMBIOS' : afiliadoId !== null ? 'ORG_COMPLEMENTARIA' : 'ALTA_COMPLETA';
      counts[classification] = (counts[classification] ?? 0) + 1;
      if (!execute || orgId !== null) continue;
      if (afiliadoId === null) {
        afiliadoId = await insertPerson(person, ++folio);
        peopleInserted++;
      }
      await insertOrg(
        afiliadoId,
        person,
        parsed.categories.find((x) => x.categoria === person.categoria)!,
        categoryIds.get(person.categoria)!,
      );
      orgsInserted++;
    }
    const expected = parsed.people.length - excluded.length;
    const persisted = await query(
      `SELECT (SELECT COUNT(*) FROM afi.AfiliadoOrg WHERE ${personOrgFilter} AND activo=1) Orgs,
      (SELECT COUNT(*) FROM afi.AfiliadoOrgCategoriaHistorico WHERE CategoriaPuestoCatalogoIdNuevo=@Catalog) History,
      (SELECT COUNT(*) FROM afi.AfiliadoOrg ao JOIN afi.CategoriaPuestoOrg cp ON ao.CategoriaPuestoOrgId=cp.CategoriaPuestoOrgId
        WHERE cp.CategoriaPuestoCatalogoId=@Catalog AND ao.activo=1 AND ${personOrgFilter}) Relationships`,
      (r) => r.input('Catalog', sql.BigInt, catalogId),
    );
    if (
      execute &&
      (Number(persisted.recordset[0].Orgs) !== expected ||
        Number(persisted.recordset[0].Relationships) !== expected ||
        Number(persisted.recordset[0].History) !== expected)
    )
      throw new Error('VERIFICACION_AMOVEA_AFILIADOS_FALLIDA');
    console.log(
      JSON.stringify({
        persisted: persisted.recordset[0],
        classifications: counts,
        excludedRows: excluded,
        written: execute ? { peopleInserted, orgsInserted } : null,
      }),
    );
  }
  if (execute) await transaction.commit();
  else await transaction.rollback();
  transaction = undefined;
  console.log(
    JSON.stringify(
      {
        environment: 'CALIDAD',
        mode: execute ? 'EXECUTE' : 'PREVIEW_ROLLBACK',
        stage,
        database: target.sqlDatabase,
        catalogId,
        categories: parsed.categories.length,
        people: parsed.people.length,
        catalogWouldInsert: stage === 'catalog' && catalogRows.recordset.length === 0 ? 1 : 0,
        categoriesWouldInsert: categoriesInserted,
        hashes: {
          file: parsed.fileHash,
          categories: parsed.categoryHash,
          assignments: parsed.assignmentHash,
        },
        nssLengths: parsed.nssLengths,
        confidenceAt60: parsed.confidenceAt60,
        firebirdModified: false,
      },
      null,
      2,
    ),
  );
  console.log(`AMOVEA_${stage.toUpperCase()}_CALIDAD_${execute ? 'OK' : 'PREVIEW_OK'}`);
} catch (error) {
  if (transaction) await transaction.rollback().catch(() => undefined);
  throw error;
} finally {
  await closeDatabaseConnection();
}

async function insertPerson(person: Person, folio: number): Promise<number> {
  const res = await query(
    `INSERT afi.Afiliado
    (folio,apellidoPaterno,apellidoMaterno,nombre,curp,rfc,numeroSeguroSocial,domicilioCalle,
      domicilioNumeroExterior,domicilioColonia,domicilioCodigoPostal,sexo,noEmpleado,localidad,
      municipio,estado,codigoPostal,afiliadosComplete)
    OUTPUT INSERTED.id
    VALUES (@Folio,@Paterno,@Materno,@Name,@Curp,@Rfc,@Nss,@Street,@Number,@Colony,@Postal,
      @Sex,@Employee,@Locality,@City,@State,@Postal,1)`,
    (r) =>
      r
        .input('Folio', sql.Int, folio)
        .input('Paterno', sql.NVarChar(255), person.apellidoPaterno)
        .input('Materno', sql.NVarChar(255), person.apellidoMaterno)
        .input('Name', sql.NVarChar(200), person.nombre)
        .input('Curp', sql.VarChar(18), person.curp)
        .input('Rfc', sql.VarChar(13), person.rfc)
        .input('Nss', sql.VarChar(50), person.numeroSeguroSocial)
        .input('Street', sql.NVarChar(255), person.calle)
        .input('Number', sql.VarChar(50), person.numeroExterior)
        .input('Colony', sql.NVarChar(255), person.colonia)
        .input('Postal', sql.Int, person.codigoPostal)
        .input('Sex', sql.Char(1), person.sexo)
        .input('Employee', sql.VarChar(20), person.noEmpleado)
        .input('Locality', sql.NVarChar(150), person.localidad)
        .input('City', sql.NVarChar(150), person.municipio)
        .input('State', sql.NVarChar(150), person.estado),
  );
  return Number(res.recordset[0].id);
}

async function insertOrg(afiliadoId: number, person: Person, category: Category, categoryId: number): Promise<void> {
  await query(
    `INSERT afi.AfiliadoOrg
    (afiliadoId,claveOrganica0,claveOrganica1,claveOrganica2,claveOrganica3,sueldo,otrasPrestaciones,
     quinquenios,activo,fechaMovAlt,orgs1,orgs2,orgs3,orgs4,dSueldo,dOtrasPrestaciones,
     dQuinquenios,aplicar,bc,porcentaje,CategoriaPuestoOrgId)
    VALUES (@Id,'04','B2','01','01',CONVERT(DECIMAL(38,15),@Salary),0,
     CONVERT(DECIMAL(38,15),@Seniority),1,@Vigencia,'04B2','04B201','04B20101','04B20101',
     @Salary,'0',@Seniority,1,@Relation,CONVERT(DECIMAL(18,15),@Rate),@CategoryId)`,
    (r) =>
      r
        .input('Id', sql.Int, afiliadoId)
        .input('Salary', sql.VarChar(80), category.sueldo)
        .input('Seniority', sql.VarChar(80), person.quinquenioMensual)
        .input('Vigencia', sql.Date, VIGENCIA)
        .input('Relation', sql.VarChar(30), category.baseConfianza)
        .input('Rate', sql.VarChar(80), category.porcentaje)
        .input('CategoryId', sql.BigInt, categoryId),
  );
}
