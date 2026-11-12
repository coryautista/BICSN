import { ConnectionPool, Transaction } from 'mssql';
import { sql } from '../../../../db/mssql.js';
import {
  RelacionActualAfiliadoOrg,
  CategoriaAsignada,
  CategoriaDisponible,
  EntradaHistorico,
  MovimientoPendienteResumen,
  MovimientoConDetalle,
  AfiliadoOrgBasico,
  CategoriaPendienteResumen
} from '../../domain/entities/Asignacion.js';

export interface RelacionActivaRow {
  relacion: RelacionActualAfiliadoOrg;
  categoria: CategoriaAsignada | null;
}

export interface RelacionBusquedaRow {
  interno: number;
  afiliadoOrgId: number | null;
  afiliadoOrgVigenteId: number;
  afiliadoId: number | null;
  folio: number | null;
  categoriaPuestoOrgId: number | null;
  categoria: string | null;
  nombreCategoria: string | null;
  categoriaIngresoBrutoMensual: number | null;
  categoriaPorcentaje: number | null;
}

export interface AfiliadoUnicoRow {
  afiliadoId: number;
  folio: number | null;
  curp: string | null;
  rfc: string | null;
  nombre: string | null;
}

export interface VigenteUpsertData {
  /** Puede ser NULL cuando afi.Afiliado no tiene una fila inequívoca por interno. */
  afiliadoId: number | null;
  interno: number;
  claveOrganica0: string;
  claveOrganica1: string | null;
  claveOrganica2: string | null;
  claveOrganica3: string | null;
  categoriaPuestoOrgId: number;
  sueldoBrutoMensual: number;
  porcentaje: number;
  bc: string | null;
  afiliadoOrgIdOrigen: number | null;
  fechaInicio: Date;
  actor: string;
}

export interface VigenteActualizacionData {
  afiliadoOrgVigenteId: number;
  categoriaPuestoOrgId: number;
  sueldoBrutoMensual: number;
  porcentaje: number;
  bc: string | null;
  actor: string;
  /** Cuando se informa, se exige que la fila siga en este estado previo. */
  esperado?: {
    categoriaPuestoOrgId: number | null;
    sueldoBrutoMensual: number | null;
    porcentaje: number | null;
    bc: string | null;
  };
}

export interface HistoricoPendienteData {
  operacionUuid: string;
  afiliadoOrgVigenteId: number;
  categoriaPuestoOrgIdAnterior: number | null;
  categoriaPuestoOrgIdNuevo: number | null;
  categoriaPuestoCatalogoIdAnterior: number | null;
  categoriaPuestoCatalogoIdNuevo: number | null;
  sueldoBrutoMensualAnterior: number | null;
  sueldoBrutoMensualNuevo: number | null;
  porcentajeAnterior: number | null;
  porcentajeNuevo: number | null;
  bcAnterior: string | null;
  bcNuevo: string | null;
  fechaEfectiva: Date;
  movimientoId: number;
  motivo: string;
  actor: string;
}

function mapearCategoria(row: any): CategoriaAsignada | null {
  if (!row || row.CategoriaPuestoOrgId === null || row.CategoriaPuestoOrgId === undefined) return null;
  return {
    categoriaPuestoOrgId: Number(row.CategoriaPuestoOrgId),
    categoria: row.Categoria,
    nombreCategoria: row.NombreCategoria,
    ingresoBrutoMensual: Number(row.IngresoBrutoMensual),
    porcentaje: row.CatPorcentaje === null || row.CatPorcentaje === undefined ? null : Number(row.CatPorcentaje),
    baseConfianza: row.BaseConfianza ?? null,
    vigenciaInicio: row.VigenciaInicioCat ? row.VigenciaInicioCat.toISOString().split('T')[0] : '',
    vigenciaFin: row.VigenciaFinCat ? row.VigenciaFinCat.toISOString().split('T')[0] : null,
    categoriaPuestoCatalogoId: row.CategoriaPuestoCatalogoId === null || row.CategoriaPuestoCatalogoId === undefined
      ? null
      : Number(row.CategoriaPuestoCatalogoId),
    catalogoActivo: row.CatalogoActivo === null || row.CatalogoActivo === undefined
      ? null
      : row.CatalogoActivo === 1 || row.CatalogoActivo === true,
    anioVigencia: row.AnioVigencia ?? null,
    letraVersion: row.LetraVersion ?? null
  };
}

export class AsignacionesRepository {
  constructor(private mssqlPool: ConnectionPool) {}

  async findRelacionesBusqueda(internos: number[], org0: string, org1: string): Promise<RelacionBusquedaRow[]> {
    if (internos.length === 0) return [];
    const request = this.mssqlPool.request()
      .input('org0', sql.VarChar(2), org0)
      .input('org1', sql.VarChar(2), org1);
    const parametros = [...new Set(internos)].map((interno, indice) => {
      const nombre = `interno${indice}`;
      request.input(nombre, sql.Int, interno);
      return `@${nombre}`;
    });
    const result = await request.query<RelacionBusquedaRow>(`
      SELECT v.Interno AS interno, v.AfiliadoOrgVigenteId AS afiliadoOrgVigenteId,
             v.AfiliadoOrgIdOrigen AS afiliadoOrgId, v.AfiliadoId AS afiliadoId, a.folio,
             cp.CategoriaPuestoOrgId AS categoriaPuestoOrgId,
             cp.Categoria AS categoria, cp.NombreCategoria AS nombreCategoria,
             cp.IngresoBrutoMensual AS categoriaIngresoBrutoMensual, cp.Porcentaje AS categoriaPorcentaje
      FROM afi.AfiliadoOrgVigente v
      LEFT JOIN afi.Afiliado a ON a.id = v.AfiliadoId
      LEFT JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId = v.CategoriaPuestoOrgId
      WHERE v.Estado = 'ACTIVA' AND v.ClaveOrganica0 = @org0 AND v.ClaveOrganica1 = @org1
        AND v.Interno IN (${parametros.join(', ')})
      ORDER BY v.AfiliadoOrgVigenteId DESC
    `);
    return result.recordset;
  }

