import { FastifyInstance } from 'fastify';
import { requireAuth, requireRole } from '../../auth/auth.middleware.js';
import { resolveOrganicaScope, OrganicaScopePolicyError } from '../../auth/domain/policies/OrganicaScopePolicy.js';
import { executeTechnicalQuery, runWithTechnicalFirebird } from '../../../db/firebird.js';
import { normalizeClaveOrganica } from '../../../utils/organica.js';
import { getPool, sql } from '../../../db/mssql.js';
import { AplicacionQuincenalRepository } from '../../aplicacionQuincenal/infrastructure/persistence/AplicacionQuincenalRepository.js';
import { GetAportacionesIndividualesQuery } from '../../aportacionesFondos/application/queries/GetAportacionesIndividualesQuery.js';
import { GetAguinaldoQuery } from '../../aportacionesFondos/application/queries/GetAguinaldoQuery.js';
import { GetPensionNominaTransitorioQuery } from '../../aportacionesFondos/application/queries/GetPensionNominaTransitorioQuery.js';
import { GetAportacionGuarderiasQuery } from '../../aportacionesFondos/application/queries/GetAportacionGuarderiasQuery.js';
import { GetPrestamosQuery } from '../../aportacionesFondos/application/queries/GetPrestamosQuery.js';
import { GetPrestamosMedianoPlazoQuery } from '../../aportacionesFondos/application/queries/GetPrestamosMedianoPlazoQuery.js';
import { GetPrestamosHipotecariosQuery } from '../../aportacionesFondos/application/queries/GetPrestamosHipotecariosQuery.js';
import { GetHistorialMovimientosQuincenaFirebirdQuery } from '../../afiliado/application/queries/GetHistorialMovimientosQuincenaFirebirdQuery.js';
import { GetOrganica1ChildrenQuery } from '../../organicaCascade/application/queries/GetOrganica1ChildrenQuery.js';

/**
 * Reportes administrativos de afiliacion.
 * Solo lectura: usan la conexion tecnica (DES) y NUNCA ejecutan sincronizacion,
 * aplicacion de QNA, orquestacion de liquidacion ni generacion de linea de captura.
 */
const ORG2_DEFAULT = '01';
const ORG3_DEFAULT = '01';
const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];

interface AlcanceReporte { org0: string; org1: string }
type PeriodoBitacora = { periodo: string; anio: number; quincena: number; accion: string | null };

function normalizarOrg(value: unknown): string | null {
  const normalized = normalizeClaveOrganica(value as any);
  return normalized && /^[A-Z0-9]{2}$/.test(normalized) ? normalized : null;
}

function alcance(req: any, org0Raw: unknown, org1Raw: unknown): AlcanceReporte {
  const org0 = normalizarOrg(org0Raw);
  const org1 = normalizarOrg(org1Raw);
  if (!org0 || !org1) throw new OrganicaScopePolicyError('ORGANICA_SCOPE_REQUIRED', 'Seleccione tipo de entidad y entidad.');
  const scope = resolveOrganicaScope(req.user, { organica0: org0, organica1: org1 }, 2);
  return { org0: scope.organica0, org1: scope.organica1 };
}

function validarPeriodo(periodoRaw: unknown): string {
  const periodo = String(periodoRaw ?? '').trim();
  if (!/^\d{4}$/.test(periodo)) throw new Error('PERIODO_INVALIDO');
  const quincena = Number(periodo.slice(0, 2));
  if (!Number.isInteger(quincena) || quincena < 1 || quincena > 24) throw new Error('PERIODO_INVALIDO');
  return periodo;
}

function etiquetaPeriodo(anio: number, quincena: number): string {
  const mes = MESES[Math.ceil(quincena / 2) - 1] ?? '';
  return `${String(quincena).padStart(2, '0')}${String(anio).slice(-2)} · ${quincena % 2 === 1 ? '1a.' : '2a.'} quincena de ${mes} ${anio}`;
}

function opcionesDesdeBitacora(periodos: PeriodoBitacora[]) {
  return periodos.slice(0, 25).map((item) => ({
    periodo: item.periodo,
    anio: item.anio,
    quincena: item.quincena,
    etiqueta: etiquetaPeriodo(item.anio, item.quincena),
    estado: item.accion === 'TERMINADO' ? 'APLICADA' : 'EN_PROCESO'
  }));
}

