import { randomUUID } from 'node:crypto';
import type { Transaction } from 'mssql';
import { getPool, sql } from '../../../../db/mssql.js';
import type { AfiliadoOrg } from '../../../afiliadoOrg/afiliadoOrg.repo.js';
import type { Movimiento } from '../../../movimiento/movimiento.repo.js';
import type { Afiliado } from '../../domain/entities/Afiliado.js';
import {
  AfiliadoValidationError,
  AfiliadoYaExisteError,
  InternoActivoOtraEntidadError,
  InternoValidacionEntidadIncompletaError
} from '../../domain/errors.js';
import { AsignacionesRepository } from '../../../asignaciones/infrastructure/persistence/AsignacionesRepository.js';
import { AsignacionesFirebirdService } from '../../../asignaciones/infrastructure/firebird/AsignacionesFirebirdService.js';
import { getQuincenaAplicacion, validarQuincenaAplicacion } from './AfiliadoQuincenaService.js';
import { syncMovimientoNominaDiasLaborados, validarMovimientoUnicoEnPeriodo } from './MovimientoNominaDiasLaboradosService.js';
import pino from 'pino';

const logger = pino({
  name: 'afiliadoCompositeCreation',
  level: process.env.LOG_LEVEL || 'info'
});

const MOTIVOS_MOVIMIENTO: Record<number, string> = {
  1: 'ALTA_AFILIADO',
  2: 'BAJA_PERMANENTE',
  3: 'BAJA_SUSPENSION',
  4: 'BAJA_TERMINA_SUSPENSION',
  5: 'CAMBIO_SUELDO',
  6: 'BAJA_TERMINA_SUSPENSION_Y_BAJA'
};

