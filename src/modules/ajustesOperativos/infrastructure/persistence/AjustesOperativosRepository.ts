import { createHash, randomUUID } from 'node:crypto';
import sql from 'mssql';
import { getPool } from '../../../../db/mssql.js';
import { reactivarVigentePorReversion } from '../../../afiliado/infrastructure/services/AfiliadoOrgVigenteLifecycleService.js';
import type { AjustesEstado, BajaCandidato } from '../../domain/ajustesOperativos.types.js';
import {
  ajusteFirebirdPendiente,
  bajaAmbigua,
  bajaNoElegible,
  bajaNoEncontrada,
  ejecucionDeshabilitada,
  hashPreviewInvalido,
  idempotenciaDuplicada
} from '../../domain/errors.js';

export interface AjustesScope {
  entidadId: number;
  org0: string;
  org1: string;
  org2: string;
  org3: string;
}

export interface BuscarBajasCriteria extends AjustesScope {
  movimientoId?: number;
  afiliadoId?: number;
  interno?: number;
  rfc?: string;
}

export interface RevertirBajaParams {
  scope: AjustesScope;
  movimientoId: number;
  periodo?: string;
  motivo: string;
  ticket: string;
  actor: string;
  idempotencyKey: string;
  evidenciaHash: string;
  ipAddress?: string;
  userAgent?: string;
  firebirdPreconfirmado?: {
    destino: 'AFILIADOS';
    detalle: string;
  };
}

const ESTADOS_LIBERAN = `'FIREBIRD_CONFIRMADO','REVISA_RECONCILIADA','COMPLETADA','CANCELADA','FALLIDA'`;

function mask(value: string | null | undefined, visible: number, suffix: string): string | null {
  const clean = String(value ?? '').trim();
  if (!clean) return null;
  if (clean.length <= visible) return clean;
  return `${clean.slice(0, visible)}${suffix}`;
}

function nombreEnmascarado(row: Record<string, unknown>): string {
  const partes = [row.nombre, row.apellidoPaterno, row.apellidoMaterno]
    .map((parte) => mask(parte == null ? null : String(parte), 2, '***'))
    .filter(Boolean);
  return partes.join(' ');
}

function periodoDe(anio: number, quincena: number): string {
  return `${String(quincena).padStart(2, '0')}${String(anio).slice(-2)}`;
}

export class AjustesOperativosRepository {
  async buscarBajas(criteria: BuscarBajasCriteria): Promise<BajaCandidato[]> {
    const filtros: string[] = [
      `ao.claveOrganica0=@Org0`, `ao.claveOrganica1=@Org1`,
      `ao.claveOrganica2=@Org2`, `ao.claveOrganica3=@Org3`,
      `a.estatus=1`, `m.tipoMovimientoId=2`, `m.estatus='A'`,
      `a.numValidacion=7`
    ];
    const request = (await getPool()).request()
      .input('Org0', sql.VarChar(30), criteria.org0)
      .input('Org1', sql.VarChar(30), criteria.org1)
      .input('Org2', sql.VarChar(30), criteria.org2)
      .input('Org3', sql.VarChar(30), criteria.org3);
    if (criteria.movimientoId != null) { filtros.push('m.id=@MovimientoId'); request.input('MovimientoId', sql.Int, criteria.movimientoId); }
    if (criteria.afiliadoId != null) { filtros.push('a.id=@AfiliadoId'); request.input('AfiliadoId', sql.Int, criteria.afiliadoId); }
    if (criteria.interno != null) { filtros.push('a.interno=@Interno'); request.input('Interno', sql.Int, criteria.interno); }
    if (criteria.rfc) { filtros.push('UPPER(LTRIM(RTRIM(a.rfc)))=UPPER(@Rfc)'); request.input('Rfc', sql.VarChar(13), criteria.rfc.trim()); }

    const result = await request.query(`
      SELECT a.id AfiliadoId,a.folio,a.nombre,a.apellidoPaterno,a.apellidoMaterno,a.rfc,a.curp,a.interno,a.noEmpleado,
        a.quincenaAplicacion,a.anioAplicacion,a.numValidacion,a.afiliadosComplete,
        ao.id AfiliadoOrgId,ao.claveOrganica0,ao.claveOrganica1,ao.claveOrganica2,ao.claveOrganica3,
        m.id MovimientoId,m.tipoMovimientoId,m.estatus MovimientoEstatus,m.fechaMovimiento,m.motivoBajaId,m.observaciones,
        op.OperacionUuid,opEst.EstadoActual OperacionEstado
      FROM afi.Movimiento m
      JOIN afi.Afiliado a ON a.id=m.afiliadoId
      JOIN afi.AfiliadoOrg ao ON ao.afiliadoId=a.id
      LEFT JOIN ajustes.Operacion op ON op.MovimientoId=m.id
      LEFT JOIN ajustes.vOperacionEstado opEst ON opEst.OperacionId=op.OperacionId
      WHERE ${filtros.join(' AND ')}
      ORDER BY m.id;
    `);
    return result.recordset.map((row: any) => ({
      afiliadoId: Number(row.AfiliadoId),
      folio: row.folio == null ? null : Number(row.folio),
      nombreCompletoEnmascarado: nombreEnmascarado(row),
      interno: Number(row.interno),
      noEmpleado: row.noEmpleado == null ? null : String(row.noEmpleado),
      rfcEnmascarado: mask(row.rfc, 4, '***'),
      curpEnmascarado: mask(row.curp, 4, '***'),
      quincenaAplicacion: Number(row.quincenaAplicacion),
      anioAplicacion: Number(row.anioAplicacion),
      periodo: periodoDe(Number(row.anioAplicacion), Number(row.quincenaAplicacion)),
      numValidacion: Number(row.numValidacion),
      afiliadosComplete: Number(row.afiliadosComplete),
      afiliadoOrgId: Number(row.AfiliadoOrgId),
      organica0: String(row.claveOrganica0).trim(),
      organica1: String(row.claveOrganica1).trim(),
      organica2: String(row.claveOrganica2).trim(),
      organica3: String(row.claveOrganica3).trim(),
      movimientoId: Number(row.MovimientoId),
      tipoMovimientoId: Number(row.tipoMovimientoId),
      movimientoEstatus: String(row.MovimientoEstatus).trim(),
      fechaMovimiento: row.fechaMovimiento ? new Date(row.fechaMovimiento).toISOString() : null,
      motivoBajaId: row.motivoBajaId == null ? null : Number(row.motivoBajaId),
      observaciones: row.observaciones == null ? null : String(row.observaciones),
      operacionUuid: row.OperacionUuid == null ? null : String(row.OperacionUuid),
      operacionEstado: row.OperacionEstado == null ? null : String(row.OperacionEstado)
    }));
  }