  async findAfiliadoUnicoPorInterno(interno: number): Promise<AfiliadoUnicoRow | null> {
    const result = await this.mssqlPool.request()
      .input('interno', sql.Int, interno)
      .query(`
        SELECT TOP 2
          a.id AS afiliadoId, a.folio, a.curp, a.rfc,
          LTRIM(RTRIM(CONCAT(a.nombre, ' ', a.apellidoPaterno, ' ', a.apellidoMaterno))) AS nombre
        FROM afi.Afiliado a
        WHERE a.interno = @interno
        ORDER BY a.id DESC
      `);

    // Solo se usa el afiliado cuando la fila es inequívoca. Con 0 o varias
    // coincidencias por interno se deja NULL en la relación vigente.
    if (result.recordset.length !== 1) return null;
    const row = result.recordset[0];
    return {
      afiliadoId: Number(row.afiliadoId),
      folio: row.folio ?? null,
      curp: row.curp ?? null,
      rfc: row.rfc ?? null,
      nombre: row.nombre ?? null,
    };
  }

  async findRelacionActiva(
    interno: number,
    org0: string,
    org1: string
  ): Promise<RelacionActivaRow[]> {
    const result = await this.mssqlPool.request()
      .input('interno', sql.Int, interno)
      .input('org0', sql.VarChar(2), org0)
      .input('org1', sql.VarChar(2), org1)
      .query(`
        SELECT
          v.AfiliadoOrgVigenteId,
          v.AfiliadoOrgIdOrigen AS AfiliadoOrgId,
          v.AfiliadoId,
          v.ClaveOrganica0 AS claveOrganica0, v.ClaveOrganica1 AS claveOrganica1,
          v.ClaveOrganica2 AS claveOrganica2, v.ClaveOrganica3 AS claveOrganica3,
          v.Interno AS InternoOrg,
          v.SueldoBrutoMensual AS sueldo, v.Porcentaje AS porcentaje, v.Bc AS bc,
          ao.otrasPrestaciones, ao.quinquenios,
          a.folio, a.curp, a.rfc,
          LTRIM(RTRIM(CONCAT(a.nombre, ' ', a.apellidoPaterno, ' ', a.apellidoMaterno))) AS Nombre,
          cp.CategoriaPuestoOrgId, cp.Categoria, cp.NombreCategoria,
          cp.IngresoBrutoMensual, cp.Porcentaje AS CatPorcentaje, cp.BaseConfianza,
          cp.VigenciaInicio AS VigenciaInicioCat, cp.VigenciaFin AS VigenciaFinCat,
          cp.CategoriaPuestoCatalogoId,
          cat.Activo AS CatalogoActivo,
          cat.AnioVigencia, cat.LetraVersion
        FROM afi.AfiliadoOrgVigente v
        LEFT JOIN afi.Afiliado a ON a.id = v.AfiliadoId
        LEFT JOIN afi.AfiliadoOrg ao ON ao.id = v.AfiliadoOrgIdOrigen
        LEFT JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId = v.CategoriaPuestoOrgId
        LEFT JOIN afi.CategoriaPuestoCatalogo cat ON cat.CategoriaPuestoCatalogoId = cp.CategoriaPuestoCatalogoId
        WHERE v.ClaveOrganica0 = @org0
          AND v.ClaveOrganica1 = @org1
          AND v.Estado = 'ACTIVA'
          AND v.Interno = @interno
        ORDER BY v.AfiliadoOrgVigenteId DESC
      `);

    return result.recordset.map((row: any) => ({
      relacion: {
        afiliadoOrgVigenteId: Number(row.AfiliadoOrgVigenteId),
        afiliadoOrgId: row.AfiliadoOrgId === null || row.AfiliadoOrgId === undefined
          ? null
          : Number(row.AfiliadoOrgId),
        afiliadoId: row.AfiliadoId === null || row.AfiliadoId === undefined
          ? null
          : Number(row.AfiliadoId),
        folio: row.folio ?? null,
        interno: row.InternoOrg ?? null,
        curp: row.curp ?? null,
        rfc: row.rfc ?? null,
        nombre: row.Nombre ?? null,
        claveOrganica0: row.claveOrganica0 ?? null,
        claveOrganica1: row.claveOrganica1 ?? null,
        claveOrganica2: row.claveOrganica2 ?? null,
        claveOrganica3: row.claveOrganica3 ?? null,
        sueldo: row.sueldo === null || row.sueldo === undefined ? null : Number(row.sueldo),
        porcentaje: row.porcentaje === null || row.porcentaje === undefined ? null : Number(row.porcentaje),
        bc: row.bc ?? null,
        otrasPrestaciones: row.otrasPrestaciones === null || row.otrasPrestaciones === undefined ? null : Number(row.otrasPrestaciones),
        quinquenios: row.quinquenios === null || row.quinquenios === undefined ? null : Number(row.quinquenios),
        activo: true
      },
      categoria: mapearCategoria(row)
    }));
  }

