import { ConnectionPool } from 'mssql';
import { ICategoriaPuestoOrgRepository } from '../../domain/repositories/ICategoriaPuestoOrgRepository.js';
import { CategoriaPuestoOrg, CreateCategoriaPuestoOrgData, UpdateCategoriaPuestoOrgData, ListCategoriaPuestoOrgFilters } from '../../domain/entities/CategoriaPuestoOrg.js';
import { CategoriaPuestoOrgNotFoundError, InvalidCategoriaPuestoOrgDataError } from '../../domain/errors.js';
import sql from 'mssql';

const COLUMNS = `
  c.CategoriaPuestoOrgId,
  c.Nivel,
  c.Org0,
  c.Org1,
  c.Org2,
  c.Org3,
  c.Categoria,
  c.NombreCategoria,
  c.IngresoBrutoMensual,
  c.VigenciaInicio,
  c.VigenciaFin,
  c.BaseConfianza,
  c.Porcentaje,
  c.Sindicalizado,
  c.DiasAguinaldo,
  c.DiasAguinaldoSindicalizado,
  c.CategoriaPuestoCatalogoId,
  cat.Activo AS CatalogoActivo
`;

const FROM = `
  FROM afi.CategoriaPuestoOrg c
  LEFT JOIN afi.CategoriaPuestoCatalogo cat
    ON cat.CategoriaPuestoCatalogoId = c.CategoriaPuestoCatalogoId
`;

export class CategoriaPuestoOrgRepository implements ICategoriaPuestoOrgRepository {
  constructor(private mssqlPool: ConnectionPool) {}

  private mapRowToCategoriaPuestoOrg(row: any): CategoriaPuestoOrg {
    return {
      categoriaPuestoOrgId: row.CategoriaPuestoOrgId,
      nivel: row.Nivel,
      org0: row.Org0,
      org1: row.Org1,
      org2: row.Org2,
      org3: row.Org3,
      categoria: row.Categoria,
      nombreCategoria: row.NombreCategoria,
      ingresoBrutoMensual: row.IngresoBrutoMensual,
      vigenciaInicio: row.vigenciaInicio ?? row.VigenciaInicio,
      vigenciaFin: row.vigenciaFin ?? row.VigenciaFin,
      createdAt: row.createdAt ?? null,
      updatedAt: row.updatedAt ?? null,
      createdBy: row.createdBy ?? null,
      updatedBy: row.updatedBy ?? null,
      baseConfianza: row.BaseConfianza,
      porcentaje: row.Porcentaje,
      sindicalizado: row.Sindicalizado === null || row.Sindicalizado === undefined ? null : row.Sindicalizado === 1 || row.Sindicalizado === true,
      diasAguinaldo: row.DiasAguinaldo ?? null,
      diasAguinaldoSindicalizado: row.DiasAguinaldoSindicalizado ?? null,
      categoriaPuestoCatalogoId: row.CategoriaPuestoCatalogoId ?? null,
      catalogoActivo: row.CatalogoActivo === null || row.CatalogoActivo === undefined
        ? null
        : row.CatalogoActivo === 1 || row.CatalogoActivo === true
    };
  }

  async findById(categoriaPuestoOrgId: number): Promise<CategoriaPuestoOrg | undefined> {
    const result = await this.mssqlPool.request()
      .input('categoriaPuestoOrgId', sql.BigInt, categoriaPuestoOrgId)
      .query(`
        SELECT ${COLUMNS}
        ${FROM}
        WHERE c.CategoriaPuestoOrgId = @categoriaPuestoOrgId
      `);

    if (result.recordset.length === 0) return undefined;
    return this.mapRowToCategoriaPuestoOrg(result.recordset[0]);
  }

  async findAll(filters: ListCategoriaPuestoOrgFilters = {}): Promise<CategoriaPuestoOrg[]> {
    let query = `
      SELECT ${COLUMNS}
      ${FROM}
      WHERE 1=1
    `;
    const request = this.mssqlPool.request();

    if (filters.nivel !== undefined) {
      query += ' AND c.Nivel = @nivel';
      request.input('nivel', sql.TinyInt, filters.nivel);
    }
    if (filters.org0) {
      query += ' AND c.Org0 = @org0';
      request.input('org0', sql.Char(2), filters.org0);
    }
    if (filters.org1) {
      query += ' AND c.Org1 = @org1';
      request.input('org1', sql.Char(2), filters.org1);
    }
    if (filters.org2) {
      query += ' AND c.Org2 = @org2';
      request.input('org2', sql.Char(2), filters.org2);
    }
    if (filters.org3) {
      query += ' AND c.Org3 = @org3';
      request.input('org3', sql.Char(2), filters.org3);
    }
    if (filters.vigenciaInicio) {
      query += ' AND c.VigenciaInicio = @vigenciaInicio';
      request.input('vigenciaInicio', sql.DateTime2, filters.vigenciaInicio);
    }
    if (filters.categoria) {
      query += ' AND c.Categoria = @categoria';
      request.input('categoria', sql.NVarChar(200), filters.categoria);
    }
    if (filters.soloCatalogoActivo) {
      query += ' AND c.CategoriaPuestoCatalogoId IS NOT NULL AND cat.Activo = 1';
    }

    query += ' ORDER BY c.Nivel, c.Org0, c.Org1, c.Org2, c.Org3, c.VigenciaInicio DESC, c.Categoria';

    const result = await request.query(query);
    return result.recordset.map(this.mapRowToCategoriaPuestoOrg);
  }

