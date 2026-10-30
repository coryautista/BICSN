import { ConnectionPool } from 'mssql';
import { sql } from '../../../../db/mssql.js';
import {
  RelacionActualAfiliadoOrg,
  CategoriaAsignada,
  CategoriaDisponible,
  EntradaHistorico
} from '../../domain/entities/Asignacion.js';

export interface RelacionActivaRow {
  relacion: RelacionActualAfiliadoOrg;
  categoria: CategoriaAsignada | null;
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

  async findRelacionActiva(
    interno: number | null,
    org0: string,
    org1: string,
    curp?: string | null,
    rfc?: string | null
  ): Promise<RelacionActivaRow | null> {
    const result = await this.mssqlPool.request()
      .input('interno', sql.Int, interno ?? null)
      .input('org0', sql.VarChar(30), org0)
      .input('org1', sql.VarChar(30), org1)
      .input('curp', sql.VarChar(20), curp ? String(curp).trim().toUpperCase() : null)
      .input('rfc', sql.VarChar(20), rfc ? String(rfc).trim().toUpperCase() : null)
      .query(`
        SELECT TOP 1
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
          AND (
            (@interno IS NOT NULL AND ao.interno = @interno)
            OR (
              @interno IS NULL
              AND (
                (@curp IS NOT NULL AND UPPER(LTRIM(RTRIM(a.curp))) = @curp)
                OR (@rfc IS NOT NULL AND UPPER(LTRIM(RTRIM(a.rfc))) = @rfc)
              )
            )
          )
        ORDER BY
          CASE WHEN @interno IS NOT NULL AND ao.interno = @interno THEN 0 ELSE 1 END,
          -- Prioriza la fila que tiene puesto asignado (la afiliacion base) sobre las
          -- capturas de movimiento, que se crean sin categoria.
          CASE WHEN ao.CategoriaPuestoOrgId IS NOT NULL THEN 0 ELSE 1 END,
          ao.id DESC
      `);

    const row = result.recordset[0];
    if (!row) return null;

    return {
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
    };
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
