/**
 * Diagnóstico de solo lectura: reconstruye la evidencia V5 de Calidad tal como
 * la lee el repositorio y ejecuta los chequeos semánticos uno por uno para
 * identificar cuál falla (el API los oculta tras QNA_APLICADA_INTEGRIDAD_INVALIDA).
 *
 *   npx tsx scripts/diagnostico-qna-aplicada-1826-1926.ts
 */
import mssql from 'mssql';

const SQL_DATABASE = 'SII-ISSSSPEA';
const FIREBIRD_DATABASE = '/db/db/dbQna1426.fdb';
process.env.SQLSERVER_DB = SQL_DATABASE;
process.env.FIREBIRD_DATABASE = FIREBIRD_DATABASE;
const { assertDatabaseEnvironment } = await import('../src/config/databaseEnvironments.js');
assertDatabaseEnvironment('CALIDAD', SQL_DATABASE, FIREBIRD_DATABASE);
const { connectDatabase, closeDatabaseConnection } = await import('../src/db/mssql.js');
const { calculateCanonicalHash, calculateQnaHash, validateQnaCandidate } = await import(
  '../src/modules/liquidacionQna/domain/services/LiquidacionQnaContracts.js');
const { fundProjection } = await import('../src/modules/liquidacionQna/domain/services/QnaOfficialSnapshotV5Factory.js');
const { validateAppliedQnaCandidate } = await import('../src/modules/liquidacionQna/domain/services/QnaAppliedIntegrity.js');

const TOTAL_COLUMNS: Record<string, string> = {
  cairA2: 'CAIRA2', fraA2: 'FRAA2', freA2: 'FREA2', fhA2: 'FHA2', fvA2: 'FVA2',
  faaA2: 'FAAA2', faeA2: 'FAEA2', fatA2: 'FATA2', faiA2: 'FAIA2',
  ahorroA2: 'AhorroA2', viviendaA2: 'ViviendaA2', prestacionesA2: 'PrestacionesA2',
  cairFondoA2: 'CAIRFondoA2', guarderiasA2: 'GuarderiasA2', transitorioA2: 'TransitorioA2',
  aguinaldoA2: 'AguinaldoA2', retencionPcpA2: 'RetencionPCPA2', retencionPmpA2: 'RetencionPMPA2',
  retencionHipA2: 'RetencionHIPA2', totalAportacionesA2: 'TotalAportacionesA2',
  totalRetencionesA2: 'TotalRetencionesA2', totalGeneralA2: 'TotalGeneralA2',
};

const nullable = (value: unknown) => (value === null || value === undefined ? null : String(value));
const str = (value: unknown) => String(value);
const num = (value: unknown) => Number(value);

function mapearEmpleado(row: Record<string, any>) {
  return {
    orden: num(row.Orden), empleadoClave: str(row.EmpleadoClave), empleadoClaveHash: str(row.EmpleadoClaveHash),
    interno: num(row.Interno), rfc: nullable(row.Rfc), nombre: str(row.Nombre), sourceScale: 6 as const,
    sueldoD6: str(row.SueldoD6), otrasPrestacionesD6: str(row.OtrasPrestacionesD6), quinqueniosD6: str(row.QuinqueniosD6),
    diasLaborados: str(row.DiasLaborados), diasOrigen: str(row.DiasOrigen), sueldoMensualD6: str(row.SueldoMensualD6),
    baseCotizacionSueldoD6: nullable(row.BaseCotizacionSueldoD6), quinqueniosMensualD6: str(row.QuinqueniosMensualD6),
    baseCotizacionQuinqueniosD6: nullable(row.BaseCotizacionQuinqueniosD6), cairD6: str(row.CairD6), cairFondoD6: str(row.CairFondoD6),
    fraD6: str(row.FraD6), freD6: str(row.FreD6), prestacionesD6: str(row.PrestacionesD6), fhD6: str(row.FhD6),
    fvD6: str(row.FvD6), viviendaD6: str(row.ViviendaD6), faaD6: str(row.FaaD6), faeD6: str(row.FaeD6),
    fatD6: str(row.FatD6), faiD6: str(row.FaiD6), guarderiasD6: str(row.GuarderiasD6), transitorioD6: str(row.TransitorioD6),
    aguinaldoD6: str(row.AguinaldoD6), retencionPcpD6: str(row.RetencionPcpD6), retencionPmpD6: str(row.RetencionPmpD6),
    retencionHipD6: str(row.RetencionHipD6), hashFila: str(row.HashFila),
  };
}