async function periodosDeBitacora(org0: string, org1: string): Promise<PeriodoBitacora[]> {
  const pool = await getPool();
  const result = await pool.request()
    .input('org0', sql.Char(2), org0)
    .input('org1', sql.Char(2), org1)
    .query(`
      SELECT Quincena, Anio, Accion
      FROM (
        SELECT Quincena, Anio, Accion,
               ROW_NUMBER() OVER (PARTITION BY Anio, Quincena ORDER BY CreatedAt DESC) AS rn
        FROM afec.BitacoraAfectacionOrg
        WHERE Entidad = 'AFILIADOS' AND Org0 = @org0 AND Org1 = @org1
      ) AS t
      WHERE rn = 1
      ORDER BY Anio DESC, Quincena DESC;`);
  return (result.recordset ?? []).map((row: any) => {
    const anio = Number(row.Anio);
    const quincena = Number(row.Quincena);
    return {
      periodo: `${String(quincena).padStart(2, '0')}${String(anio).slice(-2)}`,
      anio,
      quincena,
      accion: row.Accion == null ? null : String(row.Accion).trim().toUpperCase()
    };
  });
}

function errorReply(reply: any, error: any) {
  if (error instanceof OrganicaScopePolicyError) {
    return reply.code(403).send({ ok: false, error: { code: error.code, message: error.message } });
  }
  if (error?.message === 'PERIODO_INVALIDO') {
    return reply.code(400).send({ ok: false, error: { code: 'PERIODO_INVALIDO', message: 'El periodo debe tener formato QQAA con quincena 01-24.' } });
  }
  if (error?.message === 'PERIODO_NO_DISPONIBLE') {
    return reply.code(400).send({ ok: false, error: { code: 'PERIODO_NO_DISPONIBLE', message: 'La quincena seleccionada no tiene registro de trabajo para esta entidad.' } });
  }
  return reply.code(500).send({ ok: false, error: { code: 'REPORTE_ADMIN_ERROR', message: error?.message ? String(error.message) : 'Error al consultar el reporte.' } });
}

