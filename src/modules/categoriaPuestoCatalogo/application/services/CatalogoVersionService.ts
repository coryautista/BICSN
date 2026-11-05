import { createHash } from 'node:crypto';
import { connectDatabase, sql } from '../../../../db/mssql.js';
import { CatalogoPuestoRepository } from '../../infrastructure/persistence/CatalogoPuestoRepository.js';
import {
  CatalogoPuestoConflictError,
  CatalogoPuestoNotFoundError,
  CatalogoPuestoValidationError
} from '../../domain/errors.js';
import {
  CategoriaCatalogo,
  CategoriaModificacion,
  GenerarVersionCatalogoInput,
  VistaPreviaVersion
} from '../../domain/entities/CatalogoPuesto.js';

function sha256(valor: unknown): string {
  return createHash('sha256').update(JSON.stringify(valor)).digest('hex').toUpperCase();
}

function normalizar(valor: string): string {
  return String(valor ?? '').trim().toUpperCase();
}

function fechaIso(fecha: Date): string {
  return fecha.toISOString().split('T')[0];
}

export class CatalogoVersionService {
  constructor(private catalogoPuestoRepo: CatalogoPuestoRepository) {}

  async calcularVistaPrevia(input: GenerarVersionCatalogoInput): Promise<VistaPreviaVersion> {
    const origen = await this.catalogoPuestoRepo.findCatalogoById(input.origenCatalogoId);
    if (!origen) {
      throw new CatalogoPuestoNotFoundError(input.origenCatalogoId);
    }
    if (!origen.activo) {
      throw new CatalogoPuestoConflictError(
        'La version de origen no esta activa; solo se puede versionar la version activa.',
        { origenCatalogoId: origen.categoriaPuestoCatalogoId },
      );
    }

    const categorias = await this.catalogoPuestoRepo.findCategorias(origen.categoriaPuestoCatalogoId);
    const porId = new Map(categorias.map((c) => [c.categoriaPuestoOrgId, c]));

    const bloqueos: string[] = [];
    const avisos: string[] = [];

    const retiradasIds = new Set(input.retiradas ?? []);
    const modificadasMap = new Map<number, CategoriaModificacion>();
    for (const modificacion of input.modificadas ?? []) {
      if (!porId.has(modificacion.categoriaPuestoOrgId)) {
        bloqueos.push(
          `La categoria ${modificacion.categoriaPuestoOrgId} no pertenece a la version de origen`,
        );
        continue;
      }
      modificadasMap.set(modificacion.categoriaPuestoOrgId, modificacion);
    }

    const retiradas: VistaPreviaVersion['retiradas'] = [];
    for (const id of retiradasIds) {
      const categoria = porId.get(id);
      if (!categoria) {
        bloqueos.push(`La categoria ${id} no pertenece a la version de origen`);
        continue;
      }
      if (modificadasMap.has(id)) {
        bloqueos.push(
          `La categoria ${categoria.categoria} no puede modificarse y retirarse a la vez`,
        );
        continue;
      }
      retiradas.push({
        origenId: categoria.categoriaPuestoOrgId,
        categoria: categoria.categoria,
        nombreCategoria: categoria.nombreCategoria,
        asignaciones: categoria.asignaciones,
        bloqueada: categoria.asignaciones > 0,
      });
      if (categoria.asignaciones > 0) {
        bloqueos.push(
          `No se puede retirar "${categoria.categoria}": ${categoria.asignaciones} afiliado(s) lo tienen asignado. Reasigna su puesto primero.`,
        );
      }
    }

    const agregadas = input.agregadas ?? [];
    const normalizadasExistentes = new Set(categorias.map((c) => normalizar(c.categoria)));
    for (const nueva of agregadas) {
      if (normalizadasExistentes.has(normalizar(nueva.categoria))) {
        bloqueos.push(`La categoria "${nueva.categoria}" ya existe en la version de origen`);
      }
      if (nueva.ingresoBrutoMensual <= 0) {
        bloqueos.push(
          `La categoria agregada "${nueva.categoria}" necesita un ingreso bruto mayor a 0`,
        );
      }
    }

    const conservadas: VistaPreviaVersion['conservadas'] = [];
    const modificadas: VistaPreviaVersion['modificadas'] = [];
    let asignacionesRemapeadas = 0;

    for (const categoria of categorias) {
      if (retiradasIds.has(categoria.categoriaPuestoOrgId)) continue;
      const modificacion = modificadasMap.get(categoria.categoriaPuestoOrgId);
      if (modificacion) {
        modificadas.push({
          origenId: categoria.categoriaPuestoOrgId,
          categoria: categoria.categoria,
          antes: this.describir(categoria),
          despues: this.describir({
            ...categoria,
            ...this.aplicarModificacion(categoria, modificacion),
          }),
          asignaciones: categoria.asignaciones,
        });
        asignacionesRemapeadas += categoria.asignaciones;
      } else {
        conservadas.push({
          origenId: categoria.categoriaPuestoOrgId,
          categoria: categoria.categoria,
          nombreCategoria: categoria.nombreCategoria,
          ingresoBrutoMensual: categoria.ingresoBrutoMensual,
          porcentaje: categoria.porcentaje,
          asignaciones: categoria.asignaciones,
        });
        asignacionesRemapeadas += categoria.asignaciones;
      }
    }

    const asignacionesEnRetiradas = retiradas.reduce((acc, r) => acc + r.asignaciones, 0);
    if (asignacionesEnRetiradas > 0) {
      avisos.push(
        `${asignacionesEnRetiradas} afiliado(s) estan asignados a categorias retiradas; la activacion se bloqueara hasta reasignarlos.`,
      );
    }

    const pool = await connectDatabase();
    const numeroVersion = await this.catalogoPuestoRepo.siguienteNumeroVersion(
      pool,
      origen.org0,
      origen.org1,
      origen.org2,
      origen.org3,
      input.anioVigencia,
    );

    const vigenciaInicio = new Date(`${input.vigenciaInicio}T00:00:00Z`);
    const vigenciaFinPrevia = new Date(vigenciaInicio.getTime() - 24 * 60 * 60 * 1000);

    return {
      origen,
      nuevaVersion: {
        anioVigencia: input.anioVigencia,
        numeroVersion,
        letraVersion: String.fromCharCode(64 + numeroVersion),
        vigenciaInicio: fechaIso(vigenciaInicio),
        vigenciaFinPrevia: fechaIso(vigenciaFinPrevia),
      },
      conservadas,
      modificadas,
      agregadas,
      retiradas,
      bloqueos,
      avisos,
      resumen: {
        totalCategorias: categorias.length,
        copiadas: conservadas.length + modificadas.length,
        modificadas: modificadas.length,
        agregadas: agregadas.length,
        retiradas: retiradas.length,
        asignacionesRemapeadas,
        asignacionesEnRetiradas,
      },
    };
  }