  async cargarEstadoPreview(transaction: sql.Transaction, scope: AjustesScope, movimientoId: number): Promise<Record<string, any>> {
    const request = new sql.Request(transaction)
      .input('MovimientoId', sql.Int, movimientoId)
      .input('Org0', sql.VarChar(30), scope.org0)
      .input('Org1', sql.VarChar(30), scope.org1)
      .input('Org2', sql.VarChar(30), scope.org2)
      .input('Org3', sql.VarChar(30), scope.org3);

    const result = await request.query(`
      SELECT a.id AfiliadoId,a.folio,a.nombre,a.apellidoPaterno,a.apellidoMaterno,a.rfc,a.curp,a.interno,a.noEmpleado,
        a.quincenaAplicacion,a.anioAplicacion,a.numValidacion,a.afiliadosComplete,a.estatus AfiliadoEstatus,
        ao.id AfiliadoOrgId,ao.activo AfiliadoOrgActivo,ao.fechaMovAlt,
        m.id MovimientoId,m.quincenaId,m.tipoMovimientoId,m.fechaMovimiento,m.estatus MovimientoEstatus,m.motivoBajaId,
        op.OperacionUuid,opEst.EstadoActual OperacionEstado
      FROM afi.Movimiento m
      JOIN afi.Afiliado a ON a.id=m.afiliadoId
      JOIN afi.AfiliadoOrg ao ON ao.afiliadoId=a.id
        AND ao.claveOrganica0=@Org0 AND ao.claveOrganica1=@Org1 AND ao.claveOrganica2=@Org2 AND ao.claveOrganica3=@Org3
      LEFT JOIN ajustes.Operacion op ON op.MovimientoId=m.id
      LEFT JOIN ajustes.vOperacionEstado opEst ON opEst.OperacionId=op.OperacionId
      WHERE m.id=@MovimientoId;

      SELECT TOP (1) d.*,c.TipoCarga,c.EsVigente,c.Estatus CargaEstatus,c.Id CargaIdReal,
        (SELECT COUNT(*) FROM dbo.NominaAplicacionQnalDetalle t WHERE t.CargaId=c.Id) CargaDetalles,
        (SELECT COUNT(*) FROM dbo.NominaAplicacionQnalDetalleHistorial h WHERE h.CargaId=c.Id OR h.CargaReemplazoId=c.Id) CargaHistoricos,
        (SELECT COUNT(*) FROM dbo.NominaAplicacionQnalSincronizacion s WHERE s.CargaId=c.Id) CargaSincronizaciones,
        (SELECT COUNT(*) FROM liquidacion.QnaSnapshot sn WHERE sn.NominaCargaId=c.Id) CargaSnapshots
      FROM dbo.NominaAplicacionQnalDetalle d
      JOIN dbo.NominaAplicacionQnalCarga c ON c.Id=d.CargaId
      JOIN afi.Afiliado a ON a.id=(SELECT TOP (1) afiliadoId FROM afi.Movimiento WHERE id=@MovimientoId)
      WHERE c.TipoCarga='MOVIMIENTO'
        AND d.EntidadId=1 AND d.Anio=a.anioAplicacion AND d.Quincena=a.quincenaAplicacion
        AND d.Organica0=@Org0 AND d.Organica1=@Org1 AND d.Organica2=@Org2 AND d.Organica3=@Org3
        AND UPPER(LTRIM(RTRIM(d.RFC)))=UPPER(LTRIM(RTRIM(a.rfc)))
      ORDER BY d.Id DESC;

      SELECT TOP (1) b.*,opEst.EstadoActual OperacionEstado
      FROM afec.BitacoraAfectacionOrg b
      JOIN afi.Afiliado a ON a.id=(SELECT TOP (1) afiliadoId FROM afi.Movimiento WHERE id=@MovimientoId)
      LEFT JOIN ajustes.Operacion op ON op.AfectacionId=b.AfectacionId
      LEFT JOIN ajustes.vOperacionEstado opEst ON opEst.OperacionId=op.OperacionId
      WHERE b.Entidad='AFILIADOS' AND b.Anio=a.anioAplicacion AND b.Quincena=a.quincenaAplicacion
        AND b.Org0=@Org0 AND b.Org1=@Org1 AND b.Org2=@Org2 AND b.Org3=@Org3
      ORDER BY b.AfectacionId DESC;

      SELECT COUNT(*) SnapshotsOficiales
      FROM liquidacion.QnaSnapshotOficialActual o
      JOIN liquidacion.QnaProceso p ON p.QnaProcesoId=o.QnaProcesoId
      JOIN afi.Afiliado a ON a.id=(SELECT TOP (1) afiliadoId FROM afi.Movimiento WHERE id=@MovimientoId)
      WHERE p.EntidadId=1 AND p.Anio=a.anioAplicacion AND p.Quincena=a.quincenaAplicacion
        AND p.Organica0=@Org0 AND p.Organica1=@Org1 AND p.Organica2=@Org2 AND p.Organica3=@Org3;

      SELECT COUNT(*) ProcesosQna
      FROM liquidacion.QnaProceso p
      JOIN afi.Afiliado a ON a.id=(SELECT TOP (1) afiliadoId FROM afi.Movimiento WHERE id=@MovimientoId)
      WHERE p.EntidadId=1 AND p.Anio=a.anioAplicacion AND p.Quincena=a.quincenaAplicacion
        AND p.Organica0=@Org0 AND p.Organica1=@Org1 AND p.Organica2=@Org2 AND p.Organica3=@Org3;
    `);

    const sets = result.recordsets as any[][];
    const [movimientoRows, nominaRows, bitacoraRows, snapshotRows, procesoRows] = sets;
    const movimiento = movimientoRows[0];
    if (!movimiento) throw bajaNoEncontrada();
    if (movimientoRows.length > 1) throw bajaAmbigua();

    const periodo = periodoDe(Number(movimiento.anioAplicacion), Number(movimiento.quincenaAplicacion));
    const nomina = nominaRows[0] ?? null;
    const bitacora = bitacoraRows[0] ?? null;

    return {
      movimiento: {
        movimientoId: Number(movimiento.MovimientoId),
        afiliadoId: Number(movimiento.AfiliadoId),
        afiliadoOrgId: Number(movimiento.AfiliadoOrgId),
        interno: Number(movimiento.interno),
        rfc: String(movimiento.rfc).trim(),
        nombreCompletoEnmascarado: nombreEnmascarado(movimiento),
        folio: movimiento.folio == null ? null : Number(movimiento.folio),
        quincenaAplicacion: Number(movimiento.quincenaAplicacion),
        anioAplicacion: Number(movimiento.anioAplicacion),
        periodo,
        numValidacion: Number(movimiento.numValidacion),
        afiliadosComplete: Number(movimiento.afiliadosComplete),
        afiliadoEstatus: Number(movimiento.AfiliadoEstatus),
        afiliadoOrgActivo: Boolean(movimiento.AfiliadoOrgActivo),
        tipoMovimientoId: Number(movimiento.tipoMovimientoId),
        movimientoEstatus: String(movimiento.MovimientoEstatus).trim(),
        fechaMovimiento: movimiento.fechaMovimiento ? new Date(movimiento.fechaMovimiento).toISOString() : null,
        motivoBajaId: movimiento.motivoBajaId == null ? null : Number(movimiento.motivoBajaId),
        quincenaId: movimiento.quincenaId == null ? null : String(movimiento.quincenaId).trim()
      },
      nomina: nomina ? {
        detalleId: Number(nomina.Id),
        cargaId: Number(nomina.CargaIdReal),
        movimiento: String(nomina.Movimiento).trim(),
        fechaMovimiento: nomina.FechaMovimiento ? new Date(nomina.FechaMovimiento).toISOString() : null,
        diasLaborados: nomina.DiasLaborados == null ? null : Number(nomina.DiasLaborados),
        tipoCarga: String(nomina.TipoCarga).trim(),
        esVigente: Boolean(nomina.EsVigente),
        cargaEstatus: String(nomina.CargaEstatus).trim(),
        cargaDetalles: Number(nomina.CargaDetalles),
        cargaHistoricos: Number(nomina.CargaHistoricos),
        cargaSincronizaciones: Number(nomina.CargaSincronizaciones),
        cargaSnapshots: Number(nomina.CargaSnapshots),
        lineaOriginal: nomina.LineaOriginal == null ? null : String(nomina.LineaOriginal)
      } : null,
      bitacora: bitacora ? {
        afectacionId: Number(bitacora.AfectacionId),
        accion: String(bitacora.Accion).trim(),
        resultado: String(bitacora.Resultado).trim(),
        finalizada: Boolean(bitacora.AplicacionMovimientosFinalizada),
        total: bitacora.AplicacionMovimientosTotal == null ? null : Number(bitacora.AplicacionMovimientosTotal),
        aplicados: bitacora.AplicacionMovimientosAplicados == null ? null : Number(bitacora.AplicacionMovimientosAplicados),
        cancelados: bitacora.AplicacionMovimientosCancelados == null ? null : Number(bitacora.AplicacionMovimientosCancelados),
        ajustePrevio: bitacora.OperacionEstado == null ? null : String(bitacora.OperacionEstado)
      } : null,
      snapshotsOficiales: Number(snapshotRows[0]?.SnapshotsOficiales ?? 0),
      procesosQna: Number(procesoRows[0]?.ProcesosQna ?? 0),
      operacionPrevia: movimiento.OperacionUuid == null ? null : {
        uuid: String(movimiento.OperacionUuid),
        estado: movimiento.OperacionEstado == null ? null : String(movimiento.OperacionEstado)
      }
    };
  }

