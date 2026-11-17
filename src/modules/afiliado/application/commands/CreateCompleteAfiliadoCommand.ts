import { randomUUID } from 'node:crypto';
import { ConnectionPool, Transaction } from 'mssql';
import { sql } from '../../../../db/mssql.js';
import { executeSelectableProcedure } from '../../../../db/firebird.js';
import { CreateCompleteAfiliadoData, CompleteAfiliadoResult } from '../../domain/entities/CompleteAfiliado.js';
import { getPool } from '../../../../db/mssql.js';
import pino from 'pino';
import { DomainError } from '../../../../utils/errors.js';
import { validarQuincenaAplicacion } from '../../infrastructure/services/AfiliadoQuincenaService.js';
import {
  AfiliadoRegistrationError,
  AfiliadoValidationError,
  AfiliadoYaExisteError,
  InternoActivoOtraEntidadError,
  InternoValidacionEntidadIncompletaError
} from '../../domain/errors.js';
import { syncMovimientoNominaDiasLaborados, validarMovimientoAntesDeTxt, validarMovimientoUnicoEnPeriodo } from '../../infrastructure/services/MovimientoNominaDiasLaboradosService.js';
import { validarFechaMovimientoPeriodo } from '../../domain/services/MovimientoFechaPolicy.js';
import { AsignacionesRepository } from '../../../asignaciones/infrastructure/persistence/AsignacionesRepository.js';
import { AsignacionesFirebirdService } from '../../../asignaciones/infrastructure/firebird/AsignacionesFirebirdService.js';
import type { IOrgPersonalRepository } from '../../../orgPersonal/domain/repositories/IOrgPersonalRepository.js';
import { reintentarUnaVezPkMovimiento } from '../utils/movimientoPkRetry.js';

const logger = pino({
  name: 'createCompleteAfiliadoCommand',
  level: process.env.LOG_LEVEL || 'info'
});

// Cache para verificar si la columna numQuinquenios existe en afi.AfiliadoOrg
let cachedHasNumQuinquenios: boolean | null = null;

async function hasNumQuinqueniosColumn(executor: Transaction): Promise<boolean> {
  if (cachedHasNumQuinquenios !== null) return cachedHasNumQuinquenios;
  const r = await executor.request().query(`
    SELECT COL_LENGTH('afi.AfiliadoOrg', 'numQuinquenios') AS len
  `);
  cachedHasNumQuinquenios = r.recordset[0]?.len != null;
  return cachedHasNumQuinquenios;
}

export class CreateCompleteAfiliadoCommand {
  constructor(
    private mssqlPool: ConnectionPool,
    private asignacionesFirebirdService: AsignacionesFirebirdService,
    private orgPersonalRepo: IOrgPersonalRepository
  ) {}