export async function createAfiliadoAfiliadoOrgMovimiento(data: {
  afiliado: Omit<Afiliado, 'id' | 'createdAt' | 'updatedAt'>;
  afiliadoOrg: Omit<AfiliadoOrg, 'id' | 'afiliadoId' | 'createdAt' | 'updatedAt'> & { categoriaPuestoOrgId?: number | null };
  movimiento: Omit<Movimiento, 'id' | 'afiliadoId' | 'createdAt'>;
}): Promise<{ afiliado: Afiliado; afiliadoOrg: AfiliadoOrg; movimiento: Movimiento }> {
  const p = await getPool();
  const categoriaPuestoOrgIdNormalizada = Number(data.afiliadoOrg.categoriaPuestoOrgId) > 0 ? Number(data.afiliadoOrg.categoriaPuestoOrgId) : null;
  const transaction = p.transaction();
  try {
    const internoAlta = Number(data.afiliadoOrg.interno ?? data.afiliado.interno ?? 0);
    if (data.movimiento.tipoMovimientoId === 1) {
      if (!Number.isInteger(internoAlta) || internoAlta <= 0) {
        throw new AfiliadoValidationError('El alta requiere un interno vÃ¡lido.', {
          field: 'interno', reason: 'interno_requerido_alta'
        });
      }
      await validarEntidadAlta(internoAlta, data.afiliadoOrg);
    }
    await transaction.begin();
    if (data.movimiento.tipoMovimientoId === 1) {
      await validarAfiliadoNoDuplicado(transaction, internoAlta, data.afiliadoOrg);
    }

    let quincenaAplicacion = data.afiliado.quincenaAplicacion;
    let anioAplicacion = data.afiliado.anioAplicacion;

    if (quincenaAplicacion === null || quincenaAplicacion === undefined ||
        anioAplicacion === null || anioAplicacion === undefined) {
      const calculatedValues = await getQuincenaAplicacion(
        data.afiliadoOrg.claveOrganica0 || '',
        data.afiliadoOrg.claveOrganica1,
        data.afiliadoOrg.claveOrganica2,
        data.afiliadoOrg.claveOrganica3,
        data.movimiento.creadoPor ?? undefined,
        transaction
      );
      quincenaAplicacion = calculatedValues.quincena;
      anioAplicacion = calculatedValues.anio;

      logger.info({
        claveOrganica0: data.afiliadoOrg.claveOrganica0,
        claveOrganica1: data.afiliadoOrg.claveOrganica1,
        claveOrganica2: data.afiliadoOrg.claveOrganica2,
        claveOrganica3: data.afiliadoOrg.claveOrganica3,
        quincenaAplicacion,
        anioAplicacion
      }, 'Quincena calculada para orgÃ¡nica');
    }

    validarQuincenaAplicacion(quincenaAplicacion, anioAplicacion);
    await validarMovimientoUnicoEnPeriodo({
      executor: transaction,
      interno: internoAlta > 0 ? internoAlta : data.afiliado.interno,
      quincena: quincenaAplicacion,
      anio: anioAplicacion
    });

    let folio = data.afiliado.folio;
    if (!folio || folio === 0) {
      const folioResult = await transaction.request().query(`
        SELECT ISNULL(MAX(folio), 0) + 1 AS nextFolio
        FROM afi.Afiliado WITH (UPDLOCK, HOLDLOCK)
      `);
      folio = folioResult.recordset[0].nextFolio;
      logger.info({ folio }, 'Folio auto-generado');
    }

    const afiliadoRequest = transaction.request()
      .input('folio', sql.Int, folio)
      .input('apellidoPaterno', sql.NVarChar(255), data.afiliado.apellidoPaterno)
      .input('apellidoMaterno', sql.NVarChar(255), data.afiliado.apellidoMaterno)
      .input('nombre', sql.NVarChar(200), data.afiliado.nombre)
      .input('curp', sql.VarChar(18), data.afiliado.curp)
      .input('rfc', sql.VarChar(13), data.afiliado.rfc)
      .input('numeroSeguroSocial', sql.VarChar(50), data.afiliado.numeroSeguroSocial)
      .input('fechaNacimiento', sql.Date, data.afiliado.fechaNacimiento ? new Date(data.afiliado.fechaNacimiento) : null)
      .input('entidadFederativaNacId', sql.Int, data.afiliado.entidadFederativaNacId)
      .input('domicilioCalle', sql.NVarChar(255), data.afiliado.domicilioCalle)
      .input('domicilioNumeroExterior', sql.VarChar(50), data.afiliado.domicilioNumeroExterior)
      .input('domicilioNumeroInterior', sql.VarChar(50), data.afiliado.domicilioNumeroInterior)
      .input('domicilioEntreCalle1', sql.NVarChar(120), data.afiliado.domicilioEntreCalle1)
      .input('domicilioEntreCalle2', sql.NVarChar(120), data.afiliado.domicilioEntreCalle2)
      .input('domicilioColonia', sql.NVarChar(255), data.afiliado.domicilioColonia)
      .input('domicilioCodigoPostal', sql.Int, data.afiliado.domicilioCodigoPostal)
      .input('telefono', sql.VarChar(10), data.afiliado.telefono)
      .input('estadoCivilId', sql.Int, data.afiliado.estadoCivilId)
      .input('sexo', sql.Char(1), data.afiliado.sexo)
      .input('correoElectronico', sql.NVarChar(255), data.afiliado.correoElectronico)
      .input('estatus', sql.Bit, data.afiliado.estatus)
      .input('interno', sql.Int, data.movimiento.tipoMovimientoId === 1 ? internoAlta : data.afiliado.interno)
      .input('noEmpleado', sql.VarChar(20), data.afiliado.noEmpleado)
      .input('localidad', sql.NVarChar(150), data.afiliado.localidad)
      .input('municipio', sql.NVarChar(150), data.afiliado.municipio)
      .input('estado', sql.NVarChar(150), data.afiliado.estado)
      .input('pais', sql.NVarChar(100), data.afiliado.pais)
      .input('dependientes', sql.SmallInt, data.afiliado.dependientes)
      .input('poseeInmuebles', sql.Bit, data.afiliado.poseeInmuebles)
      .input('fechaCarta', sql.Date, data.afiliado.fechaCarta ? new Date(data.afiliado.fechaCarta) : null)
      .input('nacionalidad', sql.NVarChar(80), data.afiliado.nacionalidad)
      .input('fechaAlta', sql.Date, data.afiliado.fechaAlta ? new Date(data.afiliado.fechaAlta) : null)
      .input('celular', sql.VarChar(15), data.afiliado.celular)
      .input('expediente', sql.VarChar(50), data.afiliado.expediente)
      .input('quincenaAplicacion', sql.TinyInt, quincenaAplicacion)
      .input('anioAplicacion', sql.SmallInt, anioAplicacion)
      .input('codigoPostal', sql.Int, data.afiliado.codigoPostal)
      .input('numValidacion', sql.Int, data.afiliado.numValidacion || 1)
      .input('afiliadosComplete', sql.Int, data.afiliado.afiliadosComplete || 0);

    const afiliadoResult = await afiliadoRequest.query(`
      INSERT INTO afi.Afiliado (
        folio, apellidoPaterno, apellidoMaterno, nombre, curp, rfc,
        numeroSeguroSocial, fechaNacimiento, entidadFederativaNacId,
        domicilioCalle, domicilioNumeroExterior, domicilioNumeroInterior,
        domicilioEntreCalle1, domicilioEntreCalle2,
        domicilioColonia, domicilioCodigoPostal, telefono, estadoCivilId,
        sexo, correoElectronico, estatus, interno, noEmpleado, localidad,
        municipio, estado, pais, dependientes, poseeInmuebles, fechaCarta,
        nacionalidad, fechaAlta, celular, expediente, quincenaAplicacion, anioAplicacion,
        codigoPostal, numValidacion, afiliadosComplete
      )
      OUTPUT INSERTED.*
      VALUES (
        @folio, @apellidoPaterno, @apellidoMaterno, @nombre, @curp, @rfc,
        @numeroSeguroSocial, @fechaNacimiento, @entidadFederativaNacId,
        @domicilioCalle, @domicilioNumeroExterior, @domicilioNumeroInterior,
        @domicilioEntreCalle1, @domicilioEntreCalle2,
        @domicilioColonia, @domicilioCodigoPostal, @telefono, @estadoCivilId,
        @sexo, @correoElectronico, @estatus, @interno, @noEmpleado, @localidad,
        @municipio, @estado, @pais, @dependientes, @poseeInmuebles, @fechaCarta,
        @nacionalidad, @fechaAlta, @celular, @expediente, @quincenaAplicacion, @anioAplicacion,
        @codigoPostal, @numValidacion, @afiliadosComplete
      )
    `);

    const afiliadoRow = afiliadoResult.recordset[0];
    const afiliadoId = afiliadoRow.id;

    logger.info(
      { afiliadoId, folio: afiliadoRow.folio, quincenaAplicacion: afiliadoRow.quincenaAplicacion, anioAplicacion: afiliadoRow.anioAplicacion },
      'Afiliado creado'
    );

    const hasNumQuinquenios = (await transaction.request().query(`
      SELECT COL_LENGTH('afi.AfiliadoOrg', 'numQuinquenios') AS len
    `)).recordset[0]?.len != null;

    let afiliadoOrgRequest = transaction.request()
      .input('afiliadoId', sql.Int, afiliadoId)
      .input('nivel0Id', sql.BigInt, data.afiliadoOrg.nivel0Id)
      .input('nivel1Id', sql.BigInt, data.afiliadoOrg.nivel1Id)
      .input('nivel2Id', sql.BigInt, data.afiliadoOrg.nivel2Id)
      .input('nivel3Id', sql.BigInt, data.afiliadoOrg.nivel3Id)
      .input('claveOrganica0', sql.VarChar(30), data.afiliadoOrg.claveOrganica0)
      .input('claveOrganica1', sql.VarChar(30), data.afiliadoOrg.claveOrganica1)
      .input('claveOrganica2', sql.VarChar(30), data.afiliadoOrg.claveOrganica2)
      .input('claveOrganica3', sql.VarChar(30), data.afiliadoOrg.claveOrganica3)
      .input('interno', sql.Int, data.movimiento.tipoMovimientoId === 1 ? internoAlta : data.afiliadoOrg.interno)
      .input('sueldo', sql.Decimal(12, 2), data.afiliadoOrg.sueldo)
      .input('otrasPrestaciones', sql.Decimal(12, 2), data.afiliadoOrg.otrasPrestaciones)
      .input('quinquenios', sql.Decimal(12, 2), data.afiliadoOrg.quinquenios)
      .input('activo', sql.Bit, data.afiliadoOrg.activo)
      .input('fechaMovAlt', sql.Date, data.movimiento.fechaMovimiento ? new Date(data.movimiento.fechaMovimiento) : null)
      .input('orgs1', sql.VarChar(200), data.afiliadoOrg.orgs1)
      .input('orgs2', sql.VarChar(200), data.afiliadoOrg.orgs2)
      .input('orgs3', sql.VarChar(200), data.afiliadoOrg.orgs3)
      .input('orgs4', sql.VarChar(200), data.afiliadoOrg.orgs4)
      .input('dSueldo', sql.VarChar(200), data.afiliadoOrg.dSueldo)
      .input('dOtrasPrestaciones', sql.VarChar(200), data.afiliadoOrg.dOtrasPrestaciones)
      .input('dQuinquenios', sql.VarChar(200), data.afiliadoOrg.dQuinquenios)
      .input('aplicar', sql.Bit, data.afiliadoOrg.aplicar)
      .input('bc', sql.VarChar(30), data.afiliadoOrg.bc)
      .input('porcentaje', sql.Decimal(9, 4), data.afiliadoOrg.porcentaje)
      .input(
        'categoriaPuestoOrgId',
        sql.BigInt,
        data.movimiento.tipoMovimientoId === 1 ? null : categoriaPuestoOrgIdNormalizada
      )
      .input('ctxFechaEfectiva', sql.Date, data.movimiento.fechaMovimiento ? new Date(data.movimiento.fechaMovimiento) : new Date())
      .input('ctxMotivo', sql.NVarChar(500), MOTIVOS_MOVIMIENTO[data.movimiento.tipoMovimientoId] ?? `MOVIMIENTO_${data.movimiento.tipoMovimientoId}`)
      .input('ctxActor', sql.NVarChar(100), data.movimiento.creadoPorUid
        ?? (data.movimiento.creadoPor != null ? String(data.movimiento.creadoPor) : null));

    if (hasNumQuinquenios) {
      afiliadoOrgRequest = afiliadoOrgRequest.input('numQuinquenios', sql.Int, data.afiliadoOrg.numQuinquenios ?? 1);
    }

    const numQuinCols = hasNumQuinquenios ? ', numQuinquenios' : '';
    const numQuinVals = hasNumQuinquenios ? ', @numQuinquenios' : '';

    const afiliadoOrgResult = await afiliadoOrgRequest.query(`
      DECLARE @insertedAfiliadoOrg TABLE (id BIGINT);

      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = @ctxFechaEfectiva;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = @ctxMotivo;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = @ctxActor;

      INSERT INTO afi.AfiliadoOrg (
        afiliadoId, nivel0Id, nivel1Id, nivel2Id, nivel3Id,
        claveOrganica0, claveOrganica1, claveOrganica2, claveOrganica3,
        interno, sueldo, otrasPrestaciones, quinquenios, activo,
        fechaMovAlt, orgs1, orgs2, orgs3, orgs4, dSueldo,
        dOtrasPrestaciones, dQuinquenios, aplicar, bc, porcentaje,
        CategoriaPuestoOrgId${numQuinCols}
      )
      OUTPUT INSERTED.id INTO @insertedAfiliadoOrg (id)
      VALUES (
        @afiliadoId, @nivel0Id, @nivel1Id, @nivel2Id, @nivel3Id,
        @claveOrganica0, @claveOrganica1, @claveOrganica2, @claveOrganica3,
        @interno, @sueldo, @otrasPrestaciones, @quinquenios, @activo,
        @fechaMovAlt, @orgs1, @orgs2, @orgs3, @orgs4, @dSueldo,
        @dOtrasPrestaciones, @dQuinquenios, @aplicar, @bc, @porcentaje,
        @categoriaPuestoOrgId${numQuinVals}
      );

      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = NULL;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = NULL;
      EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = NULL;

      SELECT ao.*
      FROM afi.AfiliadoOrg ao
      INNER JOIN @insertedAfiliadoOrg inserted ON inserted.id = ao.id;
    `);

    const afiliadoOrgRow = afiliadoOrgResult.recordset[0];

    // F6: el alta coloca la categorÃ­a en la relaciÃ³n vigente; AfiliadoOrg queda
    // como histÃ³rico sin categorÃ­a. Los movimientos no alta conservan su
    // comportamiento anterior para no alterar CS/bajas legacy.
    if (data.movimiento.tipoMovimientoId === 1 && categoriaPuestoOrgIdNormalizada !== null) {
      const internoVigente = Number(data.afiliadoOrg.interno ?? data.afiliado.interno ?? 0);
      if (!Number.isInteger(internoVigente) || internoVigente <= 0) {
        throw new AfiliadoValidationError(
          'El alta requiere un interno vÃ¡lido para registrar la relaciÃ³n vigente.',
          { field: 'interno', reason: 'interno_requerido_alta' }
        );
      }
      const asignacionesRepo = new AsignacionesRepository(p);
      const actor = data.movimiento.creadoPorUid
        ?? (data.movimiento.creadoPor != null ? String(data.movimiento.creadoPor) : 'SISTEMA');
      const fechaEfectiva = data.movimiento.fechaMovimiento
        ? new Date(data.movimiento.fechaMovimiento)
        : new Date();

      await asignacionesRepo.setCategoriaPuestoContext(transaction, {
        fechaEfectiva,
        motivo: 'ALTA_AFILIADO',
        actor,
        operacionUuid: randomUUID()
      });
      await asignacionesRepo.setVigenteSkipHistorico(transaction, false);
      await asignacionesRepo.setHistoricoAllowApply(transaction, false);
      try {
        const upsert = await asignacionesRepo.upsertVigenteDesdeAsignacion(transaction, {
          afiliadoId,
          interno: internoVigente,
          claveOrganica0: data.afiliadoOrg.claveOrganica0 ?? '',
          claveOrganica1: data.afiliadoOrg.claveOrganica1,
          claveOrganica2: data.afiliadoOrg.claveOrganica2,
          claveOrganica3: data.afiliadoOrg.claveOrganica3,
          categoriaPuestoOrgId: categoriaPuestoOrgIdNormalizada,
          sueldoBrutoMensual: data.afiliadoOrg.sueldo ?? 0,
          porcentaje: data.afiliadoOrg.porcentaje ?? 0,
          bc: data.afiliadoOrg.bc,
          afiliadoOrgIdOrigen: Number(afiliadoOrgRow.id),
          fechaInicio: fechaEfectiva,
          actor
        });
        if (!upsert.afiliadoOrgVigenteId) {
          throw new Error('AFILIADO_ORG_VIGENTE_ALTA_NO_CREADA');
        }

        // M9: si la vigente ya existÃ­a (carrera con el guard de duplicidad),
        // re-vincular la identidad al afiliado/org reciÃ©n creados.
        if (!upsert.inserted) {
          await transaction.request()
            .input('afiliadoOrgVigenteId', sql.BigInt, upsert.afiliadoOrgVigenteId)
            .input('afiliadoId', sql.Int, afiliadoId)
            .input('afiliadoOrgIdOrigen', sql.BigInt, Number(afiliadoOrgRow.id))
            .input('actor', sql.NVarChar(100), actor)
            .query(`
              UPDATE afi.AfiliadoOrgVigente
              SET AfiliadoId = @afiliadoId,
                  AfiliadoOrgIdOrigen = @afiliadoOrgIdOrigen,
                  UpdatedAt = SYSUTCDATETIME(),
                  UpdatedBy = @actor
              WHERE AfiliadoOrgVigenteId = @afiliadoOrgVigenteId
                AND Estado = 'ACTIVA';
            `);
        }
      } finally {
        await asignacionesRepo.clearCategoriaPuestoContext(transaction).catch(() => undefined);
      }
    }

    const movimientoResult = await transaction.request()
      .input('quincenaId', sql.VarChar(30), data.movimiento.quincenaId)
      .input('tipoMovimientoId', sql.Int, data.movimiento.tipoMovimientoId)
      .input('afiliadoId', sql.Int, afiliadoId)
      .input('fecha', sql.Date, data.movimiento.fecha ? new Date(data.movimiento.fecha) : null)
      .input('fechaMovimiento', sql.Date, data.movimiento.fechaMovimiento ? new Date(data.movimiento.fechaMovimiento) : null)
      .input('observaciones', sql.NVarChar(1024), data.movimiento.observaciones)
      .input('folio', sql.VarChar(100), data.movimiento.folio)
      .input('estatus', sql.VarChar(30), data.movimiento.estatus)
      .input('creadoPor', sql.Int, data.movimiento.creadoPor)
      .input('creadoPorUid', sql.UniqueIdentifier, data.movimiento.creadoPorUid)
      .input('entregaRendimiento', sql.VarChar(2), data.movimiento.entregaRendimiento)
      .input('motivoBajaId', sql.Int, data.movimiento.motivoBajaId)
      .query(`
        INSERT INTO afi.Movimiento (
          quincenaId, tipoMovimientoId, afiliadoId, fecha, fechaMovimiento,
          observaciones, folio, estatus, creadoPor, creadoPorUid, entregaRendimiento, motivoBajaId
        )
        OUTPUT INSERTED.*
        VALUES (
          @quincenaId, @tipoMovimientoId, @afiliadoId, @fecha, @fechaMovimiento,
          @observaciones, @folio, @estatus, @creadoPor, @creadoPorUid, @entregaRendimiento, @motivoBajaId
        )
      `);

    const movimientoRow = movimientoResult.recordset[0];

    await syncMovimientoNominaDiasLaborados({
      executor: transaction,
      tipoMovimientoId: data.movimiento.tipoMovimientoId,
      quincenaId: data.movimiento.quincenaId,
      fechaMovimiento: data.movimiento.fechaMovimiento,
      categoriaPuestoOrgId: categoriaPuestoOrgIdNormalizada,
      usuarioRegistro: data.movimiento.creadoPorUid ?? data.movimiento.creadoPor,
      afiliado: {
        id: afiliadoRow.id,
        rfc: afiliadoRow.rfc,
        nombre: afiliadoRow.nombre,
        apellidoPaterno: afiliadoRow.apellidoPaterno,
        apellidoMaterno: afiliadoRow.apellidoMaterno,
        noEmpleado: afiliadoRow.noEmpleado,
        interno: afiliadoRow.interno,
        quincenaAplicacion,
        anioAplicacion
      },
      afiliadoOrg: {
        claveOrganica0: afiliadoOrgRow.claveOrganica0,
        claveOrganica1: afiliadoOrgRow.claveOrganica1,
        claveOrganica2: afiliadoOrgRow.claveOrganica2,
        claveOrganica3: afiliadoOrgRow.claveOrganica3,
        sueldo: afiliadoOrgRow.sueldo,
        quinquenios: afiliadoOrgRow.quinquenios
      }
    });

    await transaction.commit();

    return {
      afiliado: {
        ...afiliadoRow,
        fechaNacimiento: afiliadoRow.fechaNacimiento?.toISOString().split('T')[0] || null,
        fechaCarta: afiliadoRow.fechaCarta?.toISOString().split('T')[0] || null,
        fechaAlta: afiliadoRow.fechaAlta?.toISOString().split('T')[0] || null,
        estatus: afiliadoRow.estatus === 1 || afiliadoRow.estatus === true,
        poseeInmuebles: afiliadoRow.poseeInmuebles === 1 || afiliadoRow.poseeInmuebles === true ? true : afiliadoRow.poseeInmuebles === 0 || afiliadoRow.poseeInmuebles === false ? false : null,
        numValidacion: afiliadoRow.numValidacion || 1,
        afiliadosComplete: afiliadoRow.afiliadosComplete || 0,
        createdAt: afiliadoRow.createdAt?.toISOString() || new Date().toISOString(),
        updatedAt: afiliadoRow.updatedAt?.toISOString() || new Date().toISOString()
      },
      afiliadoOrg: {
        ...afiliadoOrgRow,
        numQuinquenios: hasNumQuinquenios ? afiliadoOrgRow.numQuinquenios : null,
        activo: afiliadoOrgRow.activo === 1 || afiliadoOrgRow.activo === true,
        fechaMovAlt: afiliadoOrgRow.fechaMovAlt?.toISOString().split('T')[0] || null,
        aplicar: afiliadoOrgRow.aplicar === 1 || afiliadoOrgRow.aplicar === true ? true : afiliadoOrgRow.aplicar === 0 || afiliadoOrgRow.aplicar === false ? false : null,
        categoriaPuestoOrgId: afiliadoOrgRow.CategoriaPuestoOrgId ?? null,
        createdAt: afiliadoOrgRow.createdAt?.toISOString() || new Date().toISOString(),
        updatedAt: afiliadoOrgRow.updatedAt?.toISOString() || new Date().toISOString()
      },
      movimiento: {
        ...movimientoRow,
        fecha: movimientoRow.fecha?.toISOString().split('T')[0] || null,
        fechaMovimiento: movimientoRow.fechaMovimiento?.toISOString().split('T')[0] || null,
        creadoPorUid: movimientoRow.creadoPorUid || null,
        createdAt: movimientoRow.createdAt?.toISOString() || new Date().toISOString()
      }
    };
  } catch (error) {
    await transaction.rollback().catch((rollbackError) => {
      logger.warn({ err: rollbackError }, 'Rollback no disponible; se conserva el error original');
    });
    throw error;
  }
}