  static validarEstadoParaReversion(estado: Record<string, any>): void {
    const mov = estado.movimiento;
    if (mov.tipoMovimientoId !== 2) throw bajaNoElegible('el movimiento no es una baja permanente');
    if (mov.movimientoEstatus !== 'A') throw bajaNoElegible('el movimiento no esta activo');
    if (mov.numValidacion !== 7) throw bajaNoElegible(`el afiliado no esta en estado 7 (actual ${mov.numValidacion})`);
    if (mov.afiliadosComplete !== 1) throw bajaNoElegible('afiliadosComplete no es 1');
    if (mov.afiliadoEstatus !== 1) throw bajaNoElegible('el afiliado no esta activo');
    if (estado.operacionPrevia) throw idempotenciaDuplicada(estado.operacionPrevia.uuid, estado.operacionPrevia.estado ?? 'desconocido');
    if (!estado.nomina) throw bajaNoElegible('no se encontro el detalle de nomina sintetico');
    const nomina = estado.nomina;
    if (nomina.movimiento !== 'BA') throw bajaNoElegible('el detalle de nomina no es BA');
    if (nomina.cargaDetalles !== 1) throw bajaNoElegible(`la carga sintetica tiene ${nomina.cargaDetalles} detalles`);
    if (nomina.cargaHistoricos > 0) throw bajaNoElegible('la carga sintetica tiene historicos');
    if (nomina.cargaSincronizaciones > 0) throw bajaNoElegible('la carga sintetica tiene sincronizaciones');
    if (nomina.cargaSnapshots > 0) throw bajaNoElegible('la carga sintetica esta referenciada por snapshots');
    if (!estado.bitacora) throw bajaNoElegible('no se encontro la bitacora de afectacion');
    const bitacora = estado.bitacora;
    if (!bitacora.finalizada) throw bajaNoElegible('la aplicacion de movimientos no esta finalizada');
    if ((bitacora.aplicados ?? 0) < 1) throw bajaNoElegible('la bitacora no registra aplicados');
    if (bitacora.ajustePrevio) throw idempotenciaDuplicada('bitacora', bitacora.ajustePrevio);
    if (estado.snapshotsOficiales > 0) throw bajaNoElegible('el periodo ya tiene snapshot oficial seleccionado');
    if (estado.procesosQna > 0) throw bajaNoElegible('el periodo ya tiene proceso QNA');
  }