  private describir(categoria: CategoriaCatalogo): Record<string, unknown> {
    return {
      categoria: categoria.categoria,
      nombreCategoria: categoria.nombreCategoria,
      ingresoBrutoMensual: categoria.ingresoBrutoMensual,
      porcentaje: categoria.porcentaje,
      baseConfianza: categoria.baseConfianza,
      vigenciaInicio: categoria.vigenciaInicio,
      vigenciaFin: categoria.vigenciaFin,
    };
  }

  private aplicarModificacion(
    categoria: CategoriaCatalogo,
    modificacion: CategoriaModificacion,
  ): Partial<CategoriaCatalogo> {
    const cambios: Partial<CategoriaCatalogo> = {};
    if (modificacion.nombreCategoria !== undefined) {
      cambios.nombreCategoria = modificacion.nombreCategoria;
    }
    if (modificacion.ingresoBrutoMensual !== undefined) {
      cambios.ingresoBrutoMensual = modificacion.ingresoBrutoMensual;
    }
    if (modificacion.porcentaje !== undefined) cambios.porcentaje = modificacion.porcentaje;
    if (modificacion.baseConfianza !== undefined) cambios.baseConfianza = modificacion.baseConfianza;
    if (modificacion.vigenciaInicio !== undefined) {
      cambios.vigenciaInicio = modificacion.vigenciaInicio;
    }
    if (modificacion.vigenciaFin !== undefined) cambios.vigenciaFin = modificacion.vigenciaFin;
    if (modificacion.sindicalizado !== undefined) cambios.sindicalizado = modificacion.sindicalizado;
    if (modificacion.diasAguinaldo !== undefined) cambios.diasAguinaldo = modificacion.diasAguinaldo;
    if (modificacion.diasAguinaldoSindicalizado !== undefined) {
      cambios.diasAguinaldoSindicalizado = modificacion.diasAguinaldoSindicalizado;
    }
    return cambios;
  }