  async findMovimientoPendiente(afiliadoId: number | null): Promise<MovimientoPendienteResumen | null> {
    if (afiliadoId === null) return null;
    const result = await this.mssqlPool.request()
      .input('afiliadoId', sql.Int, afiliadoId)
      .query(`
        SELECT TOP 1
          m.id, m.quincenaId, m.tipoMovimientoId, m.fechaMovimiento, m.estatus
        FROM afi.Movimiento m
        INNER JOIN afi.MovimientoLaboralDetalle d ON d.MovimientoId = m.id
        INNER JOIN afi.AfiliadoOrgVigenteCategoriaHistorico h
          ON h.MovimientoId = m.id
         AND h.Estado IN ('PENDIENTE', 'AUTORIZADO')
        INNER JOIN afi.AfiliadoOrgVigente v
          ON d.InternoSnapshot IS NOT NULL
         AND v.Interno = d.InternoSnapshot
         AND v.Estado = 'ACTIVA'
         AND ISNULL(v.ClaveOrganica0, '') = ISNULL(d.ClaveOrganica0, '')
         AND ISNULL(v.ClaveOrganica1, '') = ISNULL(d.ClaveOrganica1, '')
         AND ISNULL(v.ClaveOrganica2, '') = ISNULL(d.ClaveOrganica2, '')
         AND ISNULL(v.ClaveOrganica3, '') = ISNULL(d.ClaveOrganica3, '')
        WHERE m.afiliadoId = @afiliadoId
          AND m.tipoMovimientoId = 5
          AND m.estatus = 'A'
          AND NOT (
            d.CategoriaPuestoOrgIdNuevo IS NOT NULL
            AND v.CategoriaPuestoOrgId = d.CategoriaPuestoOrgIdNuevo
            AND ABS(ISNULL(v.SueldoBrutoMensual, 0) - ISNULL(d.SueldoNuevo, 0)) <= 0.01
          )
        ORDER BY m.id DESC
      `);

    const row = result.recordset[0];
    if (!row) return null;
    return {
      id: Number(row.id),
      quincenaId: row.quincenaId ?? null,
      tipoMovimientoId: Number(row.tipoMovimientoId),
      fechaMovimiento: row.fechaMovimiento ? row.fechaMovimiento.toISOString().split('T')[0] : null,
      estatus: row.estatus ?? null
    };
  }

  async findMovimientoConDetalle(movimientoId: number): Promise<MovimientoConDetalle | null> {
    const result = await this.mssqlPool.request()
      .input('movimientoId', sql.Int, movimientoId)
      .query(`
        SELECT
          m.id, m.quincenaId, m.tipoMovimientoId, m.afiliadoId,
          m.fechaMovimiento, m.estatus, m.observaciones, m.folio,
          d.MovimientoLaboralDetalleId, d.AfiliadoOrgId, d.SubtipoCambio,
          d.ClaveOrganica0, d.ClaveOrganica1, d.ClaveOrganica2, d.ClaveOrganica3,
          d.InternoSnapshot, d.CategoriaPuestoOrgIdAnterior, d.CategoriaPuestoOrgIdNuevo,
          d.SueldoAnterior, d.SueldoNuevo, d.OtrasPrestaciones, d.Quinquenios,
          d.PorcentajeAnterior, d.PorcentajeNuevo, d.BcAnterior, d.BcNuevo, d.FechaEfectiva
        FROM afi.Movimiento m
        LEFT JOIN afi.MovimientoLaboralDetalle d ON d.MovimientoId = m.id
        WHERE m.id = @movimientoId
      `);

    const row = result.recordset[0];
    if (!row) return null;

    const numero = (valor: unknown): number | null =>
      valor === null || valor === undefined ? null : Number(valor);

    return {
      movimiento: {
        id: Number(row.id),
        quincenaId: row.quincenaId ?? null,
        tipoMovimientoId: Number(row.tipoMovimientoId),
        fechaMovimiento: row.fechaMovimiento ? row.fechaMovimiento.toISOString().split('T')[0] : null,
        estatus: row.estatus ?? null,
        afiliadoId: Number(row.afiliadoId),
        observaciones: row.observaciones ?? null,
        folio: row.folio ?? null
      },
      detalle: row.MovimientoLaboralDetalleId === null || row.MovimientoLaboralDetalleId === undefined
        ? null
        : {
            movimientoLaboralDetalleId: Number(row.MovimientoLaboralDetalleId),
            afiliadoOrgId: Number(row.AfiliadoOrgId),
            subtipoCambio: row.SubtipoCambio ?? null,
            claveOrganica0: row.ClaveOrganica0,
            claveOrganica1: row.ClaveOrganica1 ?? null,
            claveOrganica2: row.ClaveOrganica2 ?? null,
            claveOrganica3: row.ClaveOrganica3 ?? null,
            internoSnapshot: numero(row.InternoSnapshot),
            categoriaPuestoOrgIdAnterior: numero(row.CategoriaPuestoOrgIdAnterior),
            categoriaPuestoOrgIdNuevo: numero(row.CategoriaPuestoOrgIdNuevo),
            sueldoAnterior: numero(row.SueldoAnterior),
            sueldoNuevo: numero(row.SueldoNuevo),
            otrasPrestaciones: numero(row.OtrasPrestaciones),
            quinquenios: numero(row.Quinquenios),
            porcentajeAnterior: numero(row.PorcentajeAnterior),
            porcentajeNuevo: numero(row.PorcentajeNuevo),
            bcAnterior: row.BcAnterior ?? null,
            bcNuevo: row.BcNuevo ?? null,
            fechaEfectiva: row.FechaEfectiva
              ? row.FechaEfectiva.toISOString().split('T')[0]
              : ''
          }
    };
  }

  async findAfiliadoOrgBasico(afiliadoOrgId: number): Promise<AfiliadoOrgBasico | null> {
    const result = await this.mssqlPool.request()
      .input('afiliadoOrgId', sql.BigInt, afiliadoOrgId)
      .query(this.sqlAfiliadoOrgVigentePorOrigen(false));

    return this.mapearAfiliadoOrgBasico(result.recordset[0], afiliadoOrgId);
  }

  /**
   * Lee la relación vigente dentro de la transacción tomando bloqueo de fila,
   * para que la validación de estado previo y la actualización sean atómicas.
   */
  async findAfiliadoOrgBasicoForUpdate(
    transaction: Transaction,
    afiliadoOrgId: number
  ): Promise<AfiliadoOrgBasico | null> {
    const result = await new sql.Request(transaction)
      .input('afiliadoOrgId', sql.BigInt, afiliadoOrgId)
      .query(this.sqlAfiliadoOrgVigentePorOrigen(true));

    return this.mapearAfiliadoOrgBasico(result.recordset[0], afiliadoOrgId);
  }