  async contarReferencias(categoriaPuestoOrgId: number): Promise<{
    afiliadoOrg: number;
    historico: number;
    movimientoLaboralDetalle: number;
  }> {
    const result = await this.mssqlPool.request()
      .input('categoriaPuestoOrgId', sql.BigInt, categoriaPuestoOrgId)
      .query(`
        SELECT
          (SELECT COUNT(*) FROM (
            SELECT CONCAT(ao.interno, '|', ISNULL(ao.claveOrganica0, ''), '|', ISNULL(ao.claveOrganica1, ''), '|', ISNULL(ao.claveOrganica2, ''), '|', ISNULL(ao.claveOrganica3, '')) AS K
            FROM afi.AfiliadoOrg ao
            WHERE ao.CategoriaPuestoOrgId = @categoriaPuestoOrgId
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
            WHERE v.CategoriaPuestoOrgId = @categoriaPuestoOrgId
              AND v.Estado = 'ACTIVA'
          ) asignaciones) AS afiliadoOrg,
          (SELECT COUNT(*) FROM afi.AfiliadoOrgCategoriaHistorico h
            WHERE h.CategoriaPuestoOrgIdNuevo = @categoriaPuestoOrgId
               OR h.CategoriaPuestoOrgIdAnterior = @categoriaPuestoOrgId)
          + (SELECT COUNT(*) FROM afi.AfiliadoOrgVigenteCategoriaHistorico nh
            WHERE nh.CategoriaPuestoOrgIdNuevo = @categoriaPuestoOrgId
               OR nh.CategoriaPuestoOrgIdAnterior = @categoriaPuestoOrgId) AS historico,
          (SELECT COUNT(*) FROM afi.MovimientoLaboralDetalle mld
            WHERE mld.CategoriaPuestoOrgIdNuevo = @categoriaPuestoOrgId
               OR mld.CategoriaPuestoOrgIdAnterior = @categoriaPuestoOrgId) AS movimientoLaboralDetalle
      `);

    const row = result.recordset[0];
    return {
      afiliadoOrg: Number(row.afiliadoOrg ?? 0),
      historico: Number(row.historico ?? 0),
      movimientoLaboralDetalle: Number(row.movimientoLaboralDetalle ?? 0)
    };
  }

  async create(data: CreateCategoriaPuestoOrgData): Promise<CategoriaPuestoOrg> {
    const result = await this.mssqlPool.request()
      .input('nivel', sql.TinyInt, data.nivel)
      .input('org0', sql.Char(2), data.org0)
      .input('org1', sql.Char(2), data.org1)
      .input('org2', sql.Char(2), data.org2 ?? null)
      .input('org3', sql.Char(2), data.org3 ?? null)
      .input('categoria', sql.NVarChar(200), data.categoria)
      .input('nombreCategoria', sql.NVarChar(200), data.nombreCategoria)
      .input('ingresoBrutoMensual', sql.Decimal(18, 2), data.ingresoBrutoMensual)
      .input('vigenciaInicio', sql.DateTime2, data.vigenciaInicio)
      .input('vigenciaFin', sql.DateTime2, data.vigenciaFin ?? null)
      .input('baseConfianza', sql.NVarChar(1), data.baseConfianza ?? null)
      .input('porcentaje', sql.Int, data.porcentaje ?? null)
      .input('sindicalizado', sql.Bit, data.sindicalizado ?? null)
      .input('diasAguinaldo', sql.SmallInt, data.diasAguinaldo ?? null)
      .input('diasAguinaldoSindicalizado', sql.SmallInt, data.diasAguinaldoSindicalizado ?? null)
      .query(`
        DECLARE @inserted TABLE (CategoriaPuestoOrgId BIGINT);

        INSERT INTO afi.CategoriaPuestoOrg (
          Nivel, Org0, Org1, Org2, Org3, Categoria, NombreCategoria,
          IngresoBrutoMensual, VigenciaInicio, VigenciaFin,
          BaseConfianza, Porcentaje, Sindicalizado, DiasAguinaldo, DiasAguinaldoSindicalizado
        )
        OUTPUT INSERTED.CategoriaPuestoOrgId INTO @inserted (CategoriaPuestoOrgId)
        VALUES (
          @nivel, @org0, @org1, @org2, @org3, @categoria, @nombreCategoria,
          @ingresoBrutoMensual, @vigenciaInicio, @vigenciaFin,
          @baseConfianza, @porcentaje, @sindicalizado, @diasAguinaldo, @diasAguinaldoSindicalizado
        );

        SELECT ${COLUMNS}
        ${FROM}
        INNER JOIN @inserted i ON i.CategoriaPuestoOrgId = c.CategoriaPuestoOrgId;
      `);

    return this.mapRowToCategoriaPuestoOrg(result.recordset[0]);
  }