const pool = await connectDatabase();
try {
  for (const snapshotId of [5, 6]) {
    console.log(`\n=== SNAPSHOT ${snapshotId} ===`);
    const header = (await pool.request().input('id', mssql.BigInt, snapshotId).query(`
      SELECT s.*, v.EntidadId AS V2EntidadId, v.Anio AS V2Anio, v.Quincena AS V2Quincena,
        v.Organica0 AS V2Organica0, v.Organica1 AS V2Organica1, v.Organica2 AS V2Organica2, v.Organica3 AS V2Organica3,
        v.VersionEsquema AS V2VersionEsquema, v.Estado AS V2Estado, v.PrecisionPolicy AS V2PrecisionPolicy, v.Ambiente AS V2Ambiente,
        CONVERT(VARCHAR(30), v.NominaCargaId) AS V2NominaCargaId, CONVERT(VARCHAR(30), v.FormulaCalculoVersionId) AS V2FormulaCalculoVersionId
      FROM liquidacion.QnaSnapshot s JOIN aportaciones.SnapshotCalculoV2 v ON v.SnapshotId = s.SnapshotCalculoV2Id
      WHERE s.LiquidacionSnapshotId = @id;`)).recordset[0];

    const fuentes = (await pool.request().input('id', mssql.BigInt, snapshotId).query(
      `SELECT * FROM liquidacion.QnaSnapshotFuente WHERE LiquidacionSnapshotId=@id;`)).recordset;
    const totalRow = (await pool.request().input('id', mssql.BigInt, snapshotId).query(
      `SELECT t.Registros,
        CONVERT(VARCHAR(40),CAST(t.CAIRA2 AS DECIMAL(19,2))) AS cairA2,
        CONVERT(VARCHAR(40),CAST(t.FRAA2 AS DECIMAL(19,2))) AS fraA2,
        CONVERT(VARCHAR(40),CAST(t.FREA2 AS DECIMAL(19,2))) AS freA2,
        CONVERT(VARCHAR(40),CAST(t.FHA2 AS DECIMAL(19,2))) AS fhA2,
        CONVERT(VARCHAR(40),CAST(t.FVA2 AS DECIMAL(19,2))) AS fvA2,
        CONVERT(VARCHAR(40),CAST(t.FAAA2 AS DECIMAL(19,2))) AS faaA2,
        CONVERT(VARCHAR(40),CAST(t.FAEA2 AS DECIMAL(19,2))) AS faeA2,
        CONVERT(VARCHAR(40),CAST(t.FATA2 AS DECIMAL(19,2))) AS fatA2,
        CONVERT(VARCHAR(40),CAST(t.FAIA2 AS DECIMAL(19,2))) AS faiA2,
        CONVERT(VARCHAR(40),CAST(t.AhorroA2 AS DECIMAL(19,2))) AS ahorroA2,
        CONVERT(VARCHAR(40),CAST(t.ViviendaA2 AS DECIMAL(19,2))) AS viviendaA2,
        CONVERT(VARCHAR(40),CAST(t.PrestacionesA2 AS DECIMAL(19,2))) AS prestacionesA2,
        CONVERT(VARCHAR(40),CAST(t.CAIRFondoA2 AS DECIMAL(19,2))) AS cairFondoA2,
        CONVERT(VARCHAR(40),CAST(t.GuarderiasA2 AS DECIMAL(19,2))) AS guarderiasA2,
        CONVERT(VARCHAR(40),CAST(t.TransitorioA2 AS DECIMAL(19,2))) AS transitorioA2,
        CONVERT(VARCHAR(40),CAST(t.AguinaldoA2 AS DECIMAL(19,2))) AS aguinaldoA2,
        CONVERT(VARCHAR(40),CAST(t.RetencionPCPA2 AS DECIMAL(19,2))) AS retencionPcpA2,
        CONVERT(VARCHAR(40),CAST(t.RetencionPMPA2 AS DECIMAL(19,2))) AS retencionPmpA2,
        CONVERT(VARCHAR(40),CAST(t.RetencionHIPA2 AS DECIMAL(19,2))) AS retencionHipA2,
        CONVERT(VARCHAR(40),CAST(t.TotalAportacionesA2 AS DECIMAL(19,2))) AS totalAportacionesA2,
        CONVERT(VARCHAR(40),CAST(t.TotalRetencionesA2 AS DECIMAL(19,2))) AS totalRetencionesA2,
        CONVERT(VARCHAR(40),CAST(t.TotalGeneralA2 AS DECIMAL(19,2))) AS totalGeneralA2
      FROM liquidacion.QnaSnapshotTotal t WHERE t.LiquidacionSnapshotId=@id;`)).recordset[0];
    const auxiliares = (await pool.request().input('id', mssql.BigInt, snapshotId).query(
      `SELECT d.Dominio,d.Orden,d.ClaveFilaHash,d.SourceScale,CONVERT(VARCHAR(40),CAST(d.ImporteOficialD6 AS DECIMAL(19,6))) ImporteOficialD6,
              d.PayloadCanonico,d.HashFila,d.EmpleadoClave,d.Rfc,d.Nombre,d.PayloadVersion
       FROM liquidacion.QnaSnapshotFuenteDetalle d WHERE d.LiquidacionSnapshotId=@id;`)).recordset;
    const empleadosRows = (await pool.request().input('id', mssql.BigInt, snapshotId).query(
      `SELECT d.Orden,d.EmpleadoClave,d.EmpleadoClaveHash,d.Interno,d.Rfc,d.Nombre,d.SourceScale,d.DiasOrigen,d.HashFila,
        CONVERT(VARCHAR(40),CAST(d.DiasLaborados AS DECIMAL(5,2))) DiasLaborados,
        CONVERT(VARCHAR(40),CAST(d.SueldoD6 AS DECIMAL(19,6))) SueldoD6,CONVERT(VARCHAR(40),CAST(d.OtrasPrestacionesD6 AS DECIMAL(19,6))) OtrasPrestacionesD6,
        CONVERT(VARCHAR(40),CAST(d.QuinqueniosD6 AS DECIMAL(19,6))) QuinqueniosD6,CONVERT(VARCHAR(40),CAST(d.SueldoMensualD6 AS DECIMAL(19,6))) SueldoMensualD6,
        CONVERT(VARCHAR(40),CAST(d.BaseCotizacionSueldoD6 AS DECIMAL(19,6))) BaseCotizacionSueldoD6,CONVERT(VARCHAR(40),CAST(d.QuinqueniosMensualD6 AS DECIMAL(19,6))) QuinqueniosMensualD6,
        CONVERT(VARCHAR(40),CAST(d.BaseCotizacionQuinqueniosD6 AS DECIMAL(19,6))) BaseCotizacionQuinqueniosD6,
        CONVERT(VARCHAR(40),CAST(d.CAIRD6 AS DECIMAL(19,6))) CairD6,CONVERT(VARCHAR(40),CAST(d.CAIRFondoD6 AS DECIMAL(19,6))) CairFondoD6,
        CONVERT(VARCHAR(40),CAST(d.FRAD6 AS DECIMAL(19,6))) FraD6,CONVERT(VARCHAR(40),CAST(d.FRED6 AS DECIMAL(19,6))) FreD6,
        CONVERT(VARCHAR(40),CAST(d.PrestacionesD6 AS DECIMAL(19,6))) PrestacionesD6,CONVERT(VARCHAR(40),CAST(d.FHD6 AS DECIMAL(19,6))) FhD6,
        CONVERT(VARCHAR(40),CAST(d.FVD6 AS DECIMAL(19,6))) FvD6,CONVERT(VARCHAR(40),CAST(d.ViviendaD6 AS DECIMAL(19,6))) ViviendaD6,
        CONVERT(VARCHAR(40),CAST(d.FAAD6 AS DECIMAL(19,6))) FaaD6,CONVERT(VARCHAR(40),CAST(d.FAED6 AS DECIMAL(19,6))) FaeD6,
        CONVERT(VARCHAR(40),CAST(d.FATD6 AS DECIMAL(19,6))) FatD6,CONVERT(VARCHAR(40),CAST(d.FAID6 AS DECIMAL(19,6))) FaiD6,
        CONVERT(VARCHAR(40),CAST(d.GuarderiasD6 AS DECIMAL(19,6))) GuarderiasD6,CONVERT(VARCHAR(40),CAST(d.TransitorioD6 AS DECIMAL(19,6))) TransitorioD6,
        CONVERT(VARCHAR(40),CAST(d.AguinaldoD6 AS DECIMAL(19,6))) AguinaldoD6,CONVERT(VARCHAR(40),CAST(d.RetencionPCPD6 AS DECIMAL(19,6))) RetencionPcpD6,
        CONVERT(VARCHAR(40),CAST(d.RetencionPMPD6 AS DECIMAL(19,6))) RetencionPmpD6,CONVERT(VARCHAR(40),CAST(d.RetencionHIPD6 AS DECIMAL(19,6))) RetencionHipD6
       FROM liquidacion.QnaSnapshotDetalle d WHERE d.LiquidacionSnapshotId=@id ORDER BY d.Orden;`)).recordset;

    const sources = fuentes.map((row) => ({
      dominio: row.Dominio, tipoFuente: row.TipoFuente, estado: row.Estado, requerida: Boolean(row.Requerida),
      identificadorFuente: String(row.IdentificadorFuente), hashFuente: row.HashFuente === null ? null : String(row.HashFuente),
      sourceScale: Number(row.SourceScale), registros: Number(row.Registros), notApplicableAprobado: Boolean(row.NotApplicableAprobado),
      aprobadoPor: row.AprobadoPor === null ? null : String(row.AprobadoPor), evidencia: row.Evidencia === null ? null : String(row.Evidencia),
      errorCode: row.ErrorCode === null ? null : String(row.ErrorCode),
    }));
    const details = auxiliares.map((row) => ({
      dominio: row.Dominio, orden: Number(row.Orden), claveFilaHash: String(row.ClaveFilaHash), sourceScale: Number(row.SourceScale),
      importeOficialD6: String(row.ImporteOficialD6), payloadCanonico: JSON.parse(String(row.PayloadCanonico)),
      hashFila: String(row.HashFila), empleadoClave: String(row.EmpleadoClave), rfc: row.Rfc === null ? null : String(row.Rfc),
      nombre: String(row.Nombre), payloadVersion: 1 as const,
    }));
    const totals: Record<string, unknown> = { registros: Number(totalRow.Registros) };
    for (const key of Object.keys(TOTAL_COLUMNS)) totals[key] = String(totalRow[key]);
    const empleados = empleadosRows.map(mapearEmpleado);

    const persisted: any = {
      entidadId: num(header.EntidadId), anio: num(header.Anio), quincena: num(header.Quincena),
      organica0: String(header.Organica0), organica1: String(header.Organica1), organica2: String(header.Organica2), organica3: String(header.Organica3),
      ambiente: header.Ambiente, snapshotCalculoV2Id: String(header.SnapshotCalculoV2Id),
      nominaCargaId: header.NominaCargaId == null ? null : String(header.NominaCargaId),
      formulaCalculoVersionId: String(header.FormulaCalculoVersionId),
      fuentes: sources, totales: totals, detalles: details,
      usuarioId: header.UsuarioId === null ? null : String(header.UsuarioId), versionEsquema: 5, detallesEmpleado: empleados,
    };

    try {
      const v = validateQnaCandidate(persisted, { retentionProvenanceMode: 'PERSISTED_HISTORICAL' });
      console.log('[validateQnaCandidate] OK hash=', v.hashContenido);
      console.log('[hash esperado]', String(header.HashContenido), 'coincide=', v.hashContenido === String(header.HashContenido));
    } catch (e: any) {
      console.log('[validateQnaCandidate] FALLA code=', e?.code ?? 'N/A', 'mensaje=', e?.message ?? String(e));
    }

    try {
      validateAppliedQnaCandidate(persisted, String(header.HashContenido));
      console.log('[validateAppliedQnaCandidate] OK');
    } catch (e: any) {
      console.log('[validateAppliedQnaCandidate] FALLA code=', e?.code ?? 'N/A', 'mensaje=', e?.message ?? String(e));
    }

    for (const dominio of ['AHORRO', 'VIVIENDA', 'PRESTACIONES', 'CAIR'] as const) {
      const filasDom = empleados.map((d) => [d.empleadoClaveHash, calculateCanonicalHash(fundProjection(dominio, d as any))]);
      const esperado = calculateCanonicalHash(filasDom);
      const fuente = sources.find((s) => s.dominio === dominio);
      console.log(`[hash fondo ${dominio}] coincide=`, fuente?.hashFuente === esperado);
    }

    console.log('[nomina] snapshot=', header.NominaCargaId, 'v2=', header.V2NominaCargaId,
      'formula=', header.FormulaCalculoVersionId, 'v2=', header.V2FormulaCalculoVersionId,
      'precision=', header.PrecisionPolicy, 'v2=', header.V2PrecisionPolicy, 'ambiente=', header.Ambiente, 'v2=', header.V2Ambiente);
  }
} finally {
  await closeDatabaseConnection();
}