  private sqlAfiliadoOrgVigentePorOrigen(conBloqueo: boolean): string {
    return `
      SELECT TOP 1
        @afiliadoOrgId AS AfiliadoOrgId,
        v.AfiliadoOrgVigenteId,
        v.AfiliadoId AS afiliadoId,
        v.Interno AS interno,
        v.ClaveOrganica0 AS claveOrganica0, v.ClaveOrganica1 AS claveOrganica1,
        v.ClaveOrganica2 AS claveOrganica2, v.ClaveOrganica3 AS claveOrganica3,
        v.SueldoBrutoMensual AS sueldo, v.Porcentaje AS porcentaje, v.Bc AS bc,
        v.Estado, v.CategoriaPuestoOrgId
      FROM afi.AfiliadoOrgVigente v ${conBloqueo ? 'WITH (UPDLOCK, ROWLOCK)' : ''}
      WHERE v.Estado = 'ACTIVA'
        AND (
          v.AfiliadoOrgIdOrigen = @afiliadoOrgId
          OR EXISTS (
            SELECT 1
            FROM afi.AfiliadoOrg ao
            WHERE ao.id = @afiliadoOrgId
              AND ao.interno = v.Interno
              AND ISNULL(ao.claveOrganica0, '') = ISNULL(v.ClaveOrganica0, '')
              AND ISNULL(ao.claveOrganica1, '') = ISNULL(v.ClaveOrganica1, '')
              AND ISNULL(ao.claveOrganica2, '') = ISNULL(v.ClaveOrganica2, '')
              AND ISNULL(ao.claveOrganica3, '') = ISNULL(v.ClaveOrganica3, '')
          )
        )
      ORDER BY
        CASE WHEN v.AfiliadoOrgIdOrigen = @afiliadoOrgId THEN 0 ELSE 1 END,
        v.AfiliadoOrgVigenteId DESC
    `;
  }

  private mapearAfiliadoOrgBasico(row: any, afiliadoOrgId: number): AfiliadoOrgBasico | null {
    if (!row) return null;
    return {
      afiliadoOrgId,
      afiliadoOrgVigenteId: Number(row.AfiliadoOrgVigenteId),
      afiliadoId: row.afiliadoId === null || row.afiliadoId === undefined
        ? null
        : Number(row.afiliadoId),
      interno: row.interno === null || row.interno === undefined ? null : Number(row.interno),
      claveOrganica0: row.claveOrganica0 ?? null,
      claveOrganica1: row.claveOrganica1 ?? null,
      claveOrganica2: row.claveOrganica2 ?? null,
      claveOrganica3: row.claveOrganica3 ?? null,
      sueldo: row.sueldo === null || row.sueldo === undefined ? null : Number(row.sueldo),
      porcentaje: row.porcentaje === null || row.porcentaje === undefined ? null : Number(row.porcentaje),
      bc: row.bc ?? null,
      activo: String(row.Estado ?? '').trim().toUpperCase() === 'ACTIVA',
      categoriaPuestoOrgId: row.CategoriaPuestoOrgId === null || row.CategoriaPuestoOrgId === undefined
        ? null
        : Number(row.CategoriaPuestoOrgId)
    };
  }

  /**
   * Establece el contexto de sesión que consume el trigger
   * TR_AfiliadoOrgVigente_CategoriaVersionada. Debe ejecutarse en su propio
   * request sobre la misma transacción/conexión y limpiarse al terminar.
   */
  async setCategoriaPuestoContext(
    transaction: Transaction,
    contexto: {
      fechaEfectiva: Date;
      motivo: string;
      actor: string;
      operacionUuid: string;
    }
  ): Promise<void> {
    await new sql.Request(transaction)
      .input('fechaEfectiva', sql.Date, contexto.fechaEfectiva)
      .input('motivo', sql.NVarChar(500), contexto.motivo)
      .input('actor', sql.NVarChar(100), contexto.actor)
      .input('operacionUuid', sql.UniqueIdentifier, contexto.operacionUuid)
      .query(`
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = @fechaEfectiva;
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = @motivo;
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = @actor;
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoOperacionUuid', @value = @operacionUuid;
      `);
  }

  async clearCategoriaPuestoContext(transaction: Transaction): Promise<void> {
    await new sql.Request(transaction).query(`
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = NULL;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = NULL;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = NULL;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoOperacionUuid', @value = NULL;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoVigenteSkipHistorico', @value = NULL;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoHistAllowApply', @value = NULL;
    `);
  }

  /** Evita que el trigger de la vigente escriba un histórico EFECTIVA duplicado. */
  async setVigenteSkipHistorico(transaction: Transaction, skip: boolean): Promise<void> {
    await new sql.Request(transaction)
      .input('skip', sql.Bit, skip ? 1 : 0)
      .query(`
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoVigenteSkipHistorico', @value = @skip;
      `);
  }

  /** Autoriza al trigger del histórico a aplicar Estado/FechaEfectivaAplicada. */
  async setHistoricoAllowApply(transaction: Transaction, allow: boolean): Promise<void> {
    await new sql.Request(transaction)
      .input('allow', sql.Bit, allow ? 1 : 0)
      .query(`
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoHistAllowApply', @value = @allow;
      `);
  }

  async findCategoriaById(categoriaPuestoOrgId: number): Promise<CategoriaAsignada | null> {
    const result = await this.mssqlPool.request()
      .input('categoriaPuestoOrgId', sql.BigInt, categoriaPuestoOrgId)
      .query(`
        SELECT
          cp.CategoriaPuestoOrgId, cp.Categoria, cp.NombreCategoria,
          cp.IngresoBrutoMensual, cp.Porcentaje AS CatPorcentaje, cp.BaseConfianza,
          cp.VigenciaInicio AS VigenciaInicioCat, cp.VigenciaFin AS VigenciaFinCat,
          cp.Org0, cp.Org1, cp.Org2, cp.Org3,
          cp.CategoriaPuestoCatalogoId,
          cat.Activo AS CatalogoActivo,
          cat.AnioVigencia, cat.LetraVersion
        FROM afi.CategoriaPuestoOrg cp
        LEFT JOIN afi.CategoriaPuestoCatalogo cat ON cat.CategoriaPuestoCatalogoId = cp.CategoriaPuestoCatalogoId
        WHERE cp.CategoriaPuestoOrgId = @categoriaPuestoOrgId
      `);

    const row = result.recordset[0];
    if (!row) return null;
    const categoria = mapearCategoria(row);
    if (categoria) {
      (categoria as CategoriaAsignada & { org0: string; org1: string; org2: string | null; org3: string | null }).org0 = row.Org0;
      (categoria as CategoriaAsignada & { org0: string; org1: string; org2: string | null; org3: string | null }).org1 = row.Org1;
      (categoria as CategoriaAsignada & { org0: string; org1: string; org2: string | null; org3: string | null }).org2 = row.Org2 ?? null;
      (categoria as CategoriaAsignada & { org0: string; org1: string; org2: string | null; org3: string | null }).org3 = row.Org3 ?? null;
    }
    return categoria;
  }