  static calcularEvidenciaHash(estado: Record<string, any>): string {
    const canonico = JSON.stringify({ estado, acciones: ACCIONES_PROPUESTAS });
    return createHash('sha256').update(canonico).digest('hex').toUpperCase();
  }

  static accionesPropuestas(): Record<string, string[]> {
    return ACCIONES_PROPUESTAS;
  }

  async obtenerOperacion(uuid: string): Promise<Record<string, any> | null> {
    const result = await (await getPool()).request()
      .input('Uuid', sql.UniqueIdentifier, uuid)
      .query(`
        SELECT o.*,opEst.EstadoActual,opEst.EstadoActualEn
        FROM ajustes.Operacion o
        JOIN ajustes.vOperacionEstado opEst ON opEst.OperacionId=o.OperacionId
        WHERE o.OperacionUuid=@Uuid;

        SELECT e.OperacionEventoId,e.TipoEvento,e.Detalle,e.EvidenciaHash,e.Actor,e.FechaCreacion
        FROM ajustes.OperacionEvento e
        JOIN ajustes.Operacion o ON o.OperacionId=e.OperacionId
        WHERE o.OperacionUuid=@Uuid
        ORDER BY e.FechaCreacion,e.OperacionEventoId;
      `);
    const sets = result.recordsets as any[][];
    const header = sets[0][0];
    if (!header) return null;
    return {
      operacion: {
        operacionUuid: String(header.OperacionUuid),
        idempotencyKey: String(header.IdempotencyKey),
        tipoOperacion: String(header.TipoOperacion).trim(),
        ambiente: String(header.Ambiente).trim(),
        baseSql: String(header.BaseSql).trim(),
        firebirdDestinoEsperado: String(header.FirebirdDestinoEsperado).trim(),
        entidadId: Number(header.EntidadId),
        periodo: String(header.Periodo).trim(),
        organica: [header.Organica0, header.Organica1, header.Organica2, header.Organica3].map((v) => String(v).trim()).join('/'),
        afiliadoId: Number(header.AfiliadoId),
        movimientoId: Number(header.MovimientoId),
        nominaDetalleId: header.NominaDetalleId == null ? null : Number(header.NominaDetalleId),
        nominaCargaId: header.NominaCargaId == null ? null : Number(header.NominaCargaId),
        afectacionId: header.AfectacionId == null ? null : Number(header.AfectacionId),
        motivo: String(header.Motivo).trim(),
        ticket: String(header.Ticket).trim(),
        actor: String(header.Actor).trim(),
        evidenciaHash: String(header.EvidenciaHash).trim(),
        estadoActual: String(header.EstadoActual).trim(),
        estadoActualEn: header.EstadoActualEn ? new Date(header.EstadoActualEn).toISOString() : null,
        fechaCreacion: new Date(header.FechaCreacion).toISOString()
      },
      eventos: sets[1].map((row: any) => ({
        tipoEvento: String(row.TipoEvento).trim(),
        detalle: row.Detalle == null ? null : String(row.Detalle),
        evidenciaHash: row.EvidenciaHash == null ? null : String(row.EvidenciaHash).trim(),
        actor: String(row.Actor).trim(),
        fechaCreacion: new Date(row.FechaCreacion).toISOString()
      }))
    };
  }

