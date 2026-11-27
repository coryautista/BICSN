import 'dotenv/config';
import assert from 'node:assert/strict';
import sql from 'mssql';
import { DATABASE_ENVIRONMENTS, assertDatabaseEnvironment } from '../src/config/databaseEnvironments.js';

const CONFIRM = '--confirm-quality=SII-ISSSSPEA';
if (!process.argv.includes(CONFIRM)) throw new Error(`CONFIRMACION_REQUERIDA:${CONFIRM}`);
const TARGET = DATABASE_ENVIRONMENTS.CALIDAD;
process.env.SQLSERVER_DB = TARGET.sqlDatabase;
process.env.FIREBIRD_DATABASE = TARGET.firebirdDatabase;
assertDatabaseEnvironment('CALIDAD', process.env.SQLSERVER_DB, process.env.FIREBIRD_DATABASE);

const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const { asegurarVigentePorAltaAplicada } = await import(
  '../src/modules/afiliado/infrastructure/services/AfiliadoOrgVigenteLifecycleService.js'
);

const pool = await connectDatabase();
const curpBase = `T${Date.now().toString(36).toUpperCase().padEnd(17, 'Z').slice(0, 17)}`;
let secuencia = 0;
const siguienteCurp = () => `${curpBase.slice(0, 15)}${String(++secuencia).padStart(2, '0')}`;
let folioSeq = 940000;

async function categoriaDe(tx: sql.Transaction, org0: string, org1: string) {
  const r = await new sql.Request(tx).query(`
    SELECT TOP 1 p.CategoriaPuestoOrgId, p.Org0, p.Org1, p.Org2, p.Org3
    FROM afi.CategoriaPuestoOrg p
    JOIN afi.CategoriaPuestoCatalogo c
      ON c.CategoriaPuestoCatalogoId = p.CategoriaPuestoCatalogoId AND c.Activo = 1
    WHERE p.Org0 = '${org0}' AND p.Org1 = '${org1}' AND p.Org2 = '01' AND p.Org3 = '01'
      AND CONVERT(DATE, c.VigenciaInicio) <= '2026-10-16'
      AND (c.VigenciaFin IS NULL OR CONVERT(DATE, c.VigenciaFin) >= '2026-10-16')
      AND CONVERT(DATE, p.VigenciaInicio) <= '2026-10-16'
      AND (p.VigenciaFin IS NULL OR CONVERT(DATE, p.VigenciaFin) >= '2026-10-16')
    ORDER BY p.CategoriaPuestoOrgId;
  `);
  return r.recordset[0];
}

async function crearAfiliadoConRelacion(
  tx: sql.Transaction,
  opts: { orgs: Array<{ o0: string; o1: string; cat: bigint | null; activo?: number }>; interno: number | null },
) {
  const curp = siguienteCurp();
  const afiliado = await new sql.Request(tx)
    .input('curp', sql.VarChar(18), curp)
    .input('folio', sql.Int, ++folioSeq)
    .input('interno', sql.Int, opts.interno)
    .query(`
      DECLARE @ids TABLE (id INT);
      INSERT INTO afi.Afiliado (folio, apellidoPaterno, apellidoMaterno, nombre, curp, rfc, numeroSeguroSocial, estatus, interno, numValidacion, afiliadosComplete, createdAt, updatedAt)
      OUTPUT INSERTED.id INTO @ids (id)
      VALUES (@folio, 'ROLLBACK', 'ALTA', 'APLICADA', @curp, 'XAXX010101000', '00000000000', 1, @interno, 7, 1, SYSUTCDATETIME(), SYSUTCDATETIME());
      SELECT TOP 1 id FROM @ids;
    `);
  const afiliadoId = Number(afiliado.recordset[0].id);
  const relaciones: number[] = [];
  for (const org of opts.orgs) {
    const rel = await new sql.Request(tx)
      .input('afiliadoId', sql.Int, afiliadoId)
      .input('cat', sql.BigInt, org.cat)
      .input('o0', sql.VarChar(30), org.o0)
      .input('o1', sql.VarChar(30), org.o1)
      .input('activo', sql.Bit, org.activo ?? 1)
      .query(`
        DECLARE @ids TABLE (id BIGINT);
        INSERT INTO afi.AfiliadoOrg
          (afiliadoId, claveOrganica0, claveOrganica1, claveOrganica2, claveOrganica3, interno, activo,
           fechaMovAlt, sueldo, otrasPrestaciones, quinquenios, CategoriaPuestoOrgId, porcentaje, bc, createdAt, updatedAt)
        OUTPUT INSERTED.id INTO @ids (id)
        VALUES (@afiliadoId, @o0, @o1, '01', '01', NULL, @activo, '2026-10-16', 25000, 0, 0, @cat, 70, 'B', SYSUTCDATETIME(), SYSUTCDATETIME());
        SELECT TOP 1 id FROM @ids;
      `);
    relaciones.push(Number(rel.recordset[0].id));
  }
  return { afiliadoId, relaciones, curp };
}