  async findHistorico(afiliadoOrgVigenteId: number, top: number = 20): Promise<EntradaHistorico[]> {
    const result = await this.mssqlPool.request()
      .input('afiliadoOrgVigenteId', sql.BigInt, afiliadoOrgVigenteId)
      .input('top', sql.Int, top)
      .query(`
        SELECT TOP (@top)
          h.AfiliadoOrgVigenteCategoriaHistoricoId AS AfiliadoOrgCategoriaHistoricoId,
          h.FechaEfectiva,
          h.Motivo,
          h.CreatedBy,
          h.CreatedAt,
          ca.Categoria AS CategoriaAnterior,
          cn.Categoria AS CategoriaNueva
        FROM afi.AfiliadoOrgVigenteCategoriaHistorico h
        LEFT JOIN afi.CategoriaPuestoOrg ca ON ca.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdAnterior
        LEFT JOIN afi.CategoriaPuestoOrg cn ON cn.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdNuevo
        WHERE h.AfiliadoOrgVigenteId = @afiliadoOrgVigenteId
          AND h.Estado = 'EFECTIVA'
        ORDER BY h.AfiliadoOrgVigenteCategoriaHistoricoId DESC
      `);

    return result.recordset.map((row: any) => ({
      afiliadoOrgCategoriaHistoricoId: Number(row.AfiliadoOrgCategoriaHistoricoId),
      fechaEfectiva: row.FechaEfectiva ? row.FechaEfectiva.toISOString().split('T')[0] : '',
      categoriaAnterior: row.CategoriaAnterior ?? null,
      categoriaNueva: row.CategoriaNueva ?? null,
      motivo: row.Motivo,
      createdBy: row.CreatedBy,
      createdAt: row.CreatedAt ? row.CreatedAt.toISOString() : ''
    }));
  }

  async findCategoriaPendiente(
    afiliadoOrgVigenteId: number
  ): Promise<CategoriaPendienteResumen | null> {
    const result = await this.mssqlPool.request()
      .input('afiliadoOrgVigenteId', sql.BigInt, afiliadoOrgVigenteId)
      .query(`
        SELECT TOP 1
          h.CategoriaPuestoOrgIdNuevo AS categoriaPuestoOrgId,
          cp.Categoria AS categoria,
          cp.NombreCategoria AS nombreCategoria,
          h.MovimientoId,
          h.FechaEfectiva
        FROM afi.AfiliadoOrgVigenteCategoriaHistorico h
        INNER JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdNuevo
        WHERE h.AfiliadoOrgVigenteId = @afiliadoOrgVigenteId
          AND h.Estado IN ('PENDIENTE', 'AUTORIZADO')
          AND h.CategoriaPuestoOrgIdNuevo IS NOT NULL
        ORDER BY h.AfiliadoOrgVigenteCategoriaHistoricoId DESC
      `);

    const row = result.recordset[0];
    if (!row) return null;
    return {
      categoriaPuestoOrgId: Number(row.categoriaPuestoOrgId),
      categoria: row.categoria,
      nombreCategoria: row.nombreCategoria,
      movimientoId: row.MovimientoId === null || row.MovimientoId === undefined
        ? null
        : Number(row.MovimientoId),
      fechaEfectiva: row.FechaEfectiva ? row.FechaEfectiva.toISOString().split('T')[0] : ''
    };
  }

  async insertVigente(transaction: Transaction, data: VigenteUpsertData): Promise<number> {
    const result = await new sql.Request(transaction)
      .input('afiliadoId', sql.Int, data.afiliadoId)
      .input('interno', sql.Int, data.interno)
      .input('org0', sql.VarChar(30), data.claveOrganica0)
      .input('org1', sql.VarChar(30), data.claveOrganica1)
      .input('org2', sql.VarChar(30), data.claveOrganica2)
      .input('org3', sql.VarChar(30), data.claveOrganica3)
      .input('categoriaPuestoOrgId', sql.BigInt, data.categoriaPuestoOrgId)
      .input('sueldo', sql.Decimal(18, 2), data.sueldoBrutoMensual)
      .input('porcentaje', sql.Decimal(9, 4), data.porcentaje)
      .input('bc', sql.VarChar(30), data.bc)
      .input('afiliadoOrgIdOrigen', sql.BigInt, data.afiliadoOrgIdOrigen)
      .input('fechaInicio', sql.Date, data.fechaInicio)
      .input('actor', sql.NVarChar(100), data.actor)
      .query(`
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
        SELECT TOP 1 id FROM @ids;
      `);

    return Number(result.recordset[0]?.id ?? 0);
  }