/**
 * B1: validaciÃ³n obligatoria de entidad en toda alta con interno > 0, para que
 * las rutas de captura que usan el composite no la omitan. M6: valida el
 * formato de org0/org1 antes de normalizar (400, no 500).
 */
async function validarEntidadAlta(
  interno: number,
  afiliadoOrg: { claveOrganica0: string | null; claveOrganica1: string | null }
): Promise<void> {
  const org0 = afiliadoOrg.claveOrganica0;
  const org1 = afiliadoOrg.claveOrganica1;

  if (!org0 || !org1) {
    throw new AfiliadoValidationError(
      'El alta requiere orgÃ¡nica 0 y 1 para validar la entidad del interno.',
      { field: 'claveOrganica', reason: 'organica_requerida_alta' }
    );
  }
  for (const [campo, valor] of [['claveOrganica0', org0], ['claveOrganica1', org1]] as const) {
    const normalizado = String(valor ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9]{1,2}$/.test(normalizado)) {
      throw new AfiliadoValidationError(
        `El alta requiere ${campo} con 1 o 2 caracteres alfanumÃ©ricos (recibido: ${valor}).`,
        { field: campo, reason: 'organica_invalida_alta' }
      );
    }
  }

  const asignacionesFirebird = new AsignacionesFirebirdService();
  const resultado = await asignacionesFirebird.internoActivoEnOtraEntidad(interno, org0, org1);

  if (resultado.activasEnOtras.length > 0) {
    throw new InternoActivoOtraEntidadError(resultado.activasEnOtras);
  }
  if (resultado.noVerificables.length > 0) {
    throw new InternoValidacionEntidadIncompletaError(resultado.noVerificables);
  }
}