  async revertirBajaSql(params: RevertirBajaParams): Promise<Record<string, any>> {
    if (String(process.env.AJUSTES_OPERATIVOS_EXECUTE_ENABLED ?? 'false').trim().toLowerCase() !== 'true') {
      throw ejecucionDeshabilitada();
    }
    const pool = await getPool();
    const transaction = new sql.Transaction(pool);
    try {
      await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      const dbCheck = await new sql.Request(transaction).query('SELECT DB_NAME() AS Nombre');
      const baseEsperada = String(process.env.SQLSERVER_DB ?? '').trim();
      if (String(dbCheck.recordset[0]?.Nombre).trim() !== baseEsperada) {
        throw bajaNoElegible(`la base destino ${dbCheck.recordset[0]?.Nombre} no es la esperada`);
      }

      const scope: AjustesScope = { ...params.scope, entidadId: 1 };
      const lockResource = `BICSN:AJUSTE:BAJA:${scope.org0}:${scope.org1}:${scope.org2}:${scope.org3}:${params.movimientoId}`;
      const lock = await new sql.Request(transaction)
        .input('Resource', sql.NVarChar(255), lockResource)
        .query(`DECLARE @Result INT;
          EXEC @Result=sys.sp_getapplock @Resource=@Resource,@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=15000;
          SELECT @Result AS Resultado;`);
      if (Number(lock.recordset[0]?.Resultado) < 0) {
        throw new (await import('../../domain/errors.js')).AjustesDomainError('El ambito del ajuste esta ocupado por otra operacion.', 'AJUSTE_AMBITO_OCUPADO', 409);
      }

      const estado = await this.cargarEstadoPreview(transaction, scope, params.movimientoId);
      AjustesOperativosRepository.validarEstadoParaReversion(estado);
      const hashActual = AjustesOperativosRepository.calcularEvidenciaHash(estado);
      if (hashActual !== params.evidenciaHash) throw hashPreviewInvalido();

      const operacionUuid = randomUUID();
      const mov = estado.movimiento;
      const nomina = estado.nomina;
      const bitacora = estado.bitacora;

      const headerResult = await new sql.Request(transaction)
        .input('Uuid', sql.UniqueIdentifier, operacionUuid)
        .input('IdempotencyKey', sql.NVarChar(100), params.idempotencyKey)
        .input('Ambiente', sql.VarChar(20), 'PRODUCCION')
        .input('BaseSql', sql.NVarChar(128), baseEsperada)
        .input('FirebirdDestinoEsperado', sql.NVarChar(255), '10.20.1.8:3050:Afiliados')
        .input('EntidadId', sql.Int, 1)
        .input('Anio', sql.SmallInt, mov.anioAplicacion)
        .input('Quincena', sql.TinyInt, mov.quincenaAplicacion)
        .input('Periodo', sql.Char(4), mov.periodo)
        .input('Org0', sql.Char(2), scope.org0).input('Org1', sql.Char(2), scope.org1)
        .input('Org2', sql.Char(2), scope.org2).input('Org3', sql.Char(2), scope.org3)
        .input('AfiliadoId', sql.Int, mov.afiliadoId)
        .input('AfiliadoOrgId', sql.Int, mov.afiliadoOrgId)
        .input('MovimientoId', sql.Int, mov.movimientoId)
        .input('NominaDetalleId', sql.BigInt, nomina.detalleId)
        .input('NominaCargaId', sql.BigInt, nomina.cargaId)
        .input('AfectacionId', sql.BigInt, bitacora.afectacionId)
        .input('Motivo', sql.NVarChar(500), params.motivo)
        .input('Ticket', sql.NVarChar(100), params.ticket)
        .input('Actor', sql.NVarChar(100), params.actor)
        .input('EstadoPrevioJson', sql.NVarChar(sql.MAX), JSON.stringify(estado))
        .input('Hash', sql.Char(64), hashActual)
        .query(`
          INSERT INTO ajustes.Operacion(OperacionUuid,IdempotencyKey,TipoOperacion,Ambiente,BaseSql,FirebirdDestinoEsperado,
            EntidadId,Anio,Quincena,Periodo,Organica0,Organica1,Organica2,Organica3,AfiliadoId,AfiliadoOrgId,MovimientoId,
            NominaDetalleId,NominaCargaId,AfectacionId,Motivo,Ticket,Actor,EstadoPrevioJson,EvidenciaHash)
          OUTPUT INSERTED.OperacionId
          VALUES(@Uuid,@IdempotencyKey,'REVERSION_BAJA',@Ambiente,@BaseSql,@FirebirdDestinoEsperado,
            @EntidadId,@Anio,@Quincena,@Periodo,@Org0,@Org1,@Org2,@Org3,@AfiliadoId,@AfiliadoOrgId,@MovimientoId,
            @NominaDetalleId,@NominaCargaId,@AfectacionId,@Motivo,@Ticket,@Actor,@EstadoPrevioJson,@Hash);
        `);
      const operacionId = Number(headerResult.recordset[0].OperacionId);

      await this.insertarEvento(transaction, operacionId, 'CREADA', 'Expediente de reversion de baja creado', JSON.stringify({ hash: hashActual }), hashActual, params.actor);

      const afiliadoUpdate = await new sql.Request(transaction)
        .input('AfiliadoId', sql.Int, mov.afiliadoId)
        .input('Motivo', sql.NVarChar(500), `Ajuste operativo ${operacionUuid}: ${params.motivo}`)
        .input('Observaciones', sql.NVarChar(1000), `Ticket ${params.ticket}`)
        .input('Usuario', sql.NVarChar(50), params.actor)
        .input('IpAddress', sql.NVarChar(45), params.ipAddress ?? null)
        .input('UserAgent', sql.NVarChar(500), params.userAgent ?? null)
        .query(`
          UPDATE afi.Afiliado SET numValidacion=6, afiliadosComplete=0, updatedAt=SYSUTCDATETIME()
          OUTPUT DELETED.numValidacion AS Anterior, INSERTED.numValidacion AS Nuevo
          WHERE id=@AfiliadoId AND numValidacion=7 AND afiliadosComplete=1;

          INSERT INTO afi.AfiliadoStatusHistory(afiliadoId,numValidacionAnterior,numValidacionNuevo,statusAnterior,statusNuevo,motivo,observaciones,usuarioId,fechaCambio,ipAddress,userAgent)
          SELECT @AfiliadoId,7,6,'Aplicado','Cancelado',@Motivo,@Observaciones,@Usuario,SYSUTCDATETIME(),@IpAddress,@UserAgent;
        `);
      if (Number(afiliadoUpdate.rowsAffected[0]) !== 1) throw bajaNoElegible('el afiliado cambio de estado durante la operacion');

      const movimientoUpdate = await new sql.Request(transaction)
        .input('MovimientoId', sql.Int, mov.movimientoId)
        .query(`UPDATE afi.Movimiento SET estatus='C' WHERE id=@MovimientoId AND tipoMovimientoId=2 AND estatus='A';`);
      if (Number(movimientoUpdate.rowsAffected[0]) !== 1) throw bajaNoElegible('el movimiento cambio de estado durante la operacion');

      // Reversión de la relación vigente: idempotente y sin reutilizar la fila
      // INACTIVA. El trigger de categoría registra el histórico EFECTIVA.
      const fechaReactivacion = mov.fechaMovimiento ? new Date(mov.fechaMovimiento) : new Date();
      await new sql.Request(transaction)
        .input('fechaEfectiva', sql.Date, fechaReactivacion)
        .input('motivo', sql.NVarChar(500), params.motivo)
        .input('actor', sql.NVarChar(100), params.actor)
        .input('operacionUuid', sql.UniqueIdentifier, operacionUuid)
        .query(`
          EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = @fechaEfectiva;
          EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = @motivo;
          EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = @actor;
          EXEC sys.sp_set_session_context @key = N'CategoriaPuestoOperacionUuid', @value = @operacionUuid;
        `);
      let resultadoReactivacion: { afiliadoOrgVigenteId: number | null; inserted: boolean };
      try {
        const reactivada = await reactivarVigentePorReversion(transaction, {
          interno: mov.interno,
          org0: scope.org0,
          org1: scope.org1,
          org2: scope.org2,
          org3: scope.org3,
          actor: params.actor,
          motivo: params.motivo,
          fechaInicio: fechaReactivacion,
          afiliadoOrgIdOrigen: mov.afiliadoOrgId,
          afiliadoId: mov.afiliadoId
        });
        // M3: la reversa de una baja exige dejar relación vigente; sin fuente
        // histórica se falla de forma explícita en lugar de continuar.
        if (reactivada.afiliadoOrgVigenteId == null) {
          throw bajaNoElegible('no existe relación vigente previa ni histórico del cual reactivar la baja');
        }
        resultadoReactivacion = reactivada;
      } finally {
        await new sql.Request(transaction).query(`
          EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = NULL;
          EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = NULL;
          EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = NULL;
          EXEC sys.sp_set_session_context @key = N'CategoriaPuestoOperacionUuid', @value = NULL;
        `);
      }

      await this.insertarEvento(transaction, operacionId, 'EVIDENCIA_NOMINA', 'Imagen previa del detalle de nomina', nomina.lineaOriginal ?? JSON.stringify(nomina), null, params.actor);

      const detalleDelete = await new sql.Request(transaction)
        .input('DetalleId', sql.BigInt, nomina.detalleId)
        .input('CargaId', sql.BigInt, nomina.cargaId)
        .query(`DELETE FROM dbo.NominaAplicacionQnalDetalle WHERE Id=@DetalleId AND CargaId=@CargaId AND Lote='MOVIMIENTO';`);
      if (Number(detalleDelete.rowsAffected[0]) !== 1) throw bajaNoElegible('el detalle de nomina cambio durante la operacion');

      const cargaDelete = await new sql.Request(transaction)
        .input('CargaId', sql.BigInt, nomina.cargaId)
        .query(`
          DELETE FROM dbo.NominaAplicacionQnalCarga
          WHERE Id=@CargaId AND TipoCarga='MOVIMIENTO' AND EsVigente=0
            AND NOT EXISTS(SELECT 1 FROM dbo.NominaAplicacionQnalDetalle d WHERE d.CargaId=@CargaId)
            AND NOT EXISTS(SELECT 1 FROM dbo.NominaAplicacionQnalDetalleHistorial h WHERE h.CargaId=@CargaId OR h.CargaReemplazoId=@CargaId)
            AND NOT EXISTS(SELECT 1 FROM dbo.NominaAplicacionQnalSincronizacion s WHERE s.CargaId=@CargaId)
            AND NOT EXISTS(SELECT 1 FROM liquidacion.QnaSnapshot sn WHERE sn.NominaCargaId=@CargaId);
        `);
      const cargaEliminada = Number(cargaDelete.rowsAffected[0]);

      const bitacoraUpdate = await new sql.Request(transaction)
        .input('AfectacionId', sql.BigInt, bitacora.afectacionId)
        .input('Observaciones', sql.NVarChar(sql.MAX),
          `${bitacora.total != null ? '' : ''}Ajuste operativo ${operacionUuid}: baja revertida en SQL (ticket ${params.ticket})`.trim())
        .query(`
          UPDATE afec.BitacoraAfectacionOrg SET
            AplicacionMovimientosAplicados=AplicacionMovimientosAplicados-1,
            AplicacionMovimientosCancelados=ISNULL(AplicacionMovimientosCancelados,0)+1,
            AplicacionMovimientosObservaciones=@Observaciones,
            ModifiedAt=SYSUTCDATETIME()
          WHERE AfectacionId=@AfectacionId AND AplicacionMovimientosFinalizada=1
            AND AplicacionMovimientosAplicados>=1;
        `);
      if (Number(bitacoraUpdate.rowsAffected[0]) !== 1) throw bajaNoElegible('la bitacora cambio durante la operacion');

      await this.insertarEvento(transaction, operacionId, 'SQL_REVERTIDO_FIREBIRD_PENDIENTE',
        `Reversion SQL aplicada; carga sintetica ${cargaEliminada === 1 ? 'eliminada' : 'conservada por dependencias'}; Firebird pendiente`,
        JSON.stringify({ vigente: resultadoReactivacion, motivo: params.motivo }), hashActual, params.actor);

      const estadoFinal: AjustesEstado = params.firebirdPreconfirmado ? 'FIREBIRD_CONFIRMADO' : 'SQL_REVERTIDO_FIREBIRD_PENDIENTE';
      if (params.firebirdPreconfirmado) {
        await this.insertarEvento(transaction, operacionId, 'FIREBIRD_CONFIRMADO',
          params.firebirdPreconfirmado.detalle,
          JSON.stringify({ destino: params.firebirdPreconfirmado.destino, verificacion: 'EXTERNA_PREVIA' }),
          hashActual, params.actor);
      }

      const verificacion = await new sql.Request(transaction)
        .input('AfiliadoId', sql.Int, mov.afiliadoId)
        .input('MovimientoId', sql.Int, mov.movimientoId)
        .input('OperacionId', sql.BigInt, operacionId)
        .query(`
          SELECT numValidacion,afiliadosComplete FROM afi.Afiliado WHERE id=@AfiliadoId;
          SELECT estatus FROM afi.Movimiento WHERE id=@MovimientoId;
          SELECT EstadoActual FROM ajustes.vOperacionEstado WHERE OperacionId=@OperacionId;
        `);
      const sets = verificacion.recordsets as any[][];
      if (Number(sets[0][0]?.numValidacion) !== 6 || Number(sets[0][0]?.afiliadosComplete) !== 0) {
        throw bajaNoElegible('verificacion post-afiliado fallo');
      }
      if (String(sets[1][0]?.estatus).trim() !== 'C') throw bajaNoElegible('verificacion post-movimiento fallo');
      if (String(sets[2][0]?.EstadoActual).trim() !== estadoFinal) {
        throw bajaNoElegible('verificacion post-estado fallo');
      }

      await transaction.commit();
      return {
        operacionUuid,
        estado: estadoFinal,
        afiliadoId: mov.afiliadoId,
        movimientoId: mov.movimientoId,
        nominaDetalleId: nomina.detalleId,
        nominaCargaEliminada: cargaEliminada === 1,
        afectacionId: bitacora.afectacionId,
        evidenciaHash: hashActual
      };
    } catch (error) {
      await transaction.rollback().catch(() => undefined);
      throw error;
    }
  }