  async updateVigenteCategoria(
    transaction: Transaction,
    data: VigenteActualizacionData
  ): Promise<number> {
    const request = new sql.Request(transaction)
      .input('afiliadoOrgVigenteId', sql.BigInt, data.afiliadoOrgVigenteId)
      .input('categoriaPuestoOrgId', sql.BigInt, data.categoriaPuestoOrgId)
      .input('sueldo', sql.Decimal(18, 2), data.sueldoBrutoMensual)
      .input('porcentaje', sql.Decimal(9, 4), data.porcentaje)
      .input('bc', sql.VarChar(30), data.bc)
      .input('actor', sql.NVarChar(100), data.actor);

    let guarda = '';
    if (data.esperado) {
      request
        .input('categoriaAnterior', sql.BigInt, data.esperado.categoriaPuestoOrgId)
        .input('sueldoAnterior', sql.Decimal(18, 2), data.esperado.sueldoBrutoMensual)
        .input('porcentajeAnterior', sql.Decimal(9, 4), data.esperado.porcentaje)
        .input('bcAnterior', sql.VarChar(30), data.esperado.bc);
      guarda = `
        AND ISNULL(CategoriaPuestoOrgId, 0) = ISNULL(@categoriaAnterior, 0)
        AND ABS(ISNULL(SueldoBrutoMensual, 0) - ISNULL(@sueldoAnterior, 0)) <= 0.01
        AND ABS(ISNULL(Porcentaje, 0) - ISNULL(@porcentajeAnterior, 0)) <= 0.01
        AND ISNULL(UPPER(LTRIM(RTRIM(Bc))), '') = ISNULL(UPPER(LTRIM(RTRIM(@bcAnterior))), '')
      `;
    }

    const result = await request.query(`
      UPDATE afi.AfiliadoOrgVigente
      SET CategoriaPuestoOrgId = @categoriaPuestoOrgId,
          SueldoBrutoMensual = @sueldo,
          Porcentaje = @porcentaje,
          Bc = @bc,
          UpdatedAt = SYSUTCDATETIME(),
          UpdatedBy = @actor
      WHERE AfiliadoOrgVigenteId = @afiliadoOrgVigenteId
        AND Estado = 'ACTIVA'
        ${guarda};
      SELECT @@ROWCOUNT AS afectadas;
    `);

    return Number(result.recordset[0]?.afectadas ?? result.rowsAffected[0] ?? 0);
  }

  /**
   * Captura sin movimiento: actualiza la vigente y, si no existe, la crea. El
   * trigger de la tabla escribe el histórico EFECTIVA con el contexto de sesión.
   */
  async upsertVigenteDesdeAsignacion(
    transaction: Transaction,
    data: VigenteUpsertData
  ): Promise<{ afiliadoOrgVigenteId: number; inserted: boolean }> {
    const result = await new sql.Request(transaction)
      .input('afiliadoId', sql.Int, data.afiliadoId)
      .input('interno', sql.Int, data.interno)
      .input('org0', sql.VarChar(30), data.claveOrganica0)
      .input('org1', sql.VarChar(30), data.claveOrganica1)
      .input('org2', sql.VarChar(30), data.claveOrganica2)
      .input('org3', sql.VarChar(30), data.claveOrganica3)
      .input('categoriaPuestoOrgId', sql.BigInt, data.categoriaPuestoOrgId)
      .input('sueldo', sql.Decimal(18, 2), data.sueldoBrutoMensual)
      .input('porcentaje', sql.Decimal(9, 4), data.porcentaje)
      .input('bc', sql.VarChar(30), data.bc)
      .input('afiliadoOrgIdOrigen', sql.BigInt, data.afiliadoOrgIdOrigen)
      .input('fechaInicio', sql.Date, data.fechaInicio)
      .input('actor', sql.NVarChar(100), data.actor)
      .query(`
        DECLARE @id BIGINT;

        SELECT TOP 1 @id = AfiliadoOrgVigenteId
        FROM afi.AfiliadoOrgVigente WITH (UPDLOCK, ROWLOCK)
        WHERE Estado = 'ACTIVA'
          AND Interno = @interno
          AND ISNULL(ClaveOrganica0, '') = ISNULL(@org0, '')
          AND ISNULL(ClaveOrganica1, '') = ISNULL(@org1, '')
          AND ISNULL(ClaveOrganica2, '') = ISNULL(@org2, '')
          AND ISNULL(ClaveOrganica3, '') = ISNULL(@org3, '');

        IF @id IS NOT NULL
        BEGIN
          UPDATE afi.AfiliadoOrgVigente
          SET CategoriaPuestoOrgId = @categoriaPuestoOrgId,
              SueldoBrutoMensual = @sueldo,
              Porcentaje = @porcentaje,
              Bc = @bc,
              UpdatedAt = SYSUTCDATETIME(),
              UpdatedBy = @actor
          WHERE AfiliadoOrgVigenteId = @id
            AND Estado = 'ACTIVA';

          SELECT @id AS id, 0 AS inserted;
          RETURN;
        END;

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

        SELECT TOP 1 id, 1 AS inserted FROM @ids;
      `);

    const row = result.recordset[0];
    return {
      afiliadoOrgVigenteId: Number(row?.id ?? 0),
      inserted: Number(row?.inserted ?? 0) === 1
    };
  }