  async update(data: UpdateCategoriaPuestoOrgData): Promise<CategoriaPuestoOrg> {
    const existing = await this.findById(data.categoriaPuestoOrgId);
    if (!existing) {
      throw new CategoriaPuestoOrgNotFoundError(data.categoriaPuestoOrgId);
    }
    const esVersionada = existing.categoriaPuestoCatalogoId !== null;

    const sets: string[] = [];
    const request = this.mssqlPool.request()
      .input('categoriaPuestoOrgId', sql.BigInt, data.categoriaPuestoOrgId)
      .input('esVersionada', sql.Bit, esVersionada ? 1 : 0);

    if (data.nombreCategoria !== undefined) {
      request.input('nombreCategoria', sql.NVarChar(200), data.nombreCategoria);
      sets.push('NombreCategoria = @nombreCategoria');
    }
    if (data.ingresoBrutoMensual !== undefined) {
      request.input('ingresoBrutoMensual', sql.Decimal(18, 2), data.ingresoBrutoMensual);
      sets.push('IngresoBrutoMensual = @ingresoBrutoMensual');
    }
    if (data.vigenciaFin !== undefined) {
      request.input('vigenciaFin', sql.DateTime2, data.vigenciaFin);
      sets.push('VigenciaFin = @vigenciaFin');
    }
    if (data.baseConfianza !== undefined) {
      request.input('baseConfianza', sql.NVarChar(1), data.baseConfianza);
      sets.push('BaseConfianza = @baseConfianza');
    }
    if (data.porcentaje !== undefined) {
      request.input('porcentaje', sql.Int, data.porcentaje);
      sets.push('Porcentaje = @porcentaje');
    }
    if (data.sindicalizado !== undefined) {
      request.input('sindicalizado', sql.Bit, data.sindicalizado);
      sets.push('Sindicalizado = @sindicalizado');
    }
    if (data.diasAguinaldo !== undefined) {
      request.input('diasAguinaldo', sql.SmallInt, data.diasAguinaldo);
      sets.push('DiasAguinaldo = @diasAguinaldo');
    }
    if (data.diasAguinaldoSindicalizado !== undefined) {
      request.input('diasAguinaldoSindicalizado', sql.SmallInt, data.diasAguinaldoSindicalizado);
      sets.push('DiasAguinaldoSindicalizado = @diasAguinaldoSindicalizado');
    }

    if (sets.length === 0) {
      throw new InvalidCategoriaPuestoOrgDataError('body', 'Debe proporcionar al menos un campo para actualizar');
    }

    // La tabla tiene triggers: sin OUTPUT directo. Para categorias versionadas el
    // trigger exige contexto autorizado; se limpia al inicio (residuo de pool) y
    // al final del batch. Riesgo residual documentado en el plan del modulo.
    const result = await request.query(`
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoAllowUpdate', @value = NULL;
      IF @esVersionada = 1
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoAllowUpdate', @value = 1;

      UPDATE c
      SET ${sets.join(', ')}
      FROM afi.CategoriaPuestoOrg c
      WHERE c.CategoriaPuestoOrgId = @categoriaPuestoOrgId;

      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoAllowUpdate', @value = NULL;

      SELECT ${COLUMNS}
      ${FROM}
      WHERE c.CategoriaPuestoOrgId = @categoriaPuestoOrgId;
    `);

    if (result.recordset.length === 0) {
      throw new CategoriaPuestoOrgNotFoundError(data.categoriaPuestoOrgId);
    }

    return this.mapRowToCategoriaPuestoOrg(result.recordset[0]);
  }

  async delete(categoriaPuestoOrgId: number): Promise<number> {
    const result = await this.mssqlPool.request()
      .input('categoriaPuestoOrgId', sql.BigInt, categoriaPuestoOrgId)
      .query(`
        DELETE FROM afi.CategoriaPuestoOrg
        WHERE CategoriaPuestoOrgId = @categoriaPuestoOrgId;
        SELECT @@ROWCOUNT AS eliminados;
      `);

    const eliminados = Number(result.recordset[0]?.eliminados ?? 0);
    if (eliminados === 0) {
      throw new CategoriaPuestoOrgNotFoundError(categoriaPuestoOrgId);
    }

    return categoriaPuestoOrgId;
  }
}
