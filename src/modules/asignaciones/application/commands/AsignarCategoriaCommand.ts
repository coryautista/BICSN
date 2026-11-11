import { getPool, sql } from '../../../../db/mssql.js';
import { AsignacionesRepository, RelacionActivaRow } from '../../infrastructure/persistence/AsignacionesRepository.js';
import { AsignacionesFirebirdService } from '../../infrastructure/firebird/AsignacionesFirebirdService.js';
import {
  AsignarCategoriaInput,
  AsignarResultado,
  CategoriaAsignada,
  DiferenciaCampo,
  EntradaHistorico,
  PropuestaSueldo
} from '../../domain/entities/Asignacion.js';
import {
  AsignacionValidationError,
  AsignacionNotFoundError,
  AsignacionConflictError,
  AsignacionConfirmacionRequeridaError,
  AsignacionSueldoMenorBloqueadoError,
  AsignacionSueldoNoConcuerdaError,
  AsignacionCategoriaPendienteError,
  AsignacionDriftFirebirdError,
  AsignacionCommandError
} from '../../domain/errors.js';
import {
  MOVIMIENTO_TIPO,
  parsePeriodoMovimiento,
  validarFechaMovimientoPeriodo
} from '../../../afiliado/domain/services/MovimientoFechaPolicy.js';
import { randomUUID } from 'node:crypto';
import { AsignacionCredencialOrganicaError } from '../../domain/errors.js';
import { normalizarOrganica } from '../../domain/organica.js';
import {
  validarMovimientoUnicoEnPeriodo,
  validarMovimientoAntesDeTxt
} from '../../../afiliado/infrastructure/services/MovimientoNominaDiasLaboradosService.js';
import pino from 'pino';

const logger = pino({
  name: 'asignarCategoriaCommand',
  level: process.env.LOG_LEVEL || 'info'
});

const centavos = (valor: number): number => Math.round((valor + Number.EPSILON) * 100);
/** Redondea un importe a centavos (misma precision que la columna decimal(18,2)). */
const redondearImporte = (valor: number): number => centavos(valor) / 100;

/** Compara importes en centavos: la tolerancia es simétrica y no depende del orden. */
function importesIguen(a: number | null, b: number | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return centavos(a) === centavos(b);
}

/** Los porcentajes se comparan a la precisión declarada DECIMAL(9,4). */
function porcentajesIguen(a: number | null, b: number | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return Math.round(a * 10000) === Math.round(b * 10000);
}

function textosIguen(a: string | null, b: string | null): boolean {
  return String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase();
}

