import { ConnectionPool } from 'mssql';
import { sql } from '../../../../db/mssql.js';
import {
  CatalogoPuesto,
  CategoriaCatalogo
} from '../../domain/entities/CatalogoPuesto.js';

export class CatalogoPuestoRepository {
  constructor(private mssqlPool: ConnectionPool) {}

  async findCatalogos(org0: string, org1: string): Promise<CatalogoPuesto[]> {
    const result = await this.mssqlPool.request()
      .input('org0', sql.VarChar(2), org0)
      .input('org1', sql.VarChar(2), org1)
      .query(`
        SELECT
          c.CategoriaPuestoCatalogoId,
          c.Org0, c.Org1, c.Org2, c.Org3,
          c.AnioVigencia, c.NumeroVersion, c.LetraVersion,
          c.VigenciaInicio, c.VigenciaFin, c.Activo,
          c.CategoriaPuestoCatalogoOrigenId AS OrigenId,
          c.CreatedAt, c.CreatedBy,
          (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg x
            WHERE x.CategoriaPuestoCatalogoId = c.CategoriaPuestoCatalogoId) AS Categorias,
          (SELECT COUNT(*) FROM (
              SELECT CONCAT(ao.interno, '|', ISNULL(ao.claveOrganica0, ''), '|', ISNULL(ao.claveOrganica1, ''), '|', ISNULL(ao.claveOrganica2, ''), '|', ISNULL(ao.claveOrganica3, '')) AS K
              FROM afi.AfiliadoOrg ao
              JOIN afi.CategoriaPuestoOrg x ON x.CategoriaPuestoOrgId = ao.CategoriaPuestoOrgId
             WHERE x.CategoriaPuestoCatalogoId = c.CategoriaPuestoCatalogoId
               AND ao.activo = 1
               AND NOT EXISTS (
                 SELECT 1 FROM afi.AfiliadoOrgVigente vx
                 WHERE vx.Interno = ao.interno
                   AND ISNULL(vx.ClaveOrganica0, '') = ISNULL(ao.claveOrganica0, '')
                   AND ISNULL(vx.ClaveOrganica1, '') = ISNULL(ao.claveOrganica1, '')
                   AND ISNULL(vx.ClaveOrganica2, '') = ISNULL(ao.claveOrganica2, '')
                   AND ISNULL(vx.ClaveOrganica3, '') = ISNULL(ao.claveOrganica3, '')
               )
             UNION
              SELECT CONCAT(v.Interno, '|', ISNULL(v.ClaveOrganica0, ''), '|', ISNULL(v.ClaveOrganica1, ''), '|', ISNULL(v.ClaveOrganica2, ''), '|', ISNULL(v.ClaveOrganica3, '')) AS K
              FROM afi.AfiliadoOrgVigente v
              JOIN afi.CategoriaPuestoOrg x ON x.CategoriaPuestoOrgId = v.CategoriaPuestoOrgId
             WHERE x.CategoriaPuestoCatalogoId = c.CategoriaPuestoCatalogoId
               AND v.Estado = 'ACTIVA'
          ) asignaciones) AS Asignaciones
        FROM afi.CategoriaPuestoCatalogo c
        WHERE c.Org0 = @org0 AND c.Org1 = @org1
        ORDER BY c.AnioVigencia, c.NumeroVersion
      `);

    return result.recordset.map((row: any) => ({
      categoriaPuestoCatalogoId: Number(row.CategoriaPuestoCatalogoId),
      org0: row.Org0,
      org1: row.Org1,
      org2: row.Org2 ?? null,
      org3: row.Org3 ?? null,
      anioVigencia: Number(row.AnioVigencia),
      numeroVersion: Number(row.NumeroVersion),
      letraVersion: String(row.LetraVersion ?? '').trim(),
      vigenciaInicio: row.VigenciaInicio ? new Date(row.VigenciaInicio).toISOString().split('T')[0] : '',
      vigenciaFin: row.VigenciaFin ? new Date(row.VigenciaFin).toISOString().split('T')[0] : null,
      activo: row.Activo === 1 || row.Activo === true,
      origenId: row.OrigenId ?? null,
      createdAt: row.CreatedAt ? new Date(row.CreatedAt).toISOString() : null,
      createdBy: row.CreatedBy ?? null,
      categorias: Number(row.Categorias ?? 0),
      asignaciones: Number(row.Asignaciones ?? 0),
    }));
  }