// Caso 6 (fecha fuera de la vigencia del catalogo) no se incluye: el trigger de
// categoria aborta la transaccion y deja el lote inutilizable. Se valida en el
// script de reconciliacion con ROLLBACK y en las pruebas previas del trigger.
const resultados: string[] = [];

for (const [org0, org1, etiqueta] of [['04', 'B2', 'AMOVEA'], ['04', '24', 'ISSSSPEA']] as const) {
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const cat = await categoriaDe(tx, org0, org1);
    if (!cat) throw new Error(`SIN_CATEGORIA_${org0}_${org1}`);

    // Caso 1: alta sin interno con categoria -> interno + vigente + historico.
    const caso1 = await crearAfiliadoConRelacion(tx, { orgs: [{ o0: org0, o1: org1, cat: cat.CategoriaPuestoOrgId }], interno: null });
    const r1 = await asegurarVigentePorAltaAplicada(tx, {
      afiliadoId: caso1.afiliadoId, afiliadoOrgId: caso1.relaciones[0], interno: 990001,
      org0: cat.Org0, org1: cat.Org1, org2: cat.Org2, org3: cat.Org3,
      fechaInicio: '2026-10-16', actor: 'ROLLBACK_ALTA_APLICADA',
    });
    assert.equal(r1.inserted, true, 'caso1 debe insertar vigente');
    const estado1 = await new sql.Request(tx).input('a', sql.Int, caso1.afiliadoId).query(`
      SELECT (SELECT interno FROM afi.Afiliado WHERE id=@a) internoAfiliado,
             (SELECT interno FROM afi.AfiliadoOrg WHERE afiliadoId=@a) internoOrg,
             (SELECT COUNT(*) FROM afi.AfiliadoOrgVigente WHERE AfiliadoId=@a AND Estado='ACTIVA' AND FechaInicio='2026-10-16') vigentes,
             (SELECT COUNT(*) FROM afi.AfiliadoOrgVigenteCategoriaHistorico WHERE AfiliadoOrgVigenteId=@s) historicos;
    `.replace('@s', String(r1.afiliadoOrgVigenteId)));
    assert.equal(estado1.recordset[0].internoAfiliado, 990001);
    assert.equal(estado1.recordset[0].internoOrg, 990001);
    assert.equal(estado1.recordset[0].vigentes, 1);
    assert.equal(estado1.recordset[0].historicos, 1);
    resultados.push(`${etiqueta} caso1 OK`);

    // Caso 2: idempotente.
    const r2 = await asegurarVigentePorAltaAplicada(tx, {
      afiliadoId: caso1.afiliadoId, afiliadoOrgId: caso1.relaciones[0], interno: 990001,
      org0: cat.Org0, org1: cat.Org1, org2: cat.Org2, org3: cat.Org3,
      fechaInicio: '2026-10-16', actor: 'ROLLBACK_ALTA_APLICADA',
    });
    assert.equal(r2.inserted, false);
    assert.equal(r2.motivo, 'YA_EXISTE');
    resultados.push(`${etiqueta} caso2 OK`);

    // Caso 3: dos organicas, solo se toca la aplicada.
    const otra = await categoriaDe(tx, '04', org1 === 'B2' ? '24' : 'B2');
    const caso3 = await crearAfiliadoConRelacion(tx, {
      orgs: [{ o0: org0, o1: org1, cat: cat.CategoriaPuestoOrgId }, { o0: '04', o1: org1 === 'B2' ? '24' : 'B2', cat: otra.CategoriaPuestoOrgId, activo: 0 }],
      interno: null,
    });
    await asegurarVigentePorAltaAplicada(tx, {
      afiliadoId: caso3.afiliadoId, afiliadoOrgId: caso3.relaciones[0], interno: 990002,
      org0: cat.Org0, org1: cat.Org1, org2: cat.Org2, org3: cat.Org3,
      fechaInicio: '2026-10-16', actor: 'ROLLBACK_ALTA_APLICADA',
    });
    const estado3 = await new sql.Request(tx).input('a', sql.Int, caso3.afiliadoId).query(`
      SELECT (SELECT COUNT(*) FROM afi.AfiliadoOrg WHERE afiliadoId=@a AND interno IS NOT NULL) conInterno,
             (SELECT COUNT(*) FROM afi.AfiliadoOrg WHERE afiliadoId=@a AND interno IS NULL) sinInterno,
             (SELECT COUNT(*) FROM afi.AfiliadoOrgVigente WHERE AfiliadoId=@a) vigentes;
    `);
    assert.equal(estado3.recordset[0].conInterno, 1);
    assert.equal(estado3.recordset[0].sinInterno, 1);
    assert.equal(estado3.recordset[0].vigentes, 1);
    resultados.push(`${etiqueta} caso3 OK`);

    // Caso 4: sin categoria -> interno si, vigente pendiente.
    const caso4 = await crearAfiliadoConRelacion(tx, { orgs: [{ o0: org0, o1: org1, cat: null }], interno: null });
    const r4 = await asegurarVigentePorAltaAplicada(tx, {
      afiliadoId: caso4.afiliadoId, afiliadoOrgId: caso4.relaciones[0], interno: 990003,
      org0: cat.Org0, org1: cat.Org1, org2: cat.Org2, org3: cat.Org3,
      fechaInicio: '2026-10-16', actor: 'ROLLBACK_ALTA_APLICADA',
    });
    assert.equal(r4.inserted, false);
    assert.equal(r4.motivo, 'SIN_CATEGORIA');
    const estado4 = await new sql.Request(tx).input('a', sql.Int, caso4.afiliadoId).query(`
      SELECT (SELECT interno FROM afi.Afiliado WHERE id=@a) internoAfiliado,
             (SELECT COUNT(*) FROM afi.AfiliadoOrgVigente WHERE AfiliadoId=@a) vigentes;
    `);
    assert.equal(estado4.recordset[0].internoAfiliado, 990003);
    assert.equal(estado4.recordset[0].vigentes, 0);
    resultados.push(`${etiqueta} caso4 OK`);

    // Caso 5: vigente activa incompatible -> error.
    const caso5 = await crearAfiliadoConRelacion(tx, { orgs: [{ o0: org0, o1: org1, cat: cat.CategoriaPuestoOrgId }], interno: null });
    // Vigente activa del MISMO interno pero de otro afiliado: incompatible.
    const otroAfiliado = await crearAfiliadoConRelacion(tx, { orgs: [{ o0: org0, o1: org1, cat: cat.CategoriaPuestoOrgId }], interno: null });
    await new sql.Request(tx)
      .input('a', sql.Int, otroAfiliado.afiliadoId)
      .input('cat', sql.BigInt, cat.CategoriaPuestoOrgId)
      .input('o0', sql.VarChar(30), cat.Org0)
      .input('o1', sql.VarChar(30), cat.Org1)
      .query(`
        INSERT INTO afi.AfiliadoOrgVigente (AfiliadoId, Interno, ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3, CategoriaPuestoOrgId, SueldoBrutoMensual, Porcentaje, Bc, Estado, FechaInicio, CreatedAt, CreatedBy)
        VALUES (@a, 990004, @o0, @o1, '01', '01', @cat, 25000, 70, 'B', 'ACTIVA', '2026-01-01', SYSUTCDATETIME(), 'ROLLBACK_ALTA_APLICADA');
      `);
    const r5 = await asegurarVigentePorAltaAplicada(tx, {
      afiliadoId: caso5.afiliadoId, afiliadoOrgId: caso5.relaciones[0], interno: 990004,
      org0: cat.Org0, org1: cat.Org1, org2: cat.Org2, org3: cat.Org3,
      fechaInicio: '2026-10-16', actor: 'ROLLBACK_ALTA_APLICADA',
    });
    assert.equal(r5.inserted, false);
    assert.equal(r5.motivo, 'INCOMPATIBLE');
    resultados.push(`${etiqueta} caso5 OK`);

    // Caso 8: alta con interno ya existente -> no duplica.
    const c8 = await crearAfiliadoConRelacion(tx, { orgs: [{ o0: org0, o1: org1, cat: cat.CategoriaPuestoOrgId }], interno: 990006 });
    const r8 = await asegurarVigentePorAltaAplicada(tx, {
      afiliadoId: c8.afiliadoId, afiliadoOrgId: c8.relaciones[0], interno: 990006,
      org0: cat.Org0, org1: cat.Org1, org2: cat.Org2, org3: cat.Org3,
      fechaInicio: '2026-10-16', actor: 'ROLLBACK_ALTA_APLICADA',
    });
    assert.equal(r8.inserted, true);
    const r8b = await asegurarVigentePorAltaAplicada(tx, {
      afiliadoId: c8.afiliadoId, afiliadoOrgId: c8.relaciones[0], interno: 990006,
      org0: cat.Org0, org1: cat.Org1, org2: cat.Org2, org3: cat.Org3,
      fechaInicio: '2026-10-16', actor: 'ROLLBACK_ALTA_APLICADA',
    });
    assert.equal(r8b.inserted, false);
    resultados.push(`${etiqueta} caso8 OK`);
  } finally {
    await tx.rollback().catch(() => {});
  }
}