/**
 * B2: guard de duplicidad del alta. Antes de insertar afi.Afiliado verifica por
 * interno si ya existe un afiliado en la orgÃ¡nica destino (afi.AfiliadoOrg) o
 * una relaciÃ³n ACTIVA en afi.AfiliadoOrgVigente; si hay, 409
 * AFILIADO_YA_EXISTE. No se duplica por CURP/RFC.
 */
async function validarAfiliadoNoDuplicado(
  transaction: Transaction,
  interno: number,
  afiliadoOrg: {
    claveOrganica0: string | null;
    claveOrganica1: string | null;
    claveOrganica2: string | null;
    claveOrganica3: string | null;
  }
): Promise<void> {
  const organica = {
    org0: afiliadoOrg.claveOrganica0 ?? '',
    org1: afiliadoOrg.claveOrganica1 ?? '',
    org2: afiliadoOrg.claveOrganica2 ?? null,
    org3: afiliadoOrg.claveOrganica3 ?? null
  };

  const result = await transaction.request()
    .input('interno', sql.Int, interno)
    .input('org0', sql.VarChar(30), organica.org0)
    .input('org1', sql.VarChar(30), organica.org1)
    .input('org2', sql.VarChar(30), organica.org2)
    .input('org3', sql.VarChar(30), organica.org3)
    .query(`
      SELECT TOP 1
        ao.afiliadoId AS afiliadoIdExistente,
        ao.id AS afiliadoOrgIdExistente,
        'AFILIADO_ORG' AS fuente
      FROM afi.AfiliadoOrg ao WITH (UPDLOCK, HOLDLOCK)
      INNER JOIN afi.Afiliado a ON a.id = ao.afiliadoId
      WHERE a.interno = @interno
        AND ISNULL(ao.claveOrganica0, '') = ISNULL(@org0, '')
        AND ISNULL(ao.claveOrganica1, '') = ISNULL(@org1, '')
        AND ISNULL(ao.claveOrganica2, '') = ISNULL(@org2, '')
        AND ISNULL(ao.claveOrganica3, '') = ISNULL(@org3, '');

      SELECT TOP 1
        v.AfiliadoId AS afiliadoIdExistente,
        v.AfiliadoOrgIdOrigen AS afiliadoOrgIdExistente,
        'AFILIADO_ORG_VIGENTE' AS fuente
      FROM afi.AfiliadoOrgVigente v WITH (UPDLOCK, HOLDLOCK)
      WHERE v.Interno = @interno
        AND v.Estado = 'ACTIVA'
        AND ISNULL(v.ClaveOrganica0, '') = ISNULL(@org0, '')
        AND ISNULL(v.ClaveOrganica1, '') = ISNULL(@org1, '')
        AND ISNULL(v.ClaveOrganica2, '') = ISNULL(@org2, '')
        AND ISNULL(v.ClaveOrganica3, '') = ISNULL(@org3, '');
    `);

  if (!Array.isArray(result.recordsets) || result.recordsets.length < 2) {
    throw new Error('AFILIADO_DUPLICIDAD_NO_VERIFICABLE');
  }
  const [porAfiliadoOrg, porVigente] = result.recordsets;
  const duplicado = porAfiliadoOrg[0] ?? porVigente[0] ?? null;
  if (duplicado) {
    throw new AfiliadoYaExisteError({
      interno,
      organica,
      afiliadoIdExistente: duplicado.afiliadoIdExistente == null ? null : Number(duplicado.afiliadoIdExistente),
      afiliadoOrgIdExistente: duplicado.afiliadoOrgIdExistente == null ? null : Number(duplicado.afiliadoOrgIdExistente),
      fuente: String(duplicado.fuente) as 'AFILIADO_ORG' | 'AFILIADO_ORG_VIGENTE'
    });
  }
}
