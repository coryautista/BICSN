import { ConnectionPool, Transaction } from 'mssql';
import { sql } from '../../../../db/mssql.js';
import {
  RelacionActualAfiliadoOrg,
  CategoriaAsignada,
  CategoriaDisponible,
  EntradaHistorico,
  MovimientoPendienteResumen,
  MovimientoConDetalle,
  AfiliadoOrgBasico
} from '../../domain/entities/Asignacion.js';

export interface RelacionActivaRow {
  relacion: RelacionActualAfiliadoOrg;
  categoria: CategoriaAsignada | null;
}

export interface RelacionBusquedaRow {
  interno: number;
  afiliadoOrgId: number;
  afiliadoId: number;
  folio: number | null;
  categoriaPuestoOrgId: number | null;
  categoria: string | null;
  nombreCategoria: string | null;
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
    categoriaPuestoCatalogoId: row.CategoriaPuestoCatalogoId ?? null,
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
      SELECT ao.interno, ao.id AS afiliadoOrgId, ao.afiliadoId, a.folio,
              cp.CategoriaPuestoOrgId AS categoriaPuestoOrgId,
             cp.Categoria AS categoria, cp.NombreCategoria AS nombreCategoria
      FROM afi.AfiliadoOrg ao
      LEFT JOIN afi.Afiliado a ON a.id = ao.afiliadoId
      LEFT JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId = ao.CategoriaPuestoOrgId
      WHERE ao.activo = 1 AND ao.claveOrganica0 = @org0 AND ao.claveOrganica1 = @org1
        AND ao.interno IN (${parametros.join(', ')})
      ORDER BY ao.id DESC
    `);
    return result.recordset;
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
          ao.id AS AfiliadoOrgId,
          ao.afiliadoId,
          ao.claveOrganica0, ao.claveOrganica1, ao.claveOrganica2, ao.claveOrganica3,
          ao.interno AS InternoOrg,
          ao.sueldo, ao.porcentaje, ao.bc, ao.otrasPrestaciones, ao.quinquenios, ao.activo,
          a.folio, a.curp, a.rfc, a.interno AS AfiliadoInterno,
          LTRIM(RTRIM(CONCAT(a.nombre, ' ', a.apellidoPaterno, ' ', a.apellidoMaterno))) AS Nombre,
          cp.CategoriaPuestoOrgId, cp.Categoria, cp.NombreCategoria,
          cp.IngresoBrutoMensual, cp.Porcentaje AS CatPorcentaje, cp.BaseConfianza,
          cp.VigenciaInicio AS VigenciaInicioCat, cp.VigenciaFin AS VigenciaFinCat,
          cp.CategoriaPuestoCatalogoId,
          cat.Activo AS CatalogoActivo,
          cat.AnioVigencia, cat.LetraVersion
        FROM afi.AfiliadoOrg ao
        INNER JOIN afi.Afiliado a ON a.id = ao.afiliadoId
        LEFT JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId = ao.CategoriaPuestoOrgId
        LEFT JOIN afi.CategoriaPuestoCatalogo cat ON cat.CategoriaPuestoCatalogoId = cp.CategoriaPuestoCatalogoId
        WHERE ao.claveOrganica0 = @org0
          AND ao.claveOrganica1 = @org1
          AND ao.activo = 1
          AND ao.interno = @interno
        ORDER BY
          -- Prioriza la fila que tiene puesto asignado (la afiliacion base) sobre las
          -- capturas de movimiento, que se crean sin categoria.
          CASE WHEN cp.CategoriaPuestoOrgId IS NOT NULL THEN 0 ELSE 1 END,
          ao.id DESC
      `);

    return result.recordset.map((row: any) => ({
      relacion: {
        afiliadoOrgId: Number(row.AfiliadoOrgId),
        afiliadoId: Number(row.afiliadoId),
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
        activo: row.activo === 1 || row.activo === true
      },
      categoria: mapearCategoria(row)
    }));
  }

  async findMovimientoPendiente(afiliadoId: number): Promise<MovimientoPendienteResumen | null> {
    const result = await this.mssqlPool.request()
      .input('afiliadoId', sql.Int, afiliadoId)
      .query(`
        SELECT TOP 1
          m.id, m.quincenaId, m.tipoMovimientoId, m.fechaMovimiento, m.estatus
        FROM afi.Movimiento m
        INNER JOIN afi.MovimientoLaboralDetalle d ON d.MovimientoId = m.id
        INNER JOIN afi.AfiliadoOrg ao ON ao.id = d.AfiliadoOrgId
        WHERE m.afiliadoId = @afiliadoId
          AND m.tipoMovimientoId = 5
          AND m.estatus = 'A'
          AND ao.activo = 1
          AND NOT (
            d.CategoriaPuestoOrgIdNuevo IS NOT NULL
            AND ao.CategoriaPuestoOrgId = d.CategoriaPuestoOrgIdNuevo
            AND ABS(ISNULL(ao.sueldo, 0) - ISNULL(d.SueldoNuevo, 0)) <= 0.01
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
      .query(`
        SELECT
          ao.id AS AfiliadoOrgId, ao.afiliadoId, ao.interno,
          ao.claveOrganica0, ao.claveOrganica1, ao.claveOrganica2, ao.claveOrganica3,
          ao.sueldo, ao.porcentaje, ao.bc, ao.activo,
          ao.CategoriaPuestoOrgId
        FROM afi.AfiliadoOrg ao
        WHERE ao.id = @afiliadoOrgId
      `);

    const row = result.recordset[0];
    if (!row) return null;
    return {
      afiliadoOrgId: Number(row.AfiliadoOrgId),
      afiliadoId: Number(row.afiliadoId),
      interno: row.interno === null || row.interno === undefined ? null : Number(row.interno),
      claveOrganica0: row.claveOrganica0 ?? null,
      claveOrganica1: row.claveOrganica1 ?? null,
      claveOrganica2: row.claveOrganica2 ?? null,
      claveOrganica3: row.claveOrganica3 ?? null,
      sueldo: row.sueldo === null || row.sueldo === undefined ? null : Number(row.sueldo),
      porcentaje: row.porcentaje === null || row.porcentaje === undefined ? null : Number(row.porcentaje),
      bc: row.bc ?? null,
      activo: row.activo === 1 || row.activo === true,
      categoriaPuestoOrgId: row.CategoriaPuestoOrgId === null || row.CategoriaPuestoOrgId === undefined
        ? null
        : Number(row.CategoriaPuestoOrgId)
    };
  }

  /**
   * Lee la relación dentro de la transacción tomando bloqueo de fila, para que
   * la validación de estado previo y la actualización sean atómicas.
   */
  async findAfiliadoOrgBasicoForUpdate(
    transaction: Transaction,
    afiliadoOrgId: number
  ): Promise<AfiliadoOrgBasico | null> {
    const result = await new sql.Request(transaction)
      .input('afiliadoOrgId', sql.BigInt, afiliadoOrgId)
      .query(`
        SELECT
          ao.id AS AfiliadoOrgId, ao.afiliadoId, ao.interno,
          ao.claveOrganica0, ao.claveOrganica1, ao.claveOrganica2, ao.claveOrganica3,
          ao.sueldo, ao.porcentaje, ao.bc, ao.activo,
          ao.CategoriaPuestoOrgId
        FROM afi.AfiliadoOrg ao WITH (UPDLOCK, ROWLOCK)
        WHERE ao.id = @afiliadoOrgId
      `);

    const row = result.recordset[0];
    if (!row) return null;
    return {
      afiliadoOrgId: Number(row.AfiliadoOrgId),
      afiliadoId: Number(row.afiliadoId),
      interno: row.interno === null || row.interno === undefined ? null : Number(row.interno),
      claveOrganica0: row.claveOrganica0 ?? null,
      claveOrganica1: row.claveOrganica1 ?? null,
      claveOrganica2: row.claveOrganica2 ?? null,
      claveOrganica3: row.claveOrganica3 ?? null,
      sueldo: row.sueldo === null || row.sueldo === undefined ? null : Number(row.sueldo),
      porcentaje: row.porcentaje === null || row.porcentaje === undefined ? null : Number(row.porcentaje),
      bc: row.bc ?? null,
      activo: row.activo === 1 || row.activo === true,
      categoriaPuestoOrgId: row.CategoriaPuestoOrgId === null || row.CategoriaPuestoOrgId === undefined
        ? null
        : Number(row.CategoriaPuestoOrgId)
    };
  }

  /**
   * Establece el contexto de sesión que consume el trigger
   * TR_AfiliadoOrg_CategoriaVersionada. Debe ejecutarse en su propio request
   * sobre la misma transacción/conexión y limpiarse al terminar.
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

  async findHistorico(afiliadoOrgId: number, top: number = 20): Promise<EntradaHistorico[]> {
    const result = await this.mssqlPool.request()
      .input('afiliadoOrgId', sql.BigInt, afiliadoOrgId)
      .input('top', sql.Int, top)
      .query(`
        SELECT TOP (@top)
          h.AfiliadoOrgCategoriaHistoricoId,
          h.FechaEfectiva,
          h.Motivo,
          h.CreatedBy,
          h.CreatedAt,
          ca.Categoria AS CategoriaAnterior,
          cn.Categoria AS CategoriaNueva
        FROM afi.AfiliadoOrgCategoriaHistorico h
        LEFT JOIN afi.CategoriaPuestoOrg ca ON ca.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdAnterior
        LEFT JOIN afi.CategoriaPuestoOrg cn ON cn.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdNuevo
        WHERE h.AfiliadoOrgId = @afiliadoOrgId
        ORDER BY h.AfiliadoOrgCategoriaHistoricoId DESC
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