function fechaIsoValida(valor: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const fecha = new Date(`${valor}T00:00:00.000Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().slice(0, 10) === valor;
}

/** Los THROW de los triggers de categoría usan el rango 52xxx. */
function esErrorTriggerCategoria(error: unknown): boolean {
  const numero = Number((error as { number?: unknown })?.number);
  if (Number.isFinite(numero) && numero >= 52000 && numero <= 52999) return true;
  const mensaje = String((error as { message?: unknown })?.message ?? '').toLowerCase();
  return mensaje.includes('categoria destino no esta activa')
    || mensaje.includes('la categoria no pertenece al ambito organico exacto');
}

function resolverRelacionUnica(
  filas: RelacionActivaRow[],
  interno: number,
  org0: string,
  org1: string
): RelacionActivaRow {
  if (filas.length === 0) {
    throw new AsignacionNotFoundError(`interno=${interno} ${org0}/${org1}`);
  }
  const organicas = new Set(
    filas.map((fila) => [
      fila.relacion.claveOrganica0,
      fila.relacion.claveOrganica1,
      fila.relacion.claveOrganica2,
      fila.relacion.claveOrganica3,
    ].map((valor) => String(valor ?? '').trim().toUpperCase()).join('|')),
  );
  if (organicas.size > 1) {
    throw new AsignacionConflictError(
      `Existen varias relaciones activas para el interno ${interno} en ${org0}/${org1} que difieren en la orgánica 2/3. ` +
      'La relación debe resolverse por la orgánica completa; no se elige una fila en silencio.',
      { organicas: [...organicas] },
    );
  }
  const conCategoria = filas.filter((fila) => fila.categoria !== null);
  if (conCategoria.length > 1) {
    throw new AsignacionConflictError(
      `Existe más de una relación activa con categoría asignada para el interno ${interno} en ${org0}/${org1}.`,
      { afiliadoOrgIds: conCategoria.map((fila) => fila.relacion.afiliadoOrgId) },
    );
  }
  return conCategoria[0] ?? filas[0];
}

type CategoriaConOrg = CategoriaAsignada & {
  org0: string;
  org1: string;
  org2: string | null;
  org3: string | null;
};

export class AsignarCategoriaCommand {
  constructor(
    private asignacionesRepo: AsignacionesRepository,
    private asignacionesFirebirdService: AsignacionesFirebirdService
  ) {}

  async execute(input: AsignarCategoriaInput): Promise<AsignarResultado> {
    this.validateInput(input);

    const logContext = {
      operation: 'asignarCategoria',
      interno: input.interno,
      org0: input.org0,
      org1: input.org1,
      categoriaPuestoOrgId: input.categoriaPuestoOrgId,
      userId: input.userId,
      userUid: input.userUid
    };
    logger.info(logContext, 'Asignando categoría de puesto');

    try {
      const org0 = normalizarOrganica(input.org0);
      const org1 = normalizarOrganica(input.org1);

      // 1. Relación activa en SQL Server: solo por interno + orgánica.
      // Si no existe, el flujo crea la relación vigente sin alta de afiliado ni
      // de AfiliadoOrg (regla de negocio confirmada).
      const filas = await this.asignacionesRepo.findRelacionActiva(input.interno, org0, org1);
      const esNuevaRelacion = filas.length === 0;
      let relacionRow: RelacionActivaRow;
      if (esNuevaRelacion) {
        const afiliado = await this.asignacionesRepo.findAfiliadoUnicoPorInterno(input.interno);
        relacionRow = {
          relacion: {
            afiliadoOrgVigenteId: 0,
            afiliadoOrgId: null,
            afiliadoId: afiliado?.afiliadoId ?? null,
            folio: afiliado?.folio ?? null,
            interno: input.interno,
            curp: afiliado?.curp ?? null,
            rfc: afiliado?.rfc ?? null,
            nombre: afiliado?.nombre ?? null,
            claveOrganica0: org0,
            claveOrganica1: org1,
            claveOrganica2: null,
            claveOrganica3: null,
            sueldo: null,
            porcentaje: null,
            bc: null,
            otrasPrestaciones: null,
            quinquenios: null,
            activo: false,
          },
          categoria: null,
        };
      } else {
        relacionRow = resolverRelacionUnica(filas, input.interno, org0, org1);
      }
      const relacion = relacionRow.relacion;
      const categoriaAnterior = relacionRow.categoria;

      // Una categoría PENDIENTE de aplicación bloquea otra captura.
      if (!esNuevaRelacion) {
        const categoriaPendiente = await this.asignacionesRepo.findCategoriaPendiente(
          relacion.afiliadoOrgVigenteId,
        );
        if (categoriaPendiente) {
          throw new AsignacionCategoriaPendienteError(
            'La relación vigente tiene una categoría pendiente de aplicación. ' +
            'Apruebe o rechace el movimiento CS antes de capturar otro cambio.',
            { categoriaPendiente },
          );
        }
      }

      // 2. Categoría destino: debe ser versionada, de catálogo activo y vigente
      const categoriaNueva = (await this.asignacionesRepo.findCategoriaById(input.categoriaPuestoOrgId)) as CategoriaConOrg | null;
      if (!categoriaNueva) {
        throw new AsignacionNotFoundError(`categoria=${input.categoriaPuestoOrgId}`);
      }
      if (categoriaNueva.categoriaPuestoCatalogoId === null) {
        throw new AsignacionConflictError(
          'La categoría destino no pertenece a un catálogo versionado y no puede asignarse.',
          { categoriaPuestoOrgId: categoriaNueva.categoriaPuestoOrgId },
        );
      }
      if (categoriaNueva.catalogoActivo !== true) {
        throw new AsignacionConflictError(
          'La categoría destino pertenece a un catálogo cerrado.',
          { categoriaPuestoOrgId: categoriaNueva.categoriaPuestoOrgId },
        );
      }
      const fechaEfectiva = new Date(`${input.fechaMovimiento}T00:00:00Z`);
      const vigenciaInicio = new Date(`${categoriaNueva.vigenciaInicio}T00:00:00Z`);
      const vigenciaFin = categoriaNueva.vigenciaFin
        ? new Date(`${categoriaNueva.vigenciaFin}T00:00:00Z`)
        : null;
      if (vigenciaInicio > fechaEfectiva || (vigenciaFin && vigenciaFin < fechaEfectiva)) {
        throw new AsignacionConflictError(
          `La categoría no está vigente en la fecha ${input.fechaMovimiento}.`,
          { vigenciaInicio: categoriaNueva.vigenciaInicio, vigenciaFin: categoriaNueva.vigenciaFin },
        );
      }

      // 3. Orgánica exacta (trigger también la exige). En una relación nueva la
      // identidad orgánica se completa con la de la categoría (org2/org3).
      const orgMatch = esNuevaRelacion
        ? normalizarOrganica(categoriaNueva.org0) === org0 &&
          normalizarOrganica(categoriaNueva.org1) === org1
        : categoriaNueva.org0 === relacion.claveOrganica0 &&
          categoriaNueva.org1 === relacion.claveOrganica1 &&
          categoriaNueva.org2 === relacion.claveOrganica2 &&
          categoriaNueva.org3 === relacion.claveOrganica3;
      if (!orgMatch) {
        throw new AsignacionConflictError(
          'La categoría no pertenece a la orgánica exacta del afiliado.',
          {
            afiliadoOrg: [
              relacion.claveOrganica0,
              relacion.claveOrganica1,
              relacion.claveOrganica2,
              relacion.claveOrganica3,
            ],
            categoria: [categoriaNueva.org0, categoriaNueva.org1, categoriaNueva.org2, categoriaNueva.org3],
          },
        );
      }
      if (esNuevaRelacion) {
        relacion.claveOrganica2 = categoriaNueva.org2 === null ? null : normalizarOrganica(categoriaNueva.org2);
        relacion.claveOrganica3 = categoriaNueva.org3 === null ? null : normalizarOrganica(categoriaNueva.org3);
      }

      // 4. Nuevos valores
      const nuevoPorcentaje = categoriaNueva.porcentaje ?? relacion.porcentaje;
      if (
        nuevoPorcentaje === null ||
        !Number.isFinite(nuevoPorcentaje) ||
        nuevoPorcentaje <= 0 ||
        nuevoPorcentaje > 100
      ) {
        throw new AsignacionConflictError(
          'El porcentaje resultante debe ser finito y estar en el rango (0, 100]; no se puede generar un movimiento CS válido.',
          { porcentaje: nuevoPorcentaje },
        );
      }
      // El sueldo de la categoría es el ingreso bruto mensual por el porcentaje.
      const nuevoSueldo = input.aplicarSueldoCategoria
        ? redondearImporte(categoriaNueva.ingresoBrutoMensual * nuevoPorcentaje / 100)
        : (input.sueldoManual ?? relacion.sueldo);
      if (nuevoSueldo === null || nuevoSueldo <= 0) {
        throw new AsignacionValidationError('sueldo', 'El sueldo resultante debe ser mayor a 0');
      }
      let nuevoBc = categoriaNueva.baseConfianza ?? relacion.bc;

      // 5. Estado actual en Firebird y decisión de cambio.
      // La decisión de asignación compara el sueldo de la categoría con Firebird.
      // La conversión para aplicar AL/CS permanece en la política de movimientos.

      const orgPersonal = await this.asignacionesFirebirdService.getOrgPersonalActual(input.interno, org0, org1);
      if (!orgPersonal) {
        throw new AsignacionConflictError(
          `No existe registro activo en Firebird ORG_PERSONAL para el interno ${input.interno} en ${org0}/${org1}.`,
          { interno: input.interno },
        );
      }

      const candidatos: DiferenciaCampo[] = [
        { campo: 'sueldo', sql: nuevoSueldo, firebird: orgPersonal.sueldo },
        { campo: 'porcentaje', sql: nuevoPorcentaje, firebird: orgPersonal.porcentaje },
        { campo: 'bc', sql: nuevoBc, firebird: orgPersonal.bc },
      ];
      const diferencias = candidatos.filter((d) =>
        d.campo === 'bc'
          ? !textosIguen(d.sql as string | null, d.firebird as string | null)
          : d.campo === 'porcentaje'
            ? !porcentajesIguen(d.sql as number | null, d.firebird as number | null)
            : !importesIguen(d.sql as number | null, d.firebird as number | null)
      );

      const requiereMovimiento = !importesIguen(nuevoSueldo, orgPersonal.sueldo);

      // Regla de negocio: si el sueldo de la categoria no coincide con Delphi no
      // se permite asignar la relacion (no se genera CS desde esta pantalla).
      if (requiereMovimiento) {
        throw new AsignacionSueldoNoConcuerdaError(nuevoSueldo, orgPersonal.sueldo, {
          categoriaPuestoOrgId: categoriaNueva.categoriaPuestoOrgId,
        });
      }

      // Un sueldo nuevo menor al vigente queda bloqueado salvo un alta por
      // cambio de entidad explícita.
      if (
        input.esAltaCambioEntidad !== true &&
        orgPersonal.sueldo !== null &&
        centavos(nuevoSueldo) < centavos(orgPersonal.sueldo)
      ) {
        throw new AsignacionSueldoMenorBloqueadoError(
          'El sueldo bruto propuesto es menor que el sueldo vigente en Firebird. El cambio requiere alta por cambio de entidad.',
          orgPersonal.sueldo,
          nuevoSueldo,
        );
      }

      if (requiereMovimiento) {
        const bcNormalizado = String(nuevoBc ?? '').trim().toUpperCase();
        if (bcNormalizado !== 'B' && bcNormalizado !== 'C') {
          throw new AsignacionConflictError(
            'La base/confianza resultante debe ser B o C para generar un movimiento CS válido.',
            { bc: nuevoBc },
          );
        }
        nuevoBc = bcNormalizado;
      }

      const categoriaCambio = categoriaAnterior === null
        || categoriaAnterior.categoriaPuestoOrgId !== categoriaNueva.categoriaPuestoOrgId;
      const sueldoCambio = !importesIguen(relacion.sueldo, nuevoSueldo);
      const porcentajeCambio = !porcentajesIguen(relacion.porcentaje, nuevoPorcentaje);
      const bcCambio = !textosIguen(relacion.bc, nuevoBc);
      const subtipo: 'CATEGORIA' | 'SUELDO' | 'CATEGORIA_SUELDO' =
        categoriaCambio && sueldoCambio ? 'CATEGORIA_SUELDO' : categoriaCambio ? 'CATEGORIA' : 'SUELDO';

      const sinCambios = !categoriaCambio && !sueldoCambio && !porcentajeCambio && !bcCambio;

      // I3: Firebird difiere pero no hay ningún valor que registrar. Insertar
      // el detalle violaría los checks de "cambio real"; se pide regularizar.
      if (requiereMovimiento && sinCambios) {
        throw new AsignacionDriftFirebirdError(
          'El sueldo de Firebird difiere pero no hay cambios que registrar; requiere regularización o alta por cambio de entidad.',
          { categoriaPuestoOrgId: categoriaNueva.categoriaPuestoOrgId, sueldoPropuesto: nuevoSueldo, sueldoFirebird: orgPersonal.sueldo },
        );
      }

      // Solo es "sin cambios" cuando tampoco se requiere movimiento: si SQL ya
      // está igual pero Firebird difiere, sí debe crearse el CS.
      if (!requiereMovimiento && sinCambios) {
        throw new AsignacionConflictError(
          'La asignación no genera ningún cambio respecto a los datos actuales.',
          { categoriaPuestoOrgId: categoriaNueva.categoriaPuestoOrgId },
        );
      }

      const propuesta: PropuestaSueldo = {
        sueldoActualFirebird: orgPersonal.sueldo,
        sueldoPropuesto: nuevoSueldo,
        porcentajePropuesto: nuevoPorcentaje,
        bcPropuesto: nuevoBc,
      };

      const actor = input.userUid
        ?? (input.userId != null ? String(input.userId) : null)
        ?? 'ASIGNACION_ADMIN';
      const motivoTrigger = `ASIGNACION_PUESTO: ${input.motivo}`.slice(0, 500);

      // 6. Periodo, fecha y ventana: solo se exigen cuando se captura un movimiento CS.
      let quincena = 0;
      let anio = 0;
      if (requiereMovimiento) {
        try {
          ({ quincena, anio } = parsePeriodoMovimiento(input.periodo));
          validarFechaMovimientoPeriodo(MOVIMIENTO_TIPO.CAMBIO_SUELDO, input.fechaMovimiento, anio, quincena);
        } catch (error: unknown) {
          throw new AsignacionValidationError(
            'periodo',
            error instanceof Error ? error.message : 'Periodo o fecha de movimiento inválidos',
          );
        }

        const pool = await getPool();
        const ventana = await pool.request().query(`
          SELECT TOP 1 id
          FROM dbo.EventoCalendario
          WHERE fecha = CONVERT(date, (SYSUTCDATETIME() AT TIME ZONE 'UTC') AT TIME ZONE 'Central Standard Time (Mexico)')
            AND tipo IN ('ALTA_BAJA_CAMBIO', 'BA_MOVIMIENTO')
        `);
        if (ventana.recordset.length === 0) {
          throw new AsignacionConflictError(
            'No existe una ventana ALTA_BAJA_CAMBIO o BA_MOVIMIENTO activa para la fecha actual; ' +
            'el cambio de sueldo no puede capturarse en este momento.',
          );
        }

        // Confirmación exigida por el servidor: evita que un cliente cree un CS
        // sin la doble aprobación de la UI.
        if (input.confirmarMovimiento !== true) {
          throw new AsignacionConfirmacionRequeridaError(
            'El cambio requiere confirmación explícita: la base de cotización propuesta difiere de Firebird. ' +
            'Envíe confirmarMovimiento=true para registrar el movimiento CS pendiente.',
            {
              propuesta,
              diferencias,
              requiereMovimiento: true,
            },
          );
        }
      }

      const pool = await getPool();
      const transaction = pool.transaction();
      await transaction.begin();
      try {
        if (requiereMovimiento) {
          // Rama con diferencia de sueldo: Movimiento + Detalle + histórico
          // PENDIENTE. La fila vigente no cambia (estatus A).
          if (relacion.afiliadoOrgId === null) {
            throw new AsignacionConflictError(
              'La relación vigente no tiene una fila de afi.AfiliadoOrg de origen; no se puede registrar el movimiento CS. ' +
              'Regularice la relación o use el alta por cambio de entidad.',
              { afiliadoOrgVigenteId: relacion.afiliadoOrgVigenteId },
            );
          }
          if (relacion.afiliadoId === null) {
            throw new AsignacionConflictError(
              'No se pudo resolver un afiliado inequívoco por interno; no se puede registrar el movimiento CS.',
              { interno: input.interno },
            );
          }

          await validarMovimientoAntesDeTxt({
            executor: transaction,
            anio,
            quincena,
            organica0: relacion.claveOrganica0,
            organica1: relacion.claveOrganica1,
            organica2: relacion.claveOrganica2,
            organica3: relacion.claveOrganica3,
          });

          await validarMovimientoUnicoEnPeriodo({
            executor: transaction,
            interno: input.interno,
            quincena,
            anio,
          });

          const quincenaId = `${anio}-${String(quincena).padStart(2, '0')}`;
          const movResult = await transaction.request()
            .input('quincenaId', sql.VarChar(30), quincenaId)
            .input('tipoMovimientoId', sql.Int, MOVIMIENTO_TIPO.CAMBIO_SUELDO)
            .input('afiliadoId', sql.Int, relacion.afiliadoId)
            .input('fechaMovimiento', sql.Date, fechaEfectiva)
            .input('observaciones', sql.NVarChar(1024), input.motivo)
            .input('folio', sql.VarChar(100), relacion.folio != null ? String(relacion.folio) : '')
            .input('estatus', sql.VarChar(30), 'A')
            .input('creadoPor', sql.Int, input.userId)
            .input('creadoPorUid', sql.UniqueIdentifier, input.userUid)
            .query(`
              DECLARE @movimiento TABLE (id INT);
              INSERT INTO afi.Movimiento (
                quincenaId, tipoMovimientoId, afiliadoId, fecha, fechaMovimiento,
                observaciones, folio, estatus, creadoPor, creadoPorUid
              )
              OUTPUT INSERTED.id INTO @movimiento (id)
              VALUES (
                @quincenaId, @tipoMovimientoId, @afiliadoId, NULL, @fechaMovimiento,
                @observaciones, @folio, @estatus, @creadoPor, @creadoPorUid
              );
              SELECT m.* FROM afi.Movimiento m INNER JOIN @movimiento x ON x.id = m.id;
            `);

          const mov = movResult.recordset[0];
          // m9: validar la fila del OUTPUT antes de usarla; sin fila no hay id
          // de movimiento y el detalle quedaría huérfano.
          if (!mov || mov.id === null || mov.id === undefined) {
            throw new AsignacionCommandError(
              'No se pudo recuperar el movimiento CS insertado (OUTPUT vacío); se cancela la asignación.',
              { quincenaId },
            );
          }

          const detalleResult = await transaction.request()
            .input('movimientoId', sql.Int, mov.id)
            .input('afiliadoId', sql.Int, relacion.afiliadoId)
            .input('afiliadoOrgId', sql.BigInt, relacion.afiliadoOrgId)
            .input('tipoMovimientoId', sql.Int, MOVIMIENTO_TIPO.CAMBIO_SUELDO)
            .input('subtipoCambio', sql.VarChar(20), subtipo)
            .input('org0', sql.VarChar(30), relacion.claveOrganica0)
            .input('org1', sql.VarChar(30), relacion.claveOrganica1)
            .input('org2', sql.VarChar(30), relacion.claveOrganica2)
            .input('org3', sql.VarChar(30), relacion.claveOrganica3)
            .input('interno', sql.Int, input.interno)
            .input('catAnterior', sql.BigInt, categoriaAnterior?.categoriaPuestoOrgId ?? null)
            .input('catNueva', sql.BigInt, categoriaNueva.categoriaPuestoOrgId)
            .input('sueldoAnterior', sql.Decimal(18, 2), relacion.sueldo)
            .input('sueldoNuevo', sql.Decimal(18, 2), nuevoSueldo)
            .input('otrasPrestaciones', sql.Decimal(18, 2), relacion.otrasPrestaciones)
            .input('quinquenios', sql.Decimal(18, 2), relacion.quinquenios)
            .input('porcentajeAnterior', sql.Decimal(9, 4), relacion.porcentaje)
            .input('porcentajeNuevo', sql.Decimal(9, 4), nuevoPorcentaje)
            .input('bcAnterior', sql.VarChar(30), relacion.bc)
            .input('bcNuevo', sql.VarChar(30), nuevoBc)
            .input('fechaEfectiva', sql.Date, fechaEfectiva)
            .query(`
              DECLARE @detalle TABLE (id BIGINT);
              INSERT INTO afi.MovimientoLaboralDetalle (
                MovimientoId, AfiliadoId, AfiliadoOrgId, TipoMovimientoId, SubtipoCambio,
                ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3,
                InternoSnapshot, CategoriaPuestoOrgIdAnterior, CategoriaPuestoOrgIdNuevo,
                SueldoAnterior, SueldoNuevo, OtrasPrestaciones, Quinquenios,
                PorcentajeAnterior, PorcentajeNuevo, BcAnterior, BcNuevo, FechaEfectiva
              )
              OUTPUT INSERTED.MovimientoLaboralDetalleId INTO @detalle (id)
              VALUES (
                @movimientoId, @afiliadoId, @afiliadoOrgId, @tipoMovimientoId, @subtipoCambio,
                @org0, @org1, @org2, @org3,
                @interno, @catAnterior, @catNueva,
                @sueldoAnterior, @sueldoNuevo, @otrasPrestaciones, @quinquenios,
                @porcentajeAnterior, @porcentajeNuevo, @bcAnterior, @bcNuevo, @fechaEfectiva
              );
              SELECT id FROM @detalle;
            `);
          const detalleId = Number(detalleResult.recordset[0]?.id ?? 0) || null;

          const historicoPendienteId = await this.asignacionesRepo.insertHistoricoPendiente(
            transaction,
            {
              operacionUuid: randomUUID(),
              afiliadoOrgVigenteId: relacion.afiliadoOrgVigenteId,
              categoriaPuestoOrgIdAnterior: categoriaAnterior?.categoriaPuestoOrgId ?? null,
              categoriaPuestoOrgIdNuevo: categoriaNueva.categoriaPuestoOrgId,
              categoriaPuestoCatalogoIdAnterior: categoriaAnterior?.categoriaPuestoCatalogoId ?? null,
              categoriaPuestoCatalogoIdNuevo: categoriaNueva.categoriaPuestoCatalogoId,
              sueldoBrutoMensualAnterior: relacion.sueldo,
              sueldoBrutoMensualNuevo: nuevoSueldo,
              porcentajeAnterior: relacion.porcentaje,
              porcentajeNuevo: nuevoPorcentaje,
              bcAnterior: relacion.bc,
              bcNuevo: nuevoBc,
              fechaEfectiva,
              movimientoId: Number(mov.id),
              motivo: motivoTrigger,
              actor,
            },
          );
          if (!historicoPendienteId) {
            throw new AsignacionCommandError(
              'No se pudo registrar el histórico PENDIENTE del movimiento CS.',
              { movimientoId: mov.id },
            );
          }

          const movimiento = {
            id: Number(mov.id),
            quincenaId: mov.quincenaId ?? null,
            tipoMovimientoId: Number(mov.tipoMovimientoId),
            fechaMovimiento: mov.fechaMovimiento ? mov.fechaMovimiento.toISOString().split('T')[0] : input.fechaMovimiento,
            estatus: mov.estatus ?? null,
          };

          await transaction.commit();

          logger.info({
            ...logContext,
            requiereMovimiento,
            movimientoId: movimiento.id,
            detalleId,
            subtipo,
          }, 'Categoría asignada: movimiento CS pendiente de aprobación');

          return {
            afiliadoOrg: relacion,
            categoriaAnterior,
            categoriaNueva,
            historicoGenerado: null,
            movimiento,
            requiereMovimiento: true,
            pendienteAprobacion: true,
            propuesta,
            diferencias,
            detalle: detalleId,
            historicoPendienteId,
          };
        }

        // Rama sin diferencia de base: UPSERT de la fila vigente; el trigger
        // escribe el histórico EFECTIVA. No se escribe categoría en AfiliadoOrg.
        await this.asignacionesRepo.setCategoriaPuestoContext(transaction, {
          fechaEfectiva,
          motivo: motivoTrigger,
          actor,
          operacionUuid: randomUUID(),
        });
        // M1: el contexto de sesión viaja en la conexión del pool; se limpian
        // las banderas también al inicio, no solo en el finally.
        await this.asignacionesRepo.setVigenteSkipHistorico(transaction, false);
        await this.asignacionesRepo.setHistoricoAllowApply(transaction, false);
        let afiliadoOrgVigenteId = relacion.afiliadoOrgVigenteId;
        try {
          const upsert = await this.asignacionesRepo.upsertVigenteDesdeAsignacion(transaction, {
            afiliadoId: relacion.afiliadoId,
            interno: input.interno,
            claveOrganica0: relacion.claveOrganica0 ?? org0,
            claveOrganica1: relacion.claveOrganica1 ?? org1,
            claveOrganica2: relacion.claveOrganica2,
            claveOrganica3: relacion.claveOrganica3,
            categoriaPuestoOrgId: categoriaNueva.categoriaPuestoOrgId,
            sueldoBrutoMensual: nuevoSueldo,
            porcentaje: nuevoPorcentaje,
            bc: nuevoBc,
            afiliadoOrgIdOrigen: relacion.afiliadoOrgId,
            fechaInicio: fechaEfectiva,
            actor,
          });
          afiliadoOrgVigenteId = upsert.afiliadoOrgVigenteId;
          relacion.afiliadoOrgVigenteId = afiliadoOrgVigenteId;
          if (!afiliadoOrgVigenteId) {
            throw new AsignacionConflictError(
              'No se pudo actualizar ni crear la relación vigente del afiliado.',
              { afiliadoOrgVigenteId: relacion.afiliadoOrgVigenteId },
            );
          }
        } catch (error: unknown) {
          if (error instanceof AsignacionConflictError) throw error;
          if (esErrorTriggerCategoria(error)) {
            throw new AsignacionConflictError(
              'El trigger de categoría rechazó la actualización: la categoría no está activa, no está vigente o no coincide con la orgánica exacta.',
              { originalError: error instanceof Error ? error.message : String(error) },
            );
          }
          throw error;
        } finally {
          await this.clearCategoriaPuestoContextSeguro(transaction);
        }

        let historicoGenerado: EntradaHistorico | null = null;
        const hist = await transaction.request()
          .input('afiliadoOrgVigenteId', sql.BigInt, afiliadoOrgVigenteId)
          .query(`
            SELECT TOP 1
              h.AfiliadoOrgVigenteCategoriaHistoricoId AS AfiliadoOrgCategoriaHistoricoId,
              h.FechaEfectiva, h.Motivo, h.CreatedBy, h.CreatedAt,
              ca.Categoria AS CategoriaAnterior, cn.Categoria AS CategoriaNueva
            FROM afi.AfiliadoOrgVigenteCategoriaHistorico h
            LEFT JOIN afi.CategoriaPuestoOrg ca ON ca.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdAnterior
            LEFT JOIN afi.CategoriaPuestoOrg cn ON cn.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdNuevo
            WHERE h.AfiliadoOrgVigenteId = @afiliadoOrgVigenteId
              AND h.Estado = 'EFECTIVA'
            ORDER BY h.AfiliadoOrgVigenteCategoriaHistoricoId DESC
          `);
        const h = hist.recordset[0];
        if (h) {
          historicoGenerado = {
            afiliadoOrgCategoriaHistoricoId: Number(h.AfiliadoOrgCategoriaHistoricoId),
            fechaEfectiva: h.FechaEfectiva ? h.FechaEfectiva.toISOString().split('T')[0] : '',
            categoriaAnterior: h.CategoriaAnterior ?? null,
            categoriaNueva: h.CategoriaNueva ?? null,
            motivo: h.Motivo,
            createdBy: h.CreatedBy,
            createdAt: h.CreatedAt ? h.CreatedAt.toISOString() : '',
          };
        }

        await transaction.commit();

        logger.info({
          ...logContext,
          requiereMovimiento: false,
          historicoGenerado: historicoGenerado?.afiliadoOrgCategoriaHistoricoId ?? null,
          subtipo,
        }, 'Categoría asignada: solo actualización en SQL Server');

        return {
          afiliadoOrg: {
            ...relacion,
            interno: input.interno,
            sueldo: nuevoSueldo,
            porcentaje: nuevoPorcentaje,
            bc: nuevoBc,
          },
          categoriaAnterior,
          categoriaNueva,
          historicoGenerado,
          movimiento: null,
          requiereMovimiento: false,
          pendienteAprobacion: false,
          propuesta,
          diferencias,
          detalle: null,
          historicoPendienteId: null,
        };
      } catch (error: unknown) {
        try {
          await transaction.rollback();
        } catch {
          // Se conserva y relanza el error original; el rollback fallido se registra.
          logger.warn({ ...logContext }, 'Falló el rollback de la transacción de asignación');
        }
        throw error;
      }
    } catch (error: any) {
      if (error instanceof AsignacionNotFoundError ||
          error instanceof AsignacionValidationError ||
          error instanceof AsignacionConflictError || error instanceof AsignacionCredencialOrganicaError) {
        throw error;
      }
      if (error instanceof Error && error.message.startsWith('MOVIMIENTO_')) {
        throw new AsignacionValidationError('movimiento', error.message);
      }
      logger.error({ ...logContext, error: error.message, stack: error.stack }, 'Error al asignar categoría');
      throw new AsignacionCommandError('Error al asignar categoría de puesto', {
        originalError: error.message,
      });
    }
  }

  private async clearCategoriaPuestoContextSeguro(transaction: any): Promise<void> {
    try {
      await this.asignacionesRepo.clearCategoriaPuestoContext(transaction);
    } catch (error: unknown) {
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        'No se pudo limpiar el contexto de categoría de puesto',
      );
    }
  }

  private validateInput(input: AsignarCategoriaInput): void {
    if (!Number.isInteger(input.interno) || input.interno <= 0) {
      throw new AsignacionValidationError('interno', 'Debe ser un entero positivo');
    }
    if (!input.org0 || !input.org1) {
      throw new AsignacionValidationError('organica', 'org0 y org1 son requeridos');
    }
    if (!Number.isInteger(input.categoriaPuestoOrgId) || input.categoriaPuestoOrgId <= 0) {
      throw new AsignacionValidationError('categoriaPuestoOrgId', 'Debe ser un entero positivo');
    }
    if (typeof input.aplicarSueldoCategoria !== 'boolean') {
      throw new AsignacionValidationError('aplicarSueldoCategoria', 'Debe ser booleano');
    }
    if (!input.aplicarSueldoCategoria && (input.sueldoManual === undefined || input.sueldoManual === null || input.sueldoManual <= 0)) {
      throw new AsignacionValidationError('sueldoManual', 'Debe indicar el sueldo cuando no se aplica el de la categoría');
    }
    if (!input.motivo || input.motivo.trim().length < 5) {
      throw new AsignacionValidationError('motivo', 'Debe describir el motivo (mínimo 5 caracteres)');
    }
    if (!fechaIsoValida(input.fechaMovimiento)) {
      throw new AsignacionValidationError(
        'fechaMovimiento',
        'Debe ser una fecha real con formato YYYY-MM-DD',
      );
    }
  }
}