  async execute(data: CreateCompleteAfiliadoData): Promise<CompleteAfiliadoResult> {
    const logContext = {
      operation: 'createCompleteAfiliado',
      curp: data.afiliado.curp,
      rfc: data.afiliado.rfc,
      numeroSeguroSocial: data.afiliado.numeroSeguroSocial,
      usuario: data.movimiento.creadoPor
    };

    logger.info(logContext, 'Iniciando creación completa de afiliado');

    const transaction = this.mssqlPool.transaction();
    try {
      const internoDeclarado = Number(data.afiliadoOrg.interno ?? data.afiliado.interno ?? 0);
      let internoAlta: number | null = Number.isInteger(internoDeclarado) && internoDeclarado > 0 ? internoDeclarado : null;
      if (internoAlta === null && data.movimiento.tipoMovimientoId === 1) {
        internoAlta = await this.resolverInternoPorCurp(data);
      }
      if (data.movimiento.tipoMovimientoId === 1) {
        if (internoAlta !== null) {
          await this.validarEntidadAlta(data, internoAlta);
        } else {
          logger.warn(
            { ...logContext, reason: 'alta_sin_interno' },
            'Alta sin interno en el padron: se omite la relacion vigente y la validacion de entidad'
          );
        }
      }
      await transaction.begin();
      if (internoAlta !== null) {
        await this.validarAfiliadoNoDuplicado(transaction, data, internoAlta);
      } else {
        await this.validarAfiliadoNoDuplicadoPorCurp(transaction, data);
      }

      // Determinar el periodo dentro de la transacción del alta.
      let quincenaAplicacion = data.afiliado.quincenaAplicacion;
      let anioAplicacion = data.afiliado.anioAplicacion;

      if (!quincenaAplicacion || !anioAplicacion) {
        const quincenaData = await this.getQuincenaAplicacion(
          data.afiliadoOrg.claveOrganica0 || '',
          data.afiliadoOrg.claveOrganica1,
          data.afiliadoOrg.claveOrganica2,
          data.afiliadoOrg.claveOrganica3,
          data.movimiento.creadoPor || undefined,
          transaction
        );
        quincenaAplicacion = quincenaData.quincena;
        anioAplicacion = quincenaData.anio;
        logger.info({
          ...logContext,
          quincenaAplicacion,
          anioAplicacion,
          claveOrganica0: data.afiliadoOrg.claveOrganica0,
          claveOrganica1: data.afiliadoOrg.claveOrganica1,
          claveOrganica2: data.afiliadoOrg.claveOrganica2,
          claveOrganica3: data.afiliadoOrg.claveOrganica3
        }, 'Quincena calculada para orgánica');
      }
      validarQuincenaAplicacion(quincenaAplicacion, anioAplicacion);
      validarFechaMovimientoPeriodo(
        data.movimiento.tipoMovimientoId,
        data.movimiento.fechaMovimiento,
        anioAplicacion,
        quincenaAplicacion
      );
      await validarMovimientoAntesDeTxt({
        executor: transaction,
        anio: anioAplicacion,
        quincena: quincenaAplicacion,
        organica0: data.afiliadoOrg.claveOrganica0,
        organica1: data.afiliadoOrg.claveOrganica1,
        organica2: data.afiliadoOrg.claveOrganica2,
        organica3: data.afiliadoOrg.claveOrganica3
      });

      await validarMovimientoUnicoEnPeriodo({
        executor: transaction,
        interno: internoAlta,
        quincena: quincenaAplicacion,
        anio: anioAplicacion
      });

      // Auto-generar folio si no se proporciona o es 0
      let folio = data.afiliado.folio;
      if (!folio || folio === 0) {
        const folioResult = await transaction.request().query(`
          SELECT ISNULL(MAX(folio), 0) + 1 AS nextFolio
          FROM afi.Afiliado WITH (UPDLOCK, HOLDLOCK)
        `);
        folio = folioResult.recordset[0].nextFolio;
        logger.info({ ...logContext, folio }, 'Folio auto-generado para afiliado');
      }

      // Insertar Afiliado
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
        .input('interno', sql.Int, internoAlta)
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
        .input('codigoPostal', sql.Int, data.afiliado.codigoPostal ?? data.afiliado.domicilioCodigoPostal)
        .input('numValidacion', sql.Int, 1)
        .input('afiliadosComplete', sql.Int, 0);

      const afiliadoResult = await afiliadoRequest.query(`
        INSERT INTO afi.Afiliado (
          folio, apellidoPaterno, apellidoMaterno, nombre, curp, rfc,
          numeroSeguroSocial, fechaNacimiento, entidadFederativaNacId,
          domicilioCalle, domicilioNumeroExterior, domicilioNumeroInterior,
          domicilioEntreCalle1, domicilioEntreCalle2, domicilioColonia,
          domicilioCodigoPostal, telefono, estadoCivilId, sexo,
          correoElectronico, estatus, interno, noEmpleado, localidad,
          municipio, estado, pais, dependientes, poseeInmuebles,
          fechaCarta, nacionalidad, fechaAlta, celular, expediente,
          quincenaAplicacion, anioAplicacion, codigoPostal, numValidacion, afiliadosComplete
        )
        OUTPUT INSERTED.*
        VALUES (
          @folio, @apellidoPaterno, @apellidoMaterno, @nombre, @curp, @rfc,
          @numeroSeguroSocial, @fechaNacimiento, @entidadFederativaNacId,
          @domicilioCalle, @domicilioNumeroExterior, @domicilioNumeroInterior,
          @domicilioEntreCalle1, @domicilioEntreCalle2, @domicilioColonia,
          @domicilioCodigoPostal, @telefono, @estadoCivilId, @sexo,
          @correoElectronico, @estatus, @interno, @noEmpleado, @localidad,
          @municipio, @estado, @pais, @dependientes, @poseeInmuebles,
          @fechaCarta, @nacionalidad, @fechaAlta, @celular, @expediente,
          @quincenaAplicacion, @anioAplicacion, @codigoPostal, @numValidacion, @afiliadosComplete
        )
      `);

      const afiliadoRow = afiliadoResult.recordset[0];
      const afiliadoId = afiliadoRow.id;
      logger.info({
        ...logContext,
        afiliadoId,
        folio,
        quincenaAplicacion,
        anioAplicacion
      }, 'Afiliado creado exitosamente');

      // Insertar AfiliadoOrg
      // Verificar si la columna numQuinquenios existe
      const hasNumQuinquenios = await hasNumQuinqueniosColumn(transaction);
      const categoriaPuestoOrgId = Number(data.afiliadoOrg.categoriaPuestoOrgId) > 0
        ? Number(data.afiliadoOrg.categoriaPuestoOrgId)
        : null;
      const categoriaParaAfiliadoOrg = categoriaPuestoOrgId !== null && internoAlta === null
        ? categoriaPuestoOrgId
        : null;

      const afiliadoOrgRequest = transaction.request()
        .input('afiliadoId', sql.Int, afiliadoId)
        .input('nivel0Id', sql.BigInt, data.afiliadoOrg.nivel0Id)
        .input('nivel1Id', sql.BigInt, data.afiliadoOrg.nivel1Id)
        .input('nivel2Id', sql.BigInt, data.afiliadoOrg.nivel2Id)
        .input('nivel3Id', sql.BigInt, data.afiliadoOrg.nivel3Id)
        .input('claveOrganica0', sql.VarChar(30), data.afiliadoOrg.claveOrganica0)
        .input('claveOrganica1', sql.VarChar(30), data.afiliadoOrg.claveOrganica1)
        .input('claveOrganica2', sql.VarChar(30), data.afiliadoOrg.claveOrganica2)
        .input('claveOrganica3', sql.VarChar(30), data.afiliadoOrg.claveOrganica3)
        .input('interno', sql.Int, internoAlta)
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
        .input('categoriaPuestoOrgId', sql.BigInt, categoriaParaAfiliadoOrg)
        .input('ctxFechaEfectiva', sql.Date, data.movimiento.fechaMovimiento ? new Date(data.movimiento.fechaMovimiento) : new Date())
        .input('ctxMotivo', sql.NVarChar(500), 'ALTA_AFILIADO')
        .input('ctxActor', sql.NVarChar(100), data.movimiento.creadoPorUid
          ?? (data.movimiento.creadoPor != null ? String(data.movimiento.creadoPor) : null));

      // Agregar numQuinquenios solo si la columna existe
      if (hasNumQuinquenios) {
        afiliadoOrgRequest.input('numQuinquenios', sql.Int, data.afiliadoOrg.numQuinquenios ?? 1);
      }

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
          dOtrasPrestaciones, dQuinquenios, aplicar, bc, porcentaje, CategoriaPuestoOrgId
          ${hasNumQuinquenios ? ', numQuinquenios' : ''}
        )
        OUTPUT INSERTED.id INTO @insertedAfiliadoOrg (id)
        VALUES (
          @afiliadoId, @nivel0Id, @nivel1Id, @nivel2Id, @nivel3Id,
          @claveOrganica0, @claveOrganica1, @claveOrganica2, @claveOrganica3,
          @interno, @sueldo, @otrasPrestaciones, @quinquenios, @activo,
          @fechaMovAlt, @orgs1, @orgs2, @orgs3, @orgs4, @dSueldo,
          @dOtrasPrestaciones, @dQuinquenios, @aplicar, @bc, @porcentaje, @categoriaPuestoOrgId
          ${hasNumQuinquenios ? ', @numQuinquenios' : ''}
        );

        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoFechaEfectiva', @value = NULL;
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoMotivo', @value = NULL;
        EXEC sys.sp_set_session_context @key = N'CategoriaPuestoActor', @value = NULL;

        SELECT ao.*
        FROM afi.AfiliadoOrg ao
        INNER JOIN @insertedAfiliadoOrg inserted ON inserted.id = ao.id;
      `);

      const afiliadoOrgRow = afiliadoOrgResult.recordset[0];

      // F5: el alta deja la categoría vigente en AfiliadoOrgVigente. El
      // histórico EFECTIVA lo escribe el trigger con el contexto de sesión.
      if (categoriaPuestoOrgId !== null && internoAlta !== null) {
        const asignacionesRepo = new AsignacionesRepository(this.mssqlPool);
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
            interno: internoAlta,
            claveOrganica0: data.afiliadoOrg.claveOrganica0 ?? '',
            claveOrganica1: data.afiliadoOrg.claveOrganica1,
            claveOrganica2: data.afiliadoOrg.claveOrganica2,
            claveOrganica3: data.afiliadoOrg.claveOrganica3,
            categoriaPuestoOrgId: categoriaPuestoOrgId,
            sueldoBrutoMensual: data.afiliadoOrg.sueldo ?? 0,
            porcentaje: data.afiliadoOrg.porcentaje ?? 0,
            bc: data.afiliadoOrg.bc,
            afiliadoOrgIdOrigen: Number(afiliadoOrgRow.id),
            fechaInicio: fechaEfectiva,
            actor
          });

          if (!upsert.afiliadoOrgVigenteId) {
            throw new AfiliadoRegistrationError(
              'No se pudo crear ni actualizar la relación vigente del alta.',
              { afiliadoId, interno: internoAlta }
            );
          }

          // M9: si la vigente ya existía (carrera con el guard de duplicidad),
          // re-vincular la identidad al afiliado/org recién creados para no
          // dejar AfiliadoId/AfiliadoOrgIdOrigen apuntando al alta anterior.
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

      // Calcular quincenaId para el movimiento
      let quincenaId = data.movimiento.quincenaId;
      if (!quincenaId) {
        quincenaId = `${anioAplicacion}-${String(quincenaAplicacion).padStart(2, '0')}`;
      }

      // Insertar Movimiento
      const insertarMovimiento = () => transaction.request()
        .input('quincenaId', sql.VarChar(30), quincenaId)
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
        .query(`
        INSERT INTO afi.Movimiento (
          quincenaId, tipoMovimientoId, afiliadoId, fecha, fechaMovimiento,
          observaciones, folio, estatus, creadoPor, creadoPorUid, entregaRendimiento
        )
        OUTPUT INSERTED.*
        VALUES (
          @quincenaId, @tipoMovimientoId, @afiliadoId, @fecha, @fechaMovimiento,
          @observaciones, @folio, @estatus, @creadoPor, @creadoPorUid, @entregaRendimiento
        )
      `);

      // Reintento unico si la secuencia afi.seq_afi_Movimiento_id esta rezagada
      // (PK duplicada). El intento fallido ya consume el valor de la secuencia.
      const movimientoResult = await reintentarUnaVezPkMovimiento(insertarMovimiento, (error) => {
        logger.warn({ ...logContext, afiliadoId }, `PK_Movimiento duplicada al insertar movimiento, reintentando: ${(error as Error)?.message}`);
      });
      const movimientoRow = movimientoResult.recordset[0];

      await syncMovimientoNominaDiasLaborados({
        executor: transaction,
        tipoMovimientoId: data.movimiento.tipoMovimientoId,
        quincenaId,
        fechaMovimiento: data.movimiento.fechaMovimiento,
        categoriaPuestoOrgId: data.afiliadoOrg.categoriaPuestoOrgId ?? null,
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

      // Commit transacción
      await transaction.commit();

      logger.info({
        ...logContext,
        afiliadoId: afiliadoRow.id,
        afiliadoOrgId: afiliadoOrgRow.id,
        movimientoId: movimientoRow.id
      }, 'Creación completa de afiliado finalizada exitosamente');

      // Mapear resultados
      return {
        afiliado: {
          id: afiliadoRow.id,
          folio: afiliadoRow.folio,
          apellidoPaterno: afiliadoRow.apellidoPaterno,
          apellidoMaterno: afiliadoRow.apellidoMaterno,
          codigoPostal: afiliadoRow.codigoPostal,
          numValidacion: afiliadoRow.numValidacion,
          afiliadosComplete: afiliadoRow.afiliadosComplete,
          nombre: afiliadoRow.nombre,
          curp: afiliadoRow.curp,
          rfc: afiliadoRow.rfc,
          numeroSeguroSocial: afiliadoRow.numeroSeguroSocial,
          fechaNacimiento: afiliadoRow.fechaNacimiento?.toISOString().split('T')[0] || null,
          entidadFederativaNacId: afiliadoRow.entidadFederativaNacId,
          domicilioCalle: afiliadoRow.domicilioCalle,
          domicilioNumeroExterior: afiliadoRow.domicilioNumeroExterior,
          domicilioNumeroInterior: afiliadoRow.domicilioNumeroInterior,
          domicilioEntreCalle1: afiliadoRow.domicilioEntreCalle1,
          domicilioEntreCalle2: afiliadoRow.domicilioEntreCalle2,
          domicilioColonia: afiliadoRow.domicilioColonia,
          domicilioCodigoPostal: afiliadoRow.domicilioCodigoPostal,
          telefono: afiliadoRow.telefono,
          estadoCivilId: afiliadoRow.estadoCivilId,
          sexo: afiliadoRow.sexo,
          correoElectronico: afiliadoRow.correoElectronico,
          estatus: afiliadoRow.estatus === 1 || afiliadoRow.estatus === true,
          interno: afiliadoRow.interno,
          noEmpleado: afiliadoRow.noEmpleado,
          localidad: afiliadoRow.localidad,
          municipio: afiliadoRow.municipio,
          estado: afiliadoRow.estado,
          pais: afiliadoRow.pais,
          dependientes: afiliadoRow.dependientes,
          poseeInmuebles: afiliadoRow.poseeInmuebles === 1 || afiliadoRow.poseeInmuebles === true ? true : afiliadoRow.poseeInmuebles === 0 || afiliadoRow.poseeInmuebles === false ? false : null,
          fechaCarta: afiliadoRow.fechaCarta?.toISOString().split('T')[0] || null,
          nacionalidad: afiliadoRow.nacionalidad,
          fechaAlta: afiliadoRow.fechaAlta?.toISOString().split('T')[0] || null,
          celular: afiliadoRow.celular,
          expediente: afiliadoRow.expediente,
          quincenaAplicacion: afiliadoRow.quincenaAplicacion,
          anioAplicacion: afiliadoRow.anioAplicacion,
          createdAt: afiliadoRow.createdAt?.toISOString() || new Date().toISOString(),
          updatedAt: afiliadoRow.updatedAt?.toISOString() || new Date().toISOString()
        },
        afiliadoOrg: {
          id: afiliadoOrgRow.id,
          afiliadoId: afiliadoOrgRow.afiliadoId,
          nivel0Id: afiliadoOrgRow.nivel0Id,
          nivel1Id: afiliadoOrgRow.nivel1Id,
          nivel2Id: afiliadoOrgRow.nivel2Id,
          nivel3Id: afiliadoOrgRow.nivel3Id,
          claveOrganica0: afiliadoOrgRow.claveOrganica0,
          claveOrganica1: afiliadoOrgRow.claveOrganica1,
          claveOrganica2: afiliadoOrgRow.claveOrganica2,
          claveOrganica3: afiliadoOrgRow.claveOrganica3,
          interno: afiliadoOrgRow.interno,
          sueldo: afiliadoOrgRow.sueldo,
          otrasPrestaciones: afiliadoOrgRow.otrasPrestaciones,
          quinquenios: afiliadoOrgRow.quinquenios,
          numQuinquenios: hasNumQuinquenios ? afiliadoOrgRow.numQuinquenios : null,
          activo: afiliadoOrgRow.activo === 1 || afiliadoOrgRow.activo === true,
          fechaMovAlt: afiliadoOrgRow.fechaMovAlt?.toISOString().split('T')[0] || null,
          orgs1: afiliadoOrgRow.orgs1,
          orgs2: afiliadoOrgRow.orgs2,
          orgs3: afiliadoOrgRow.orgs3,
          orgs4: afiliadoOrgRow.orgs4,
          dSueldo: afiliadoOrgRow.dSueldo,
          dOtrasPrestaciones: afiliadoOrgRow.dOtrasPrestaciones,
          dQuinquenios: afiliadoOrgRow.dQuinquenios,
          aplicar: afiliadoOrgRow.aplicar === 1 || afiliadoOrgRow.aplicar === true ? true : afiliadoOrgRow.aplicar === 0 || afiliadoOrgRow.aplicar === false ? false : null,
          bc: afiliadoOrgRow.bc,
          porcentaje: afiliadoOrgRow.porcentaje,
          categoriaPuestoOrgId: afiliadoOrgRow.CategoriaPuestoOrgId ?? null,
          createdAt: afiliadoOrgRow.createdAt?.toISOString() || new Date().toISOString(),
          updatedAt: afiliadoOrgRow.updatedAt?.toISOString() || new Date().toISOString()
        },
        movimiento: {
          id: movimientoRow.id,
          quincenaId: movimientoRow.quincenaId,
          tipoMovimientoId: movimientoRow.tipoMovimientoId,
          afiliadoId: movimientoRow.afiliadoId,
          fecha: movimientoRow.fecha?.toISOString().split('T')[0] || null,
          fechaMovimiento: movimientoRow.fechaMovimiento?.toISOString().split('T')[0] || null,
          observaciones: movimientoRow.observaciones,
          entregaRendimiento: movimientoRow.entregaRendimiento ?? null,
          motivoBajaId: movimientoRow.motivoBajaId ?? null,
          folio: movimientoRow.folio,
          estatus: movimientoRow.estatus,
          creadoPor: movimientoRow.creadoPor,
          creadoPorUid: movimientoRow.creadoPorUid,
          createdAt: movimientoRow.createdAt?.toISOString() || new Date().toISOString()
        }
      };
    } catch (error) {
      await transaction.rollback().catch((rollbackError) => {
        logger.warn({ err: rollbackError }, 'Rollback no disponible; se conserva el error original');
      });
      const errorMessage = error instanceof Error ? error.message : 'Error desconocido';
      const errorStack = error instanceof Error ? error.stack : undefined;

      logger.error({
        ...logContext,
        error: errorMessage,
        stack: errorStack
      }, 'Error al crear afiliado completo, transacción revertida');

      if (error instanceof DomainError) throw error;
      if (error instanceof Error && (
        error.message.startsWith('MOVIMIENTO_FECHA_')
        || error.message.startsWith('MOVIMIENTO_PERIODO_')
        || error.message.startsWith('MOVIMIENTO_EXISTENTE_')
        || error.message.startsWith('MOVIMIENTO_NOMINA_')
        || error.message === 'MOVIMIENTO_POSTERIOR_TXT_NO_PERMITIDO'
      )) {
        throw error;
      }

      throw new AfiliadoRegistrationError('Error al crear afiliado completo');
    }
  }

  /**
   * B1: validación obligatoria de entidad en toda alta (tipoMovimientoId=1)
   * con interno > 0, independiente del flag esCambioEntidad del cliente.
   * M6: valida org0/org1 antes de normalizar para responder 400, no 500.
   */
  private async validarEntidadAlta(data: CreateCompleteAfiliadoData, interno: number): Promise<void> {
    const org0 = data.afiliadoOrg.claveOrganica0;
    const org1 = data.afiliadoOrg.claveOrganica1;

    if (!org0 || !org1) {
      throw new AfiliadoValidationError(
        'El alta requiere orgánica 0 y 1 para validar la entidad del interno.',
        { field: 'claveOrganica', reason: 'organica_requerida_alta' }
      );
    }
    for (const [campo, valor] of [['claveOrganica0', org0], ['claveOrganica1', org1]] as const) {
      const normalizado = String(valor ?? '').trim().toUpperCase();
      if (!/^[A-Z0-9]{1,2}$/.test(normalizado)) {
        throw new AfiliadoValidationError(
          `El alta requiere ${campo} con 1 o 2 caracteres alfanuméricos (recibido: ${valor}).`,
          { field: campo, reason: 'organica_invalida_alta' }
        );
      }
    }

    const resultado = await this.asignacionesFirebirdService.internoActivoEnOtraEntidad(
      interno,
      org0,
      org1
    );

    if (resultado.activasEnOtras.length > 0) {
      throw new InternoActivoOtraEntidadError(resultado.activasEnOtras);
    }
    if (resultado.noVerificables.length > 0) {
      throw new InternoValidacionEntidadIncompletaError(resultado.noVerificables);
    }
  }

  /**
   * B2: guard de duplicidad del alta. Antes de insertar afi.Afiliado verifica
   * por interno si ya existe un afiliado en la orgánica destino
   * (afi.AfiliadoOrg) o una relación ACTIVA en afi.AfiliadoOrgVigente; si hay,
   * responde 409 AFILIADO_YA_EXISTE. No se duplica por CURP/RFC.
   */
  private async resolverInternoPorCurp(data: CreateCompleteAfiliadoData): Promise<number | null> {
    const curp = String(data.afiliado.curp ?? '').trim();
    const org0 = String(data.afiliadoOrg.claveOrganica0 ?? '').trim();
    const org1 = String(data.afiliadoOrg.claveOrganica1 ?? '').trim();
    if (!curp || !org0 || !org1) return null;
    try {
      const registro = await this.orgPersonalRepo.findBySearch(curp, { org0, org1 });
      const interno = Number(registro?.interno ?? 0);
      if (Number.isInteger(interno) && interno > 0) {
        logger.info({ curp, interno, reason: 'interno_resuelto_por_curp' }, 'Interno resuelto desde Firebird para el alta');
        return interno;
      }
    } catch (error: any) {
      logger.warn({ curp, error: error?.message, reason: 'interno_no_resuelto' }, 'No se pudo resolver el interno por CURP');
    }
    return null;
  }

  private async validarAfiliadoNoDuplicadoPorCurp(
    executor: Transaction,
    data: CreateCompleteAfiliadoData
  ): Promise<void> {
    const curp = String(data.afiliado.curp ?? '').trim();
    if (!curp) return;
    const result = await executor.request()
      .input('curp', sql.VarChar(30), curp)
      .query(`
        SELECT TOP 1 a.id AS afiliadoIdExistente
        FROM afi.Afiliado a WITH (UPDLOCK, HOLDLOCK)
        WHERE UPPER(LTRIM(RTRIM(ISNULL(a.curp, '')))) = UPPER(LTRIM(RTRIM(@curp)));
      `);
    const existente = result.recordset[0];
    if (!existente) return;
    throw new AfiliadoYaExisteError({
      interno: null,
      organica: {
        org0: data.afiliadoOrg.claveOrganica0 ?? '',
        org1: data.afiliadoOrg.claveOrganica1 ?? '',
        org2: data.afiliadoOrg.claveOrganica2 ?? null,
        org3: data.afiliadoOrg.claveOrganica3 ?? null
      },
      afiliadoIdExistente: existente.afiliadoIdExistente == null ? null : Number(existente.afiliadoIdExistente),
      afiliadoOrgIdExistente: null,
      fuente: 'AFILIADO_CURP',
      curp
    });
  }

  private async validarAfiliadoNoDuplicado(
    executor: Transaction,
    data: CreateCompleteAfiliadoData,
    interno: number
  ): Promise<void> {
    const organica = {
      org0: data.afiliadoOrg.claveOrganica0 ?? '',
      org1: data.afiliadoOrg.claveOrganica1 ?? '',
      org2: data.afiliadoOrg.claveOrganica2 ?? null,
      org3: data.afiliadoOrg.claveOrganica3 ?? null
    };

    const result = await executor.request()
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
      throw new AfiliadoRegistrationError('No se pudo verificar la duplicidad del alta');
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

  private async getQuincenaAplicacion(
    org0: string,
    org1?: string | null,
    org2?: string | null,
    org3?: string | null,
    userId?: number,
    executor?: Transaction
  ): Promise<{ quincena: number; anio: number }> {
    const p = executor ?? await getPool();
    
    const whereConditions = ['Org0 = @Org0'];
    const request = p.request().input('Org0', sql.Char(2), org0);
    
    let orgNivel = 0;
    if (org1) {
      whereConditions.push('Org1 = @Org1');
      request.input('Org1', sql.Char(2), org1);
      orgNivel = 1;
    }
    if (org2) {
      whereConditions.push('Org2 = @Org2');
      request.input('Org2', sql.Char(2), org2);
      orgNivel = 2;
    }
    if (org3) {
      whereConditions.push('Org3 = @Org3');
      request.input('Org3', sql.Char(2), org3);
      orgNivel = 3;
    }
    
    const result = await request.query(`
      SELECT TOP 1 Quincena, Anio, Accion
      FROM afec.BitacoraAfectacionOrg
      WHERE ${whereConditions.join(' AND ')}
      ORDER BY Anio DESC, Quincena DESC, CreatedAt DESC
    `);

    let quincena: number;
    let anio: number;
    let needsRegistration = false;

    if (result.recordset.length === 0) {
      // No hay registros para esta orgánica, consultar Firebird para obtener quincena y año
      try {
        // Validar que org0 y org1 existan antes de consultar Firebird
        if (!org0 || !org1) {
          throw new Error('org0 y org1 son requeridos para consultar Firebird');
        }

        logger.info({
          org0, org1, org2, org3
        }, 'No existe quincena para orgánica, consultando Firebird AP_G_APLICADO_TIPO...');
        
        // Consultar Firebird para obtener quincena y fecha usando helper de SP
        const result = await executeSelectableProcedure('AP_G_APLICADO_TIPO', [org0, org1, '01', '01'], {
          alias: 'p',
          columns: ['p.QUINCENA', 'p.FECHA'],
          scope: { org0, org1 }
        });

        if (!result || result.length === 0) {
          throw new Error('AP_G_APLICADO_TIPO no retornó resultados');
        }

        const firebirdResult = {
          QUINCENA: result[0].QUINCENA,
          FECHA: result[0].FECHA
        };

        // Parsear QUINCENA: formato QQAA (quincena 2 dígitos + año 2 últimos dígitos)
        // Ejemplo: 2125 = quincena 21 del año 2025
        const quincenaStr = String(firebirdResult.QUINCENA).padStart(4, '0');
        if (!/^\d{4}$/.test(quincenaStr)) throw new Error('QUINCENA_FIREBIRD_INVALIDA');
        const quincenaParsed = parseInt(quincenaStr.substring(0, 2));
        const anioSuffix = parseInt(quincenaStr.substring(2, 4));
        const anioFromQuincena = 2000 + anioSuffix; // Asumiendo siglo 20xx

        // Parsear FECHA: formato DD.MM.YYYY (ej: 15.11.2025)
        let anioFromFecha: number | null = null;
        if (firebirdResult.FECHA) {
          const fechaParts = firebirdResult.FECHA.split('.');
          if (fechaParts.length === 3) {
            const anioFecha = parseInt(fechaParts[2]);
            if (!isNaN(anioFecha) && anioFecha >= 2000 && anioFecha <= 2100) {
              anioFromFecha = anioFecha;
            }
          }
        }

        // Validar y usar los valores parseados
        if (quincenaParsed >= 1 && quincenaParsed <= 24 && anioFromQuincena >= 2000 && anioFromQuincena <= 2100) {
          quincena = quincenaParsed;
          // Preferir año de FECHA si está disponible y es válido, sino usar año de QUINCENA
          anio = anioFromFecha && anioFromFecha >= 2000 && anioFromFecha <= 2100 ? anioFromFecha : anioFromQuincena;
          needsRegistration = true;
          logger.info({
            org0, org1, org2, org3, quincena, anio,
            quincenaRaw: firebirdResult.QUINCENA,
            fechaRaw: firebirdResult.FECHA
          }, 'Quincena obtenida de Firebird');
        } else {
          throw new Error(`Valores parseados inválidos: quincena=${quincenaParsed}, año=${anioFromQuincena}`);
        }
      } catch (error: unknown) {
        // M8: si no se puede determinar la quincena del alta, fallar en lugar
        // de asumir quincena 1 y registrar una afectación inventada.
        const errorMessage = error instanceof Error ? error.message : 'Error desconocido';
        logger.error({
          org0, org1, org2, org3,
          error: errorMessage
        }, 'No se pudo determinar la quincena del alta desde Firebird; el alta se rechaza');
        throw new AfiliadoValidationError(
          'No se pudo determinar la quincena de aplicación para la orgánica (Firebird no disponible o sin quincena); el alta se rechaza.',
          { field: 'periodo', reason: 'quincena_no_determinable' }
        );
      }
    } else {
      const lastRecord = result.recordset[0];
      const lastQuincena = lastRecord.Quincena;
      const lastAnio = lastRecord.Anio;
      const accion = lastRecord.Accion;

      if (accion === 'Completa') {
        quincena = lastQuincena === 24 ? 1 : lastQuincena + 1;
        anio = lastQuincena === 24 ? lastAnio + 1 : lastAnio;
        needsRegistration = true;
        logger.info({
          org0, org1, org2, org3, quincena, anio, lastQuincena, lastAnio, accion
        }, 'Última acción fue Completa, calculando nueva quincena');
      } else {
        quincena = lastQuincena;
        anio = lastAnio;
        logger.info({
          org0, org1, org2, org3, quincena, anio, accion
        }, 'Usando quincena existente');
      }
    }

    validarQuincenaAplicacion(quincena, anio);
    if (needsRegistration) {
      try {
        // Validar si ya existe un registro con Accion = 'Aplicar' para la misma orgánica
        const checkDuplicateRequest = p.request()
          .input('Org0', sql.Char(2), org0)
          .input('Org1', sql.Char(2), org1 || null);

        const duplicateCheck = await checkDuplicateRequest.query(`
          SELECT TOP 1 Quincena, Anio, Accion, CreatedAt
          FROM afec.BitacoraAfectacionOrg
          WHERE Org0 = @Org0
            AND Org1 = @Org1
            AND Accion = 'Aplicar'
            AND Entidad = 'AFILIADOS'
          ORDER BY CreatedAt DESC
        `);

        if (duplicateCheck.recordset.length > 0) {
          const existingRecord = duplicateCheck.recordset[0];
          logger.info({
            org0, org1, org2, org3,
            existingQuincena: existingRecord.Quincena,
            existingAnio: existingRecord.Anio,
            existingCreatedAt: existingRecord.CreatedAt
          }, `Ya existe un registro con Accion = 'Aplicar' para orgánica ${org0}/${org1 || 'NULL'}. Usando quincena existente`);
          // Continuar como si se hubiera registrado exitosamente, usando los valores del registro existente
          quincena = existingRecord.Quincena;
          anio = existingRecord.Anio;
        } else {
          // No existe registro duplicado, proceder con el registro normal
          const registerRequest = p.request()
            .input('Entidad', sql.NVarChar(128), 'AFILIADOS')
            .input('Anio', sql.SmallInt, anio)
            .input('Quincena', sql.TinyInt, quincena)
            .input('OrgNivel', sql.TinyInt, orgNivel)
            .input('Org0', sql.Char(2), org0)
            .input('Org1', sql.Char(2), org1 || null)
            .input('Org2', sql.Char(2), org2 || null)
            .input('Org3', sql.Char(2), org3 || null)
            .input('Accion', sql.VarChar(20), 'Aplicar')
            .input('Resultado', sql.VarChar(10), 'OK')
            .input('Mensaje', sql.NVarChar(4000), `Quincena ${quincena}/${anio} creada automáticamente para afiliación`)
            .input('Usuario', sql.NVarChar(100), userId ? `Usuario_${userId}` : 'Sistema')
            .input('AppName', sql.NVarChar(100), 'BICSN_Afiliados')
            .input('Ip', sql.NVarChar(64), 'localhost');

          await registerRequest.execute('afec.usp_RegistrarAfectacionOrg');
          logger.info({
            org0, org1, org2, org3, quincena, anio, userId
          }, 'Quincena registrada exitosamente en BitacoraAfectacionOrg');
        }
      } catch (error: unknown) {
        // M8: el error de bitácora no se traga; sin afectación registrada la
        // quincena del alta queda sin respaldo y el alta se detiene.
        const errorMessage = error instanceof Error ? error.message : 'Error desconocido';
        logger.error({
          org0, org1, org2, org3, quincena, anio, userId, error: errorMessage
        }, 'Error al registrar quincena en afectación; el alta se rechaza');
        throw new AfiliadoRegistrationError(
          'No se pudo registrar la quincena de afectación del alta',
          { originalError: errorMessage, org0, org1 }
        );
      }
    }

    validarQuincenaAplicacion(quincena, anio);
    return { quincena, anio };
  }
}