  private async insertarEvento(
    transaction: sql.Transaction, operacionId: number, tipoEvento: string,
    detalle: string, evidenciaJson: string | null, evidenciaHash: string | null, actor: string
  ): Promise<void> {
    await new sql.Request(transaction)
      .input('OperacionId', sql.BigInt, operacionId)
      .input('TipoEvento', sql.VarChar(40), tipoEvento)
      .input('Detalle', sql.NVarChar(1000), detalle)
      .input('EvidenciaJson', sql.NVarChar(sql.MAX), evidenciaJson)
      .input('EvidenciaHash', sql.Char(64), evidenciaHash)
      .input('Actor', sql.NVarChar(100), actor)
      .query(`
        INSERT INTO ajustes.OperacionEvento(OperacionId,TipoEvento,Detalle,EvidenciaJson,EvidenciaHash,Actor)
        VALUES(@OperacionId,@TipoEvento,@Detalle,@EvidenciaJson,@EvidenciaHash,@Actor);
      `);
  }

  async existeAjusteFirebirdPendiente(
    executor: sql.Request, scope: { entidadId: number; anio: number; quincena: number; organica0: string; organica1: string; organica2: string; organica3: string }
  ): Promise<{ pendiente: boolean; operacionUuid: string | null }> {
    const result = await executor
      .input('EntidadId', sql.Int, scope.entidadId)
      .input('Anio', sql.SmallInt, scope.anio)
      .input('Quincena', sql.TinyInt, scope.quincena)
      .input('Org0', sql.VarChar(30), scope.organica0)
      .input('Org1', sql.VarChar(30), scope.organica1)
      .input('Org2', sql.VarChar(30), scope.organica2)
      .input('Org3', sql.VarChar(30), scope.organica3)
      .query(`
        IF OBJECT_ID(N'ajustes.Operacion',N'U') IS NULL
        BEGIN
          SELECT TOP (0) CAST(NULL AS UNIQUEIDENTIFIER) AS OperacionUuid;
          RETURN;
        END;
        SELECT TOP (1) o.OperacionUuid
        FROM ajustes.Operacion o
        WHERE o.EntidadId=@EntidadId AND o.Anio=@Anio AND o.Quincena=@Quincena
          AND o.Organica0=@Org0 AND o.Organica1=@Org1 AND o.Organica2=@Org2 AND o.Organica3=@Org3
          AND EXISTS(SELECT 1 FROM ajustes.OperacionEvento e WHERE e.OperacionId=o.OperacionId AND e.TipoEvento='SQL_REVERTIDO_FIREBIRD_PENDIENTE')
          AND NOT EXISTS(SELECT 1 FROM ajustes.OperacionEvento e2 WHERE e2.OperacionId=o.OperacionId AND e2.TipoEvento IN(${ESTADOS_LIBERAN}));
      `);
    const row = result.recordset[0];
    return { pendiente: Boolean(row), operacionUuid: row ? String(row.OperacionUuid) : null };
  }
}

