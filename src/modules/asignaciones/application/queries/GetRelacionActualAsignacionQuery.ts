import { AsignacionesRepository, RelacionActivaRow } from '../../infrastructure/persistence/AsignacionesRepository.js';
import { AsignacionesFirebirdService } from '../../infrastructure/firebird/AsignacionesFirebirdService.js';
import {
  RelacionActualResultado,
  DiferenciaCampo
} from '../../domain/entities/Asignacion.js';
import {
  AsignacionValidationError,
  AsignacionNotFoundError,
  AsignacionConflictError,
  AsignacionQueryError
} from '../../domain/errors.js';
import { resolverSueldoFirebirdCategoriaPuesto } from '../../../afiliado/domain/services/SueldoCategoriaPuestoPolicy.js';
import { AsignacionCredencialOrganicaError } from '../../domain/errors.js';
import { normalizarOrganica } from '../../domain/organica.js';
import pino from 'pino';

const logger = pino({
  name: 'getRelacionActualAsignacionQuery',
  level: process.env.LOG_LEVEL || 'info'
});

const TOLERANCIA_DECIMAL = 10000;

function comparar(
  campo: DiferenciaCampo['campo'],
  sql: number | string | null,
  firebird: number | string | null
): boolean {
  if (typeof sql === 'number' && typeof firebird === 'number') {
    // M6: importes en centavos (comparación simétrica); porcentajes a la
    // precisión DECIMAL(9,4).
    return campo === 'sueldo'
      ? Math.round((sql + Number.EPSILON) * 100) === Math.round((firebird + Number.EPSILON) * 100)
      : Math.round(sql * TOLERANCIA_DECIMAL) === Math.round(firebird * TOLERANCIA_DECIMAL);
  }
  return String(sql ?? '').trim().toUpperCase() === String(firebird ?? '').trim().toUpperCase();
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

export class GetRelacionActualAsignacionQuery {
  constructor(
    private asignacionesRepo: AsignacionesRepository,
    private asignacionesFirebirdService: AsignacionesFirebirdService
  ) {}

  async execute(
    interno: number,
    org0: string,
    org1: string
  ): Promise<RelacionActualResultado> {
    if (!Number.isInteger(interno) || interno <= 0) {
      throw new AsignacionValidationError('interno', 'Debe ser un entero positivo');
    }
    if (!org0 || !org1) {
      throw new AsignacionValidationError('organica', 'org0 y org1 son requeridos');
    }

    const logContext = { operation: 'getRelacionActualAsignacion', interno, org0, org1 };
    logger.info(logContext, 'Consultando relación actual');

    try {
      const org0Padded = normalizarOrganica(org0);
      const org1Padded = normalizarOrganica(org1);

      const filas = await this.asignacionesRepo.findRelacionActiva(
        interno,
        org0Padded,
        org1Padded
      );
      // Sin relación previa se devuelve una relación vacía para que la pantalla
      // pueda mostrar el formulario y crear únicamente la relación vigente.
      let relacionRow: RelacionActivaRow;
      if (filas.length === 0) {
        const afiliado = await this.asignacionesRepo.findAfiliadoUnicoPorInterno(interno);
        relacionRow = {
          relacion: {
            afiliadoOrgVigenteId: 0,
            afiliadoOrgId: null,
            afiliadoId: afiliado?.afiliadoId ?? null,
            folio: afiliado?.folio ?? null,
            interno,
            curp: afiliado?.curp ?? null,
            rfc: afiliado?.rfc ?? null,
            nombre: afiliado?.nombre ?? null,
            claveOrganica0: org0Padded,
            claveOrganica1: org1Padded,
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
        relacionRow = resolverRelacionUnica(filas, interno, org0Padded, org1Padded);
      }

      const hoy = new Date().toISOString().split('T')[0];
      const categoriasDisponiblesPromise = filas.length === 0
        ? this.asignacionesRepo.findCategoriasDisponiblesParaNuevaRelacion(org0Padded, org1Padded, hoy)
        : this.asignacionesRepo.findCategoriasDisponibles(
            org0Padded,
            org1Padded,
            relacionRow.relacion.claveOrganica2 ?? null,
            relacionRow.relacion.claveOrganica3 ?? null,
            hoy
          );
      const [
        historico,
        firebird,
        categoriasDisponibles,
        movimientoPendiente,
        categoriaPendiente,
      ] = await Promise.all([
        this.asignacionesRepo.findHistorico(relacionRow.relacion.afiliadoOrgVigenteId),
        this.asignacionesFirebirdService.getOrgPersonalActual(interno, org0Padded, org1Padded),
        categoriasDisponiblesPromise,
        this.asignacionesRepo.findMovimientoPendiente(relacionRow.relacion.afiliadoId),
        this.asignacionesRepo.findCategoriaPendiente(relacionRow.relacion.afiliadoOrgVigenteId)
      ]);

      let diferencias: DiferenciaCampo[] = [];
      let estado: RelacionActualResultado['estado'] = 'CONSISTENTE';

      // Regla 17: AfiliadoOrg.sueldo es el bruto mensual; Firebird recibe la
      // base round2(bruto * porcentaje / 100) para AL/CS. El diff es BASE vs BASE.
      const sueldoBrutoSql = relacionRow.relacion.sueldo;
      const porcentajeSql = relacionRow.relacion.porcentaje;
      const baseSql =
        sueldoBrutoSql !== null &&
        porcentajeSql !== null &&
        Number.isFinite(sueldoBrutoSql) &&
        sueldoBrutoSql >= 0 &&
        Number.isFinite(porcentajeSql) &&
        porcentajeSql > 0 &&
        porcentajeSql <= 100
          ? resolverSueldoFirebirdCategoriaPuesto('CS', sueldoBrutoSql, porcentajeSql)
          : null;

      // m5: la base puede no ser calculable (bruto/% ausentes o inválidos). En
      // ese caso no existe comparación base-vs-base posible.
      const baseCalculable = baseSql !== null;

      if (!firebird) {
        estado = 'SIN_FIREBIRD';
      } else if (!baseCalculable) {
        // m5: sin base calculable no se marca requiereMovimiento por una
        // comparación de strings contra null; el estado lo declara explícito.
        estado = 'DETERMINADO_POR_PORCENTAJE';
      } else {
        const candidatos: DiferenciaCampo[] = [
          { campo: 'sueldo', sql: baseSql, firebird: firebird.sueldo },
          { campo: 'porcentaje', sql: relacionRow.relacion.porcentaje, firebird: firebird.porcentaje },
          { campo: 'bc', sql: relacionRow.relacion.bc, firebird: firebird.bc },
        ];
        diferencias = candidatos.filter((d) => !comparar(d.campo, d.sql, d.firebird));

        if (diferencias.length > 0) estado = 'DIFERENTE';
      }

      const requiereMovimiento = firebird !== null
        && baseCalculable
        && !comparar('sueldo', baseSql, firebird.sueldo);

      logger.info({ ...logContext, estado, requiereMovimiento, baseCalculable }, 'Relación actual obtenida');

      return {
        relacion: relacionRow.relacion,
        categoria: relacionRow.categoria,
        historico,
        firebird,
        diferencias,
        estado,
        categoriasDisponibles,
        requiereMovimiento,
        baseCalculable,
        movimientoPendiente,
        categoriaPendiente
      };
    } catch (error: any) {
      if (error instanceof AsignacionNotFoundError ||
          error instanceof AsignacionValidationError ||
          error instanceof AsignacionConflictError || error instanceof AsignacionCredencialOrganicaError) {
        throw error;
      }
      logger.error({ ...logContext, error: error.message }, 'Error al consultar relación actual');
      throw new AsignacionQueryError('Error al consultar relación actual', { originalError: error.message });
    }
  }
}