  async findCatalogoById(catalogoId: number): Promise<CatalogoPuesto | null> {
    const catalogos = await this.findCatalogosPorId(catalogoId);
    return catalogos;
  }

  private async findCatalogosPorId(catalogoId: number): Promise<CatalogoPuesto | null> {
    const result = await this.mssqlPool.request()
      .input('id', sql.BigInt, catalogoId)
      .query(`
        SELECT
          c.CategoriaPuestoCatalogoId, c.Org0, c.Org1, c.Org2, c.Org3,
          c.AnioVigencia, c.NumeroVersion, c.LetraVersion,
          c.VigenciaInicio, c.VigenciaFin, c.Activo,
          c.CategoriaPuestoCatalogoOrigenId AS OrigenId,
          c.CreatedAt, c.CreatedBy,
          (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg x
            WHERE x.CategoriaPuestoCatalogoId = c.CategoriaPuestoCatalogoId) AS Categorias,
          (SELECT COUNT(*) FROM (
              SELECT CONCAT(ao.interno, '|', ISNULL(ao.claveOrganica0, ''), '|', ISNULL(ao.claveOrganica1, ''), '|', ISNULL(ao.claveOrganica2, ''), '|', ISNULL(ao.claveOrganica3, '')) AS K
              FROM afi.AfiliadoOrg ao
              JOIN afi.CategoriaPuestoOrg x ON x.CategoriaPuestoOrgId = ao.CategoriaPuestoOrgId
             WHERE x.CategoriaPuestoCatalogoId = c.CategoriaPuestoCatalogoId
               AND ao.activo = 1
               AND NOT EXISTS (
                 SELECT 1 FROM afi.AfiliadoOrgVigente vx
                 WHERE vx.Interno = ao.interno
                   AND ISNULL(vx.ClaveOrganica0, '') = ISNULL(ao.claveOrganica0, '')
                   AND ISNULL(vx.ClaveOrganica1, '') = ISNULL(ao.claveOrganica1, '')
                   AND ISNULL(vx.ClaveOrganica2, '') = ISNULL(ao.claveOrganica2, '')
                   AND ISNULL(vx.ClaveOrganica3, '') = ISNULL(ao.claveOrganica3, '')
               )
             UNION
              SELECT CONCAT(v.Interno, '|', ISNULL(v.ClaveOrganica0, ''), '|', ISNULL(v.ClaveOrganica1, ''), '|', ISNULL(v.ClaveOrganica2, ''), '|', ISNULL(v.ClaveOrganica3, '')) AS K
              FROM afi.AfiliadoOrgVigente v
              JOIN afi.CategoriaPuestoOrg x ON x.CategoriaPuestoOrgId = v.CategoriaPuestoOrgId
             WHERE x.CategoriaPuestoCatalogoId = c.CategoriaPuestoCatalogoId
               AND v.Estado = 'ACTIVA'
          ) asignaciones) AS Asignaciones
        FROM afi.CategoriaPuestoCatalogo c
        WHERE c.CategoriaPuestoCatalogoId = @id
      `);
    const row = result.recordset[0];
    if (!row) return null;
    return {
      categoriaPuestoCatalogoId: Number(row.CategoriaPuestoCatalogoId),
      org0: row.Org0,
      org1: row.Org1,
      org2: row.Org2 ?? null,
      org3: row.Org3 ?? null,
      anioVigencia: Number(row.AnioVigencia),
      numeroVersion: Number(row.NumeroVersion),
      letraVersion: String(row.LetraVersion ?? '').trim(),
      vigenciaInicio: row.VigenciaInicio ? new Date(row.VigenciaInicio).toISOString().split('T')[0] : '',
      vigenciaFin: row.VigenciaFin ? new Date(row.VigenciaFin).toISOString().split('T')[0] : null,
      activo: row.Activo === 1 || row.Activo === true,
      origenId: row.OrigenId ?? null,
      createdAt: row.CreatedAt ? new Date(row.CreatedAt).toISOString() : null,
      createdBy: row.CreatedBy ?? null,
      categorias: Number(row.Categorias ?? 0),
      asignaciones: Number(row.Asignaciones ?? 0),
    };
  }