const ACCIONES_PROPUESTAS = {
  afiliado: ['MODIFICA numValidacion 7->6', 'MODIFICA afiliadosComplete 1->0', 'INSERTA AfiliadoStatusHistory'],
  movimiento: ['MODIFICA estatus A->C (sin eliminar)'],
  nomina: ['ELIMINA PROYECCION detalle sintetico MOVIMIENTO', 'ELIMINA PROYECCION carga sintetica si queda sin dependencias'],
  bitacora: ['MODIFICA contadores aplicados/cancelados conservando el total'],
  firebird: ['PENDIENTE EXTERNO: la baja permanece en Firebird hasta integrar el SP (Fase 3)'],
  revisa: ['CONSERVA conceptos REVISA 1/3/4/5 hasta reconciliar tras Firebird'],
  qna: ['BLOQUEA promocion de snapshot y aplicacion QNA del ambito mientras Firebird este pendiente']
};

export async function assertNoAjusteFirebirdPendiente(
  executor: sql.Request,
  scope: { entidadId: number; anio: number; quincena: number; organica0: string; organica1: string; organica2: string; organica3: string }
): Promise<void> {
  const repo = new AjustesOperativosRepository();
  const { pendiente, operacionUuid } = await repo.existeAjusteFirebirdPendiente(executor, scope);
  if (pendiente) throw ajusteFirebirdPendiente(operacionUuid ?? 'desconocido');
}