  async insertHistoricoPendiente(
    transaction: Transaction,
    data: HistoricoPendienteData
  ): Promise<number> {
    const result = await new sql.Request(transaction)
      .input('operacionUuid', sql.UniqueIdentifier, data.operacionUuid)
      .input('afiliadoOrgVigenteId', sql.BigInt, data.afiliadoOrgVigenteId)
      .input('categoriaAnterior', sql.BigInt, data.categoriaPuestoOrgIdAnterior)
      .input('categoriaNueva', sql.BigInt, data.categoriaPuestoOrgIdNuevo)
      .input('catalogoAnterior', sql.BigInt, data.categoriaPuestoCatalogoIdAnterior)
      .input('catalogoNuevo', sql.BigInt, data.categoriaPuestoCatalogoIdNuevo)
      .input('sueldoAnterior', sql.Decimal(18, 2), data.sueldoBrutoMensualAnterior)
      .input('sueldoNuevo', sql.Decimal(18, 2), data.sueldoBrutoMensualNuevo)
      .input('porcentajeAnterior', sql.Decimal(9, 4), data.porcentajeAnterior)
      .input('porcentajeNuevo', sql.Decimal(9, 4), data.porcentajeNuevo)
      .input('bcAnterior', sql.VarChar(30), data.bcAnterior)
      .input('bcNuevo', sql.VarChar(30), data.bcNuevo)
      .input('fechaEfectiva', sql.Date, data.fechaEfectiva)
      .input('movimientoId', sql.Int, data.movimientoId)
      .input('motivo', sql.NVarChar(500), data.motivo)
      .input('actor', sql.NVarChar(100), data.actor)
      .query(`
        DECLARE @ids TABLE (id BIGINT);
        INSERT INTO afi.AfiliadoOrgVigenteCategoriaHistorico (
          OperacionUuid, AfiliadoOrgVigenteId,
          CategoriaPuestoOrgIdAnterior, CategoriaPuestoOrgIdNuevo,
          CategoriaPuestoCatalogoIdAnterior, CategoriaPuestoCatalogoIdNuevo,
          SueldoBrutoMensualAnterior, SueldoBrutoMensualNuevo,
          PorcentajeAnterior, PorcentajeNuevo,
          BcAnterior, BcNuevo,
          FechaEfectiva, Estado, MovimientoId, Motivo, CreatedBy
        )
        OUTPUT INSERTED.AfiliadoOrgVigenteCategoriaHistoricoId INTO @ids (id)
        VALUES (
          @operacionUuid, @afiliadoOrgVigenteId,
          @categoriaAnterior, @categoriaNueva,
          @catalogoAnterior, @catalogoNuevo,
          @sueldoAnterior, @sueldoNuevo,
          @porcentajeAnterior, @porcentajeNuevo,
          @bcAnterior, @bcNuevo,
          @fechaEfectiva, 'PENDIENTE', @movimientoId, @motivo, @actor
        );
        SELECT TOP 1 id FROM @ids;
      `);

    return Number(result.recordset[0]?.id ?? 0);
  }

  async marcarHistoricoEfectiva(
    transaction: Transaction,
    movimientoId: number,
    fechaAplicada?: Date
  ): Promise<number> {
    const result = await new sql.Request(transaction)
      .input('movimientoId', sql.Int, movimientoId)
      .input('fechaAplicada', sql.DateTime2(3), fechaAplicada ?? new Date())
      .query(`
        UPDATE afi.AfiliadoOrgVigenteCategoriaHistorico
        SET Estado = 'EFECTIVA',
            FechaEfectivaAplicada = @fechaAplicada
        WHERE MovimientoId = @movimientoId
          AND Estado IN ('PENDIENTE', 'AUTORIZADO');
        SELECT @@ROWCOUNT AS afectadas;
      `);

    return Number(result.recordset[0]?.afectadas ?? result.rowsAffected[0] ?? 0);
  }

  async marcarHistoricoRechazada(
    transaction: Transaction,
    movimientoId: number
  ): Promise<number> {
    const result = await new sql.Request(transaction)
      .input('movimientoId', sql.Int, movimientoId)
      .query(`
        UPDATE afi.AfiliadoOrgVigenteCategoriaHistorico
        SET Estado = 'RECHAZADA'
        WHERE MovimientoId = @movimientoId
          AND Estado IN ('PENDIENTE', 'AUTORIZADO');
        SELECT @@ROWCOUNT AS afectadas;
      `);

    return Number(result.recordset[0]?.afectadas ?? result.rowsAffected[0] ?? 0);
  }

  /**
   * Autoriza un CS capturado desde asignaciones. No aplica Firebird ni toca la
   * relación vigente: el movimiento queda listo para el flujo de quincena.
   */
  async marcarHistoricoAutorizada(
    transaction: Transaction,
    movimientoId: number
  ): Promise<number> {
    const result = await new sql.Request(transaction)
      .input('movimientoId', sql.Int, movimientoId)
      .query(`
        UPDATE afi.AfiliadoOrgVigenteCategoriaHistorico
        SET Estado = 'AUTORIZADO'
        WHERE MovimientoId = @movimientoId
          AND Estado = 'PENDIENTE';
        SELECT @@ROWCOUNT AS afectadas;
      `);

    return Number(result.recordset[0]?.afectadas ?? result.rowsAffected[0] ?? 0);
  }

  async findHistoricoPendientePorMovimiento(
    transaction: Transaction,
    movimientoId: number
  ): Promise<{
    afiliadoOrgCategoriaHistoricoId: number;
    afiliadoOrgVigenteId: number;
    estado: string;
  } | null> {
    const result = await new sql.Request(transaction)
      .input('movimientoId', sql.Int, movimientoId)
      .query(`
        SELECT TOP 1
          AfiliadoOrgVigenteCategoriaHistoricoId AS AfiliadoOrgCategoriaHistoricoId,
          AfiliadoOrgVigenteId,
          Estado
        FROM afi.AfiliadoOrgVigenteCategoriaHistorico WITH (UPDLOCK, HOLDLOCK)
        WHERE MovimientoId = @movimientoId
        ORDER BY AfiliadoOrgVigenteCategoriaHistoricoId DESC;
      `);

    const row = result.recordset[0];
    if (!row) return null;
    return {
      afiliadoOrgCategoriaHistoricoId: Number(row.AfiliadoOrgCategoriaHistoricoId),
      afiliadoOrgVigenteId: Number(row.AfiliadoOrgVigenteId),
      estado: String(row.Estado ?? '').trim(),
    };
  }