export default async function afiliacionReportesRoutes(app: FastifyInstance) {
  app.get('/reportes/afiliacion/contexto', { preHandler: [requireAuth, requireRole('admin')] }, async (req: any, reply) => {
    try {
      const query = req.query ?? {};
      const scope = alcance(req, query.org0, query.org1);
      const periodos = await periodosDeBitacora(scope.org0, scope.org1);
      const resultado = await runWithTechnicalFirebird(async () => {
        const qnaRows = await executeTechnicalQuery(
          'SELECT QUINCENA, FECHA FROM AP_G_APLICADO_TIPO(?,?,?,?)',
          [scope.org0, scope.org1, ORG2_DEFAULT, ORG3_DEFAULT],
          30000
        );
        const quincenaRaw = qnaRows[0]?.QUINCENA == null ? null : String(qnaRows[0].QUINCENA).trim().padStart(4, '0');
        const entidadQuery = req.diScope.resolve('getOrganica1ChildrenQuery') as GetOrganica1ChildrenQuery;
        const entidades = await entidadQuery.execute(scope.org0, { org0: scope.org0, org1: scope.org1 });
        const entidad = entidades.find((item: any) => String(item.claveOrganica1).trim() === scope.org1);
        return {
          org0: scope.org0,
          org1: scope.org1,
          org2: ORG2_DEFAULT,
          org3: ORG3_DEFAULT,
          entidad: entidad?.descripcion ?? scope.org1,
          qnaVigente: quincenaRaw,
          periodoDisponible: periodos[0]?.periodo ?? null,
          opciones: opcionesDesdeBitacora(periodos)
        };
      });
      return reply.send({ ok: true, data: resultado });
    } catch (error) { return errorReply(reply, error); }
  });

  app.get('/reportes/afiliacion/aportaciones-proceso', { preHandler: [requireAuth, requireRole('admin')] }, async (req: any, reply) => {
    try {
      const query = req.query ?? {};
      const scope = alcance(req, query.org0, query.org1);
      const periodo = validarPeriodo(query.periodo);
      const usarDias = String(query.usarDiasLaboramosNomina ?? query.usarDiasLaboradosNomina ?? '') === '1';
      const userId = req.user?.sub;
      const quincena = Number(periodo.slice(0, 2));
      const anio = 2000 + Number(periodo.slice(2, 4));

      const periodos = await periodosDeBitacora(scope.org0, scope.org1);
      const registro = periodos.find((item) => item.periodo === periodo);
      if (!registro) throw new Error('PERIODO_NO_DISPONIBLE');

      const accion = registro.accion;
      const resultado = null;
      const usarHistorico = accion === 'TERMINADO';
      const conceptos: Record<string, unknown> = {};
      const errores: { tipo: string; message: string }[] = [];
      const redondear = (valor: number) => Math.round((valor + Number.EPSILON) * 100) / 100;
      const mapFondos = (rows: any[]) => ({
        datos: rows.map((row: any) => ({
          interno: row.interno ?? row.Interno ?? null,
          nombre: row.nombre ?? row.Nombre ?? null,
          sueldo_base: row.sueldo_base ?? null,
          afae: row.afae ?? null,
          afaa: row.afaa ?? null,
          afe: row.afe ?? null,
          afpe: row.afpe ?? null,
          afpa: row.afpa ?? null,
          total: Number(row.total ?? 0)
        })),
        resumen: {
          total_empleados: rows.length,
          total_contribucion_a2: redondear(rows.reduce((suma: number, row: any) => suma + Number(row.total ?? 0), 0))
        },
        fuente_datos: 'HISTORICO_SQL'
      });
      const mapPrestamos = (rows: any[]) => ({
        prestamos: rows,
        total_a2: redondear(rows.reduce((suma: number, row: any) => suma + Number(row.cantidad ?? row.total ?? 0), 0)),
        fuente_datos: 'HISTORICO_SQL'
      });
      let fuente: 'HISTORICO_SQL' | 'CALCULO_VIVO' = usarHistorico ? 'HISTORICO_SQL' : 'CALCULO_VIVO';
      let nota: string | null = null;

      const cargarVivo = async () => {
        fuente = 'CALCULO_VIVO';
        const ejecutar = async (tipo: string, fn: () => Promise<unknown>, tolerante = false) => {
          try { conceptos[tipo] = await fn(); } catch (error: any) {
            errores.push({ tipo, message: error?.message ? String(error.message) : String(error) });
            if (!tolerante) conceptos[tipo] = null;
          }
        };
        const individual = req.diScope.resolve('getAportacionesIndividualesQuery') as GetAportacionesIndividualesQuery;
        const aguinaldo = req.diScope.resolve('getAguinaldoQuery') as GetAguinaldoQuery;
        const transitorio = req.diScope.resolve('getPensionNominaTransitorioQuery') as GetPensionNominaTransitorioQuery;
        const guarderias = req.diScope.resolve('getAportacionGuarderiasQuery') as GetAportacionGuarderiasQuery;
        const corto = req.diScope.resolve('getPrestamosQuery') as GetPrestamosQuery;
        const mediano = req.diScope.resolve('getPrestamosMedianoPlazoQuery') as GetPrestamosMedianoPlazoQuery;
        const hipotecarios = req.diScope.resolve('getPrestamosHipotecariosQuery') as GetPrestamosHipotecariosQuery;

        for (const tipo of ['ahorro', 'vivienda', 'prestaciones', 'cair'] as const) {
          await ejecutar(tipo, () => individual.execute(tipo, scope.org0, scope.org1, false, scope.org0, scope.org1, userId, usarDias, periodo));
        }
        await ejecutar('transitorio', () => transitorio.execute(scope.org0, scope.org1, false, scope.org0, scope.org1, userId, usarDias, periodo), true);
        await ejecutar('guarderias', () => guarderias.execute(scope.org0, scope.org1, false, scope.org0, scope.org1, userId, usarDias, periodo));
        await ejecutar('aguinaldo', () => aguinaldo.execute(scope.org0, scope.org1, false, scope.org0, scope.org1, userId, usarDias, periodo));
        await ejecutar('pcp', () => corto.execute(scope.org0, scope.org1, false, scope.org0, scope.org1, userId, periodo));
        await ejecutar('pmp', () => mediano.execute(scope.org0, scope.org1, false, scope.org0, scope.org1, userId, periodo));
        await ejecutar('hipotecarios', () => hipotecarios.execute(scope.org0, scope.org1, false, false, scope.org0, scope.org1, userId, periodo));
      };

      await runWithTechnicalFirebird(async () => {
        if (usarHistorico) {
          const repo = req.diScope.resolve('aplicacionQuincenalRepo') as AplicacionQuincenalRepository;
          let historicosVacios = true;
          try {
            const historico = await repo.obtenerHistoricoAportaciones(scope.org0, scope.org1, quincena, anio);
            const grupos: [string, any[]][] = [
              ['ahorro', historico.ahorro ?? []],
              ['vivienda', historico.vivienda ?? []],
              ['prestaciones', historico.prestaciones ?? []],
              ['cair', historico.cair ?? []],
              ['transitorio', historico.transitorio ?? []],
              ['guarderias', historico.guarderias ?? []],
              ['aguinaldo', historico.aguinaldo ?? []]
            ];
            for (const [tipo, filas] of grupos) {
              conceptos[tipo] = mapFondos(filas);
              if (filas.length > 0) historicosVacios = false;
            }
          } catch (error: any) {
            errores.push({ tipo: 'historico-aportaciones', message: error?.message ? String(error.message) : String(error) });
          }
          try {
            const historicoRetenciones = await repo.obtenerHistoricoRetenciones(scope.org0, scope.org1, quincena, anio);
            const grupos: [string, any[]][] = [
              ['pcp', historicoRetenciones.prestamosCortoPlazo ?? []],
              ['pmp', historicoRetenciones.prestamosMedianoPlazo ?? []],
              ['hipotecarios', historicoRetenciones.prestamosHipotecarios ?? []]
            ];
            for (const [tipo, filas] of grupos) {
              conceptos[tipo] = mapPrestamos(filas);
              if (filas.length > 0) historicosVacios = false;
            }
          } catch (error: any) {
            errores.push({ tipo: 'historico-retenciones', message: error?.message ? String(error.message) : String(error) });
          }
          if (historicosVacios) {
            nota = 'HISTORICO_NO_GENERADO';
            await cargarVivo();
          }
        } else {
          await cargarVivo();
        }
      });

      const aplicado = usarHistorico && fuente === 'HISTORICO_SQL';
      return reply.send({ ok: true, data: { org0: scope.org0, org1: scope.org1, org2: ORG2_DEFAULT, org3: ORG3_DEFAULT, periodo, usarDiasLaboradosNomina: usarDias, aplicado, accion, resultado, fuente, nota, conceptos, errores } });
    } catch (error) { return errorReply(reply, error); }
  });

  app.get('/reportes/afiliacion/organica-personal', { preHandler: [requireAuth, requireRole('admin')] }, async (req: any, reply) => {
    try {
      const query = req.query ?? {};
      const nombre = String(query.nombre ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
      if (nombre.length < 3) {
        return reply.code(400).send({ ok: false, error: { code: 'NOMBRE_REQUERIDO', message: 'Escriba el nombre completo (mínimo 3 caracteres) para buscar en ORG_PERSONAL.' } });
      }
      const items = await runWithTechnicalFirebird(() => executeTechnicalQuery(
        "SELECT FIRST 100 P.INTERNO, TRIM(P.CURP) AS CURP, TRIM(P.RFC) AS RFC, TRIM(P.NOEMPLEADO) AS NOEMPLEADO, P.FULLNAME, TRIM(O.CLAVE_ORGANICA_0) AS ORG0, TRIM(O.CLAVE_ORGANICA_1) AS ORG1, TRIM(O.CLAVE_ORGANICA_2) AS ORG2, TRIM(O.CLAVE_ORGANICA_3) AS ORG3, TRIM(O.ACTIVO) AS ACTIVO, O.SUELDO FROM PERSONAL P JOIN ORG_PERSONAL O ON O.INTERNO = P.INTERNO WHERE UPPER(TRIM(P.FULLNAME)) = ? AND TRIM(O.ACTIVO) = 'A' ORDER BY P.INTERNO",
        [nombre],
        30000
      ));
      return reply.send({ ok: true, data: { nombre, items } });
    } catch (error) { return errorReply(reply, error); }
  });
  app.get('/reportes/afiliacion/historial-movimientos', { preHandler: [requireAuth, requireRole('admin')] }, async (req: any, reply) => {
    try {
      const query = req.query ?? {};
      const scope = alcance(req, query.org0, query.org1);
      const page = Math.max(1, Number(query.page ?? 1));
      const pageSize = Math.min(500, Math.max(1, Number(query.pageSize ?? 100)));
      const buscar = typeof query.buscar === 'string' ? query.buscar.trim() : undefined;
      const todasQna = String(query.todasQna ?? '1') !== '0';
      const getHistorial = req.diScope.resolve('getHistorialMovimientosQuincenaFirebirdQuery') as GetHistorialMovimientosQuincenaFirebirdQuery;

      if (!todasQna) {
        const periodo = validarPeriodo(query.periodo);
        const resultado = await runWithTechnicalFirebird(() => getHistorial.execute({ org0: scope.org0, org1: scope.org1, periodo, buscar, page, pageSize }));
        return reply.send({ ok: true, data: { org0: scope.org0, org1: scope.org1, periodo, todasQna: false, buscar: buscar ?? null, ...resultado } });
      }

      const periodos = await periodosDeBitacora(scope.org0, scope.org1);
      const acumulados: unknown[] = [];
      const periodosConsultados: string[] = [];
      await runWithTechnicalFirebird(async () => {
        for (const item of periodos.slice(0, 24)) {
          try {
            const resultado = await getHistorial.execute({ org0: scope.org0, org1: scope.org1, periodo: item.periodo, buscar, page: 1, pageSize: 500 });
            acumulados.push(...(resultado.items ?? []));
            periodosConsultados.push(item.periodo);
          } catch {
            // Un periodo sin datos no debe romper la busqueda global.
          }
        }
      });
      const total = acumulados.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const inicio = (page - 1) * pageSize;
      const items = acumulados.slice(inicio, inicio + pageSize);
      return reply.send({ ok: true, data: { org0: scope.org0, org1: scope.org1, periodo: null, todasQna: true, periodos: periodosConsultados, buscar: buscar ?? null, items, meta: { page, pageSize, total, totalPages } } });
    } catch (error) { return errorReply(reply, error); }
  });}