// Caso 7: nada persistio en otra conexion.
const verificacion = await pool.request().query(`
  SELECT (SELECT COUNT(*) FROM afi.Afiliado WHERE curp LIKE '${curpBase.slice(0, 15)}%') afiliados,
         (SELECT COUNT(*) FROM afi.AfiliadoOrgVigente WHERE CreatedBy = 'ROLLBACK_ALTA_APLICADA') vigentes,
         (SELECT COUNT(*) FROM afi.AfiliadoOrgVigenteCategoriaHistorico h
            JOIN afi.AfiliadoOrgVigente v ON v.AfiliadoOrgVigenteId = h.AfiliadoOrgVigenteId
           WHERE v.CreatedBy = 'ROLLBACK_ALTA_APLICADA') historicos;
`);
const v = verificacion.recordset[0];
assert.equal(Number(v.afiliados), 0, 'no debe persistir afiliado sintetico');
assert.equal(Number(v.vigentes), 0, 'no debe persistir vigente sintetica');
assert.equal(Number(v.historicos), 0, 'no debe persistir historico sintetico');
resultados.push('caso7 OK: sin persistencia tras rollback');

console.log(resultados.join('\n'));
console.log('ALTA_APLICADA_VIGENTE_ROLLBACK_OK');
await closeDatabaseConnection();