  /**
   * Aplica la nueva version: crea cabecera, copia categorias con IDs nuevos,
   * cierra la version de origen y remapea las afiliaciones (el trigger registra
   * el historico de cada cambio).
   */
  async aplicarVersion(input: GenerarVersionCatalogoInput): Promise<{
    resumen: VistaPreviaVersion['resumen'];
    nuevaVersion: VistaPreviaVersion['nuevaVersion'];
    categoriasCopiadas: number;
    afiliacionesRemapeadas: number;
    versionCerrada: number;
  }> {
    const previa = await this.calcularVistaPrevia(input);
    if (previa.bloqueos.length > 0) {
      throw new CatalogoPuestoConflictError(
        `No se puede activar la version: ${previa.bloqueos.join(' | ')}`,
        { bloqueos: previa.bloqueos },
      );
    }

    const pool = await connectDatabase();
    const transaction = pool.transaction();
    try {
      await transaction.begin();
      const lock = await transaction.request()
        .input(
          'lockName',
          sql.NVarChar(255),
          `CATEGORIA-PUESTO-${previa.origen.org0}-${previa.origen.org1}-${previa.origen.org2 ?? ''}-${previa.origen.org3 ?? ''}`,
        )
        .query(
          `DECLARE @result INT;
           EXEC @result = sys.sp_getapplock @Resource=@lockName, @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=15000;
           SELECT @result AS resultado;`,
        );
      if (Number(lock.recordset[0]?.resultado ?? -1) < 0) {
        throw new CatalogoPuestoConflictError(
          'No se pudo obtener el lock de la organica; reintente.',
        );
      }

      const numeroVersion = await this.catalogoPuestoRepo.siguienteNumeroVersion(
        transaction,
        previa.origen.org0,
        previa.origen.org1,
        previa.origen.org2,
        previa.origen.org3,
        previa.nuevaVersion.anioVigencia,
      );
      const letraVersion = String.fromCharCode(64 + numeroVersion);

      const categoriasOrigen = await this.catalogoPuestoRepo.findCategorias(
        previa.origen.categoriaPuestoCatalogoId,
      );
      const modificadasMap = new Map<number, CategoriaModificacion>();
      for (const m of input.modificadas ?? []) {
        modificadasMap.set(m.categoriaPuestoOrgId, m);
      }

      const vigInicio = previa.nuevaVersion.vigenciaInicio;
      const fechaCorte = input.fechaCorte ?? vigInicio;

      const copiadas = categoriasOrigen.filter(
        (c) => !(input.retiradas ?? []).includes(c.categoriaPuestoOrgId),
      );
      const agregadas = input.agregadas ?? [];

      const hashTabulador = sha256([
        ...copiadas.map((c) => ({ ...c, categoriaPuestoOrgId: undefined })),
        ...agregadas,
      ]);
      const hashAsignaciones = sha256(
        copiadas.map((c) => ({ id: c.categoriaPuestoOrgId, n: c.asignaciones })),
      );

      const catalogoResult = await transaction.request()
        .input('org0', sql.VarChar(2), previa.origen.org0)
        .input('org1', sql.VarChar(2), previa.origen.org1)
        .input('org2', sql.VarChar(2), previa.origen.org2)
        .input('org3', sql.VarChar(2), previa.origen.org3)
        .input('anio', sql.SmallInt, previa.nuevaVersion.anioVigencia)
        .input('numero', sql.SmallInt, numeroVersion)
        .input('vigInicio', sql.Date, new Date(`${vigInicio}T00:00:00Z`))
        .input('origen', sql.BigInt, previa.origen.categoriaPuestoCatalogoId)
        .input('hashFuente', sql.Char(64), sha256(categoriasOrigen))
        .input('hashTabulador', sql.Char(64), hashTabulador)
        .input('hashAsignaciones', sql.Char(64), hashAsignaciones)
        .input('vigVisible', sql.Date, new Date(`${vigInicio}T00:00:00Z`))
        .input('fechaCorte', sql.Date, new Date(`${fechaCorte}T00:00:00Z`))
        .input('actor', sql.NVarChar(100), input.actor ?? 'ADMIN')
        .query(`
          INSERT INTO afi.CategoriaPuestoCatalogo (
            Org0, Org1, Org2, Org3, AnioVigencia, NumeroVersion,
            VigenciaInicio, VigenciaFin, Activo, CategoriaPuestoCatalogoOrigenId,
            FuenteHash, TabuladorHash, AsignacionesHash,
            FuenteVigenciaVisible, FuenteFechaCorte, CreatedBy
          )
          OUTPUT INSERTED.CategoriaPuestoCatalogoId
          VALUES (
            @org0, @org1, @org2, @org3, @anio, @numero,
            @vigInicio, NULL, 1, @origen,
            @hashFuente, @hashTabulador, @hashAsignaciones,
            @vigVisible, @fechaCorte, @actor
          );
        `);
      const nuevoCatalogoId = Number(
        catalogoResult.recordset[0]?.CategoriaPuestoCatalogoId,
      );

      const mapa = new Map<number, number>();
      for (const categoria of copiadas) {
        const modificacion = modificadasMap.get(categoria.categoriaPuestoOrgId);
        const cambios = modificacion
          ? this.aplicarModificacion(categoria, modificacion)
          : {};
        const vigente = {
          ...categoria,
          ...cambios,
          vigenciaInicio: cambios.vigenciaInicio ?? vigInicio,
          vigenciaFin: cambios.vigenciaFin ?? null,
        };

        const insert = await transaction.request()
          .input('nivel', sql.TinyInt, vigente.nivel)
          .input('org0', sql.VarChar(2), vigente.org0)
          .input('org1', sql.VarChar(2), vigente.org1)
          .input('org2', sql.VarChar(2), vigente.org2)
          .input('org3', sql.VarChar(2), vigente.org3)
          .input('categoria', sql.NVarChar(200), vigente.categoria)
          .input('nombre', sql.NVarChar(200), vigente.nombreCategoria)
          .input('ingreso', sql.Decimal(18, 2), vigente.ingresoBrutoMensual)
          .input(
            'vigInicio',
            sql.Date,
            new Date(`${vigente.vigenciaInicio}T00:00:00Z`),
          )
          .input(
            'vigFin',
            sql.Date,
            vigente.vigenciaFin ? new Date(`${vigente.vigenciaFin}T00:00:00Z`) : null,
          )
          .input('base', sql.NVarChar(1), vigente.baseConfianza)
          .input('porcentaje', sql.Int, vigente.porcentaje)
          .input('sindicalizado', sql.Bit, vigente.sindicalizado)
          .input('diasAguinaldo', sql.SmallInt, vigente.diasAguinaldo)
          .input(
            'diasAguinaldoSind',
            sql.SmallInt,
            vigente.diasAguinaldoSindicalizado,
          )
          .input('catalogoId', sql.BigInt, nuevoCatalogoId)
          .query(`
            INSERT INTO afi.CategoriaPuestoOrg (
              Nivel, Org0, Org1, Org2, Org3, Categoria, NombreCategoria,
              IngresoBrutoMensual, VigenciaInicio, VigenciaFin, BaseConfianza, Porcentaje,
              Sindicalizado, DiasAguinaldo, DiasAguinaldoSindicalizado, CategoriaPuestoCatalogoId
            )
            OUTPUT INSERTED.CategoriaPuestoOrgId
            VALUES (
              @nivel, @org0, @org1, @org2, @org3, @categoria, @nombre,
              @ingreso, @vigInicio, @vigFin, @base, @porcentaje,
              @sindicalizado, @diasAguinaldo, @diasAguinaldoSind, @catalogoId
            );
          `);
        mapa.set(
          categoria.categoriaPuestoOrgId,
          Number(insert.recordset[0]?.CategoriaPuestoOrgId),
        );
      }

      for (const nueva of agregadas) {
        await transaction.request()
          .input('nivel', sql.TinyInt, previa.origen.org2 ? 3 : 2)
          .input('org0', sql.VarChar(2), previa.origen.org0)
          .input('org1', sql.VarChar(2), previa.origen.org1)
          .input('org2', sql.VarChar(2), previa.origen.org2)
          .input('org3', sql.VarChar(2), previa.origen.org3)
          .input('categoria', sql.NVarChar(200), nueva.categoria)
          .input('nombre', sql.NVarChar(200), nueva.nombreCategoria)
          .input('ingreso', sql.Decimal(18, 2), nueva.ingresoBrutoMensual)
          .input(
            'vigInicio',
            sql.Date,
            new Date(`${nueva.vigenciaInicio ?? vigInicio}T00:00:00Z`),
          )
          .input(
            'vigFin',
            sql.Date,
            nueva.vigenciaFin ? new Date(`${nueva.vigenciaFin}T00:00:00Z`) : null,
          )
          .input('base', sql.NVarChar(1), nueva.baseConfianza ?? null)
          .input('porcentaje', sql.Int, nueva.porcentaje ?? null)
          .input('sindicalizado', sql.Bit, nueva.sindicalizado ?? null)
          .input('diasAguinaldo', sql.SmallInt, nueva.diasAguinaldo ?? null)
          .input(
            'diasAguinaldoSind',
            sql.SmallInt,
            nueva.diasAguinaldoSindicalizado ?? null,
          )
          .input('catalogoId', sql.BigInt, nuevoCatalogoId)
          .query(`
            INSERT INTO afi.CategoriaPuestoOrg (
              Nivel, Org0, Org1, Org2, Org3, Categoria, NombreCategoria,
              IngresoBrutoMensual, VigenciaInicio, VigenciaFin, BaseConfianza, Porcentaje,
              Sindicalizado, DiasAguinaldo, DiasAguinaldoSindicalizado, CategoriaPuestoCatalogoId
            )
            OUTPUT INSERTED.CategoriaPuestoOrgId
            VALUES (
              @nivel, @org0, @org1, @org2, @org3, @categoria, @nombre,
              @ingreso, @vigInicio, @vigFin, @base, @porcentaje,
              @sindicalizado, @diasAguinaldo, @diasAguinaldoSind, @catalogoId
            );
          `);
      }

      await transaction.request()
        .input('id', sql.BigInt, previa.origen.categoriaPuestoCatalogoId)
        .input(
          'vigFin',
          sql.Date,
          new Date(`${previa.nuevaVersion.vigenciaFinPrevia}T00:00:00Z`),
        )
        .query(`
          UPDATE afi.CategoriaPuestoCatalogo
          SET Activo = 0, VigenciaFin = @vigFin
          WHERE CategoriaPuestoCatalogoId = @id;
        `);

      let remapeadas = 0;
      const motivo = `VERSION ${letraVersion}-${previa.nuevaVersion.anioVigencia}: ${input.motivo}`.slice(
        0,
        500,
      );
      const actor = input.actor ?? 'ADMIN';
      for (const [origenId, nuevoId] of mapa) {
        const result = await transaction.request()
          .input('origenId', sql.BigInt, origenId)
          .input('nuevoId', sql.BigInt, nuevoId)
          .input('fechaEfectiva', sql.Date, new Date(`${vigInicio}T00:00:00Z`))
          .input('motivo', sql.NVarChar(500), motivo)
          .input('actor', sql.NVarChar(100), actor)
          .query(`
            EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = @fechaEfectiva;
            EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = @motivo;
            EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = @actor;

            UPDATE afi.AfiliadoOrgVigente
            SET CategoriaPuestoOrgId = @nuevoId,
                UpdatedAt = SYSUTCDATETIME(),
                UpdatedBy = @actor
            WHERE CategoriaPuestoOrgId = @origenId
              AND Estado = 'ACTIVA';

            EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = NULL;
            EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = NULL;
            EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = NULL;

            SELECT @@ROWCOUNT AS actualizadas;
          `);
        remapeadas += Number(result.recordset[0]?.actualizadas ?? 0);
      }

      const idsRestantes = [...mapa.keys()];
      // M4: los IDs se parametrizan en lugar de interpolarse en el SQL.
      const verificarRequest = transaction.request()
        .input('catalogoOrigen', sql.BigInt, previa.origen.categoriaPuestoCatalogoId);
      idsRestantes.forEach((id, indice) => {
        verificarRequest.input(`restante${indice}`, sql.BigInt, id);
      });
      const verificar = await verificarRequest.query(`
        SELECT COUNT(*) AS huerfanas
        FROM afi.AfiliadoOrgVigente v
        JOIN afi.CategoriaPuestoOrg cp ON cp.CategoriaPuestoOrgId = v.CategoriaPuestoOrgId
        WHERE v.Estado = 'ACTIVA'
          AND cp.CategoriaPuestoCatalogoId = @catalogoOrigen
          AND cp.CategoriaPuestoOrgId NOT IN (${
            idsRestantes.length > 0
              ? idsRestantes.map((_, indice) => `@restante${indice}`).join(',')
              : 'SELECT CategoriaPuestoOrgId FROM afi.CategoriaPuestoOrg WHERE CategoriaPuestoCatalogoId = @catalogoOrigen'
          })
      `);
      if (Number(verificar.recordset[0]?.huerfanas ?? 0) > 0) {
        throw new CatalogoPuestoConflictError(
          'Quedaron afiliaciones apuntando a categorias retiradas; la activacion se cancelo.',
        );
      }

      await transaction.commit();

      return {
        resumen: previa.resumen,
        nuevaVersion: { ...previa.nuevaVersion, numeroVersion, letraVersion },
        categoriasCopiadas: mapa.size + agregadas.length,
        afiliacionesRemapeadas: remapeadas,
        versionCerrada: previa.origen.categoriaPuestoCatalogoId,
      };
    } catch (error: any) {
      await transaction.rollback().catch(() => undefined);
      if (
        error instanceof CatalogoPuestoConflictError ||
        error instanceof CatalogoPuestoValidationError ||
        error instanceof CatalogoPuestoNotFoundError
      ) {
        throw error;
      }
      throw new CatalogoPuestoConflictError(
        `Error al activar la version: ${error.message}`,
        { originalError: error.message },
      );
    }
  }
}