  async findCategorias(catalogoId: number): Promise<CategoriaCatalogo[]> {
    const result = await this.mssqlPool.request()
      .input('id', sql.BigInt, catalogoId)
      .query(`
        SELECT
          x.CategoriaPuestoOrgId, x.Nivel, x.Org0, x.Org1, x.Org2, x.Org3,
          x.Categoria, x.NombreCategoria, x.IngresoBrutoMensual,
          x.VigenciaInicio, x.VigenciaFin, x.BaseConfianza, x.Porcentaje,
          x.Sindicalizado, x.DiasAguinaldo, x.DiasAguinaldoSindicalizado,
          (SELECT COUNT(*) FROM (
              SELECT CONCAT(ao.interno, '|', ISNULL(ao.claveOrganica0, ''), '|', ISNULL(ao.claveOrganica1, ''), '|', ISNULL(ao.claveOrganica2, ''), '|', ISNULL(ao.claveOrganica3, '')) AS K
              FROM afi.AfiliadoOrg ao
             WHERE ao.CategoriaPuestoOrgId = x.CategoriaPuestoOrgId
               AND ao.activo = 1
               AND NOT EXISTS (
                 SELECT 1 FROM afi.AfiliadoOrgVigente vx
                 WHERE vx.Interno = ao.interno
                   AND ISNULL(vx.ClaveOrganica0, '') = ISNULL(ao.claveOrganica0, '')
                   AND ISNULL(vx.ClaveOrganica1, '') = ISNULL(ao.claveOrganica1, '')
                   AND ISNULL(vx.ClaveOrganica2, '') = ISNULL(ao.claveOrganica2, '')
                   AND ISNULL(vx.ClaveOrganica3, '') = ISNULL(ao.claveOrganica3, '')
               )
             UNION
              SELECT CONCAT(v.Interno, '|', ISNULL(v.ClaveOrganica0, ''), '|', ISNULL(v.ClaveOrganica1, ''), '|', ISNULL(v.ClaveOrganica2, ''), '|', ISNULL(v.ClaveOrganica3, '')) AS K
              FROM afi.AfiliadoOrgVigente v
             WHERE v.CategoriaPuestoOrgId = x.CategoriaPuestoOrgId
               AND v.Estado = 'ACTIVA'
          ) asignaciones) AS Asignaciones
        FROM afi.CategoriaPuestoOrg x
        WHERE x.CategoriaPuestoCatalogoId = @id
        ORDER BY x.Categoria
      `);

    return result.recordset.map((row: any) => ({
      categoriaPuestoOrgId: Number(row.CategoriaPuestoOrgId),
      nivel: Number(row.Nivel),
      org0: row.Org0,
      org1: row.Org1,
      org2: row.Org2 ?? null,
      org3: row.Org3 ?? null,
      categoria: row.Categoria,
      nombreCategoria: row.NombreCategoria,
      ingresoBrutoMensual: Number(row.IngresoBrutoMensual),
      vigenciaInicio: row.VigenciaInicio ? new Date(row.VigenciaInicio).toISOString().split('T')[0] : '',
      vigenciaFin: row.VigenciaFin ? new Date(row.VigenciaFin).toISOString().split('T')[0] : null,
      baseConfianza: row.BaseConfianza ?? null,
      porcentaje: row.Porcentaje ?? null,
      sindicalizado: row.Sindicalizado === null || row.Sindicalizado === undefined
        ? null
        : row.Sindicalizado === 1 || row.Sindicalizado === true,
      diasAguinaldo: row.DiasAguinaldo ?? null,
      diasAguinaldoSindicalizado: row.DiasAguinaldoSindicalizado ?? null,
      asignaciones: Number(row.Asignaciones ?? 0),
    }));
  }

  async siguienteNumeroVersion(
    executor: { request: () => any },
    org0: string,
    org1: string,
    org2: string | null,
    org3: string | null,
    anio: number
  ): Promise<number> {
    const result = await executor.request()
      .input('org0', sql.VarChar(2), org0)
      .input('org1', sql.VarChar(2), org1)
      .input('org2', sql.VarChar(2), org2)
      .input('org3', sql.VarChar(2), org3)
      .input('anio', sql.SmallInt, anio)
      .query(`
        SELECT ISNULL(MAX(NumeroVersion), 0) + 1 AS siguiente
        FROM afi.CategoriaPuestoCatalogo
        WHERE Org0 = @org0 AND Org1 = @org1
          AND ISNULL(Org2,'') = ISNULL(@org2,'')
          AND ISNULL(Org3,'') = ISNULL(@org3,'')
          AND AnioVigencia = @anio
      `);
    return Number(result.recordset[0]?.siguiente ?? 1);
  }
}