  /**
   * Consume la autorización cuando la quincena aplica el CS: actualiza la
   * relación vigente con el snapshot del histórico y lo marca EFECTIVA.
   * Sin histórico asociado es un no-op (movimientos legacy).
   */
  async consumirCategoriaAutorizada(
    transaction: Transaction,
    movimientoId: number,
    actor: string
  ): Promise<{ aplicado: boolean; motivo?: string }> {
    const historico = await this.findHistoricoPendientePorMovimiento(transaction, movimientoId);
    if (!historico) return { aplicado: false, motivo: 'SIN_HISTORICO' };
    if (historico.estado !== 'AUTORIZADO') {
      return { aplicado: false, motivo: `ESTADO_${historico.estado || 'DESCONOCIDO'}` };
    }

    const datos = await new sql.Request(transaction)
      .input('id', sql.BigInt, historico.afiliadoOrgCategoriaHistoricoId)
      .query(`
        SELECT
          CategoriaPuestoOrgIdNuevo,
          SueldoBrutoMensualNuevo,
          PorcentajeNuevo,
          BcNuevo
        FROM afi.AfiliadoOrgVigenteCategoriaHistorico
        WHERE AfiliadoOrgVigenteCategoriaHistoricoId = @id;
      `);

    const fila = datos.recordset[0];
    if (!fila) return { aplicado: false, motivo: 'HISTORICO_INCONSISTENTE' };

    await this.setVigenteSkipHistorico(transaction, true);
    await this.setHistoricoAllowApply(transaction, true);
    try {
      await new sql.Request(transaction)
        .input('id', sql.BigInt, historico.afiliadoOrgVigenteId)
        .input('categoriaPuestoOrgId', sql.BigInt, fila.CategoriaPuestoOrgIdNuevo)
        .input('sueldo', sql.Decimal(18, 2), fila.SueldoBrutoMensualNuevo)
        .input('porcentaje', sql.Decimal(9, 4), fila.PorcentajeNuevo)
        .input('bc', sql.VarChar(30), fila.BcNuevo)
        .input('actor', sql.NVarChar(100), actor)
        .query(`
          UPDATE afi.AfiliadoOrgVigente
          SET CategoriaPuestoOrgId = @categoriaPuestoOrgId,
              SueldoBrutoMensual = @sueldo,
              Porcentaje = @porcentaje,
              Bc = @bc,
              UpdatedAt = SYSUTCDATETIME(),
              UpdatedBy = @actor
          WHERE AfiliadoOrgVigenteId = @id
            AND Estado = 'ACTIVA';
          SELECT @@ROWCOUNT AS afectadas;
        `);

      const marcadas = await this.marcarHistoricoEfectiva(transaction, movimientoId);
      if (marcadas === 0) {
        throw new Error('No se marcó el histórico AUTORIZADO como EFECTIVA.');
      }
    } finally {
      await this.setHistoricoAllowApply(transaction, false);
      await this.setVigenteSkipHistorico(transaction, false);
    }

    return { aplicado: true };
  }

  /**
   * Categorías disponibles para una relación nueva: no existe una orgánica
   * 2/3 previa, así que se listan todas las de org0/org1 y la orgánica completa
   * se toma de la categoría elegida al crear la relación vigente.
   */
  async findCategoriasDisponiblesParaNuevaRelacion(
    org0: string,
    org1: string,
    fecha: string
  ): Promise<CategoriaDisponible[]> {
    const result = await this.mssqlPool.request()
      .input('org0', sql.VarChar(2), org0)
      .input('org1', sql.VarChar(2), org1)
      .input('fecha', sql.Date, new Date(`${fecha}T00:00:00Z`))
      .query(`
        SELECT
          cp.CategoriaPuestoOrgId, cp.Categoria, cp.NombreCategoria,
          cp.IngresoBrutoMensual, cp.Porcentaje AS CatPorcentaje, cp.BaseConfianza,
          cp.VigenciaInicio AS VigenciaInicioCat, cp.VigenciaFin AS VigenciaFinCat,
          cp.CategoriaPuestoCatalogoId,
          cat.Activo AS CatalogoActivo,
          cat.AnioVigencia, cat.LetraVersion
        FROM afi.CategoriaPuestoOrg cp
        INNER JOIN afi.CategoriaPuestoCatalogo cat ON cat.CategoriaPuestoCatalogoId = cp.CategoriaPuestoCatalogoId
        WHERE cat.Activo = 1
          AND cp.Org0 = @org0
          AND cp.Org1 = @org1
          AND cp.VigenciaInicio IS NOT NULL
          AND CONVERT(date, cp.VigenciaInicio) <= @fecha
          AND (cp.VigenciaFin IS NULL OR CONVERT(date, cp.VigenciaFin) >= @fecha)
        ORDER BY cp.Categoria
      `);

    return result.recordset.map(mapearCategoria).filter((c: CategoriaAsignada | null): c is CategoriaDisponible => c !== null);
  }

  async findCategoriasDisponibles(
    org0: string,
    org1: string,
    org2: string | null,
    org3: string | null,
    fecha: string
  ): Promise<CategoriaDisponible[]> {
    const result = await this.mssqlPool.request()
      .input('org0', sql.VarChar(2), org0)
      .input('org1', sql.VarChar(2), org1)
      .input('org2', sql.VarChar(2), org2)
      .input('org3', sql.VarChar(2), org3)
      .input('fecha', sql.Date, new Date(`${fecha}T00:00:00Z`))
      .query(`
        SELECT
          cp.CategoriaPuestoOrgId, cp.Categoria, cp.NombreCategoria,
          cp.IngresoBrutoMensual, cp.Porcentaje AS CatPorcentaje, cp.BaseConfianza,
          cp.VigenciaInicio AS VigenciaInicioCat, cp.VigenciaFin AS VigenciaFinCat,
          cp.CategoriaPuestoCatalogoId,
          cat.Activo AS CatalogoActivo,
          cat.AnioVigencia, cat.LetraVersion
        FROM afi.CategoriaPuestoOrg cp
        INNER JOIN afi.CategoriaPuestoCatalogo cat ON cat.CategoriaPuestoCatalogoId = cp.CategoriaPuestoCatalogoId
        WHERE cat.Activo = 1
          AND cp.Org0 = @org0
          AND cp.Org1 = @org1
          AND ((cp.Org2 IS NULL AND @org2 IS NULL) OR cp.Org2 = @org2)
          AND ((cp.Org3 IS NULL AND @org3 IS NULL) OR cp.Org3 = @org3)
          AND cp.VigenciaInicio IS NOT NULL
          AND CONVERT(date, cp.VigenciaInicio) <= @fecha
          AND (cp.VigenciaFin IS NULL OR CONVERT(date, cp.VigenciaFin) >= @fecha)
        ORDER BY cp.Categoria
      `);

    return result.recordset.map(mapearCategoria).filter((c: CategoriaAsignada | null): c is CategoriaDisponible => c !== null);
  }
}
