import { FastifyInstance } from 'fastify';
import { requireAuth, requireRole } from '../../auth/auth.middleware.js';
import { resolveOrganicaScope, OrganicaScopePolicyError } from '../../auth/domain/policies/OrganicaScopePolicy.js';
import { executeTechnicalQuery, runWithTechnicalFirebird } from '../../../db/firebird.js';
import { normalizeClaveOrganica } from '../../../utils/organica.js';
import { GetAportacionesIndividualesQuery } from '../../aportacionesFondos/application/queries/GetAportacionesIndividualesQuery.js';
import { GetAguinaldoQuery } from '../../aportacionesFondos/application/queries/GetAguinaldoQuery.js';
import { GetPensionNominaTransitorioQuery } from '../../aportacionesFondos/application/queries/GetPensionNominaTransitorioQuery.js';
import { GetAportacionGuarderiasQuery } from '../../aportacionesFondos/application/queries/GetAportacionGuarderiasQuery.js';
import { GetPrestamosQuery } from '../../aportacionesFondos/application/queries/GetPrestamosQuery.js';
import { GetPrestamosMedianoPlazoQuery } from '../../aportacionesFondos/application/queries/GetPrestamosMedianoPlazoQuery.js';
import { GetPrestamosHipotecariosQuery } from '../../aportacionesFondos/application/queries/GetPrestamosHipotecariosQuery.js';
import { GetHistorialMovimientosQuincenaFirebirdQuery } from '../../afiliado/application/queries/GetHistorialMovimientosQuincenaFirebirdQuery.js';
import { GetOrganica1ChildrenQuery } from '../../organicaCascade/application/queries/GetOrganica1ChildrenQuery.js';
import { getPool, sql } from '../../../db/mssql.js';
import { AplicacionQuincenalRepository } from '../../aplicacionQuincenal/infrastructure/persistence/AplicacionQuincenalRepository.js';

/**
 * Reportes administrativos de afiliacion.
 * Solo lectura: usan la conexion tecnica (DES) y NUNCA ejecutan sincronizacion,
 * aplicacion de QNA, orquestacion de liquidacion ni generacion de linea de captura.
 */
const ORG2_DEFAULT = '01';
const ORG3_DEFAULT = '01';
const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];

interface AlcanceReporte { org0: string; org1: string }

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

function opcionesDesdeQna(qnaRaw: string | null): { periodo: string; anio: number; quincena: number; etiqueta: string }[] {
  const qna = qnaRaw && /^\d{4}$/.test(qnaRaw) ? qnaRaw : null;
  const hoy = new Date();
  let quincena = (hoy.getMonth() + 1 - 1) * 2 + (hoy.getDate() <= 15 ? 1 : 2);
  let anio = hoy.getFullYear();
  if (qna) { quincena = Number(qna.slice(0, 2)); anio = 2000 + Number(qna.slice(2)); }
  const opciones = [];
  let q = quincena;
  let a = anio;
  for (let i = 0; i < 25; i += 1) {
    const periodo = `${String(q).padStart(2, '0')}${String(a).slice(-2)}`;
    opciones.push({ periodo, anio: a, quincena: q, etiqueta: etiquetaPeriodo(a, q) });
    q -= 1;
    if (q === 0) { q = 24; a -= 1; }
  }
  return opciones;
}

function errorReply(reply: any, error: any) {
  if (error instanceof OrganicaScopePolicyError) {
    return reply.code(403).send({ ok: false, error: { code: error.code, message: error.message } });
  }
  if (error?.message === 'PERIODO_INVALIDO') {
    return reply.code(400).send({ ok: false, error: { code: 'PERIODO_INVALIDO', message: 'El periodo debe tener formato QQAA con quincena 01-24.' } });
  }
  return reply.code(500).send({ ok: false, error: { code: 'REPORTE_ADMIN_ERROR', message: error?.message ? String(error.message) : 'Error al consultar el reporte.' } });
}

export default async function afiliacionReportesRoutes(app: FastifyInstance) {
  app.get('/reportes/afiliacion/contexto', { preHandler: [requireAuth, requireRole('admin')] }, async (req: any, reply) => {
    try {
      const query = req.query ?? {};
      const scope = alcance(req, query.org0, query.org1);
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
          opciones: opcionesDesdeQna(quincenaRaw)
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
      const usarDias = String(query.usarDiasLaboradosNomina ?? '') === '1';
      const userId = req.user?.sub;
      const quincena = Number(periodo.slice(0, 2));
      const anio = 2000 + Number(periodo.slice(2, 4));

      const pool = await getPool();
      const bitacora = (await pool.request()
        .input('org0', sql.Char(2), scope.org0)
        .input('org1', sql.Char(2), scope.org1)
        .input('quincena', sql.Int, quincena)
        .input('anio', sql.Int, anio)
        .query("SELECT TOP 1 Accion, Resultado FROM afec.BitacoraAfectacionOrg WHERE Entidad='AFILIADOS' AND Org0=@org0 AND Org1=@org1 AND Quincena=@quincena AND Anio=@anio ORDER BY CreatedAt DESC;")).recordset[0];
      const accion = bitacora?.Accion == null ? null : String(bitacora.Accion).trim().toUpperCase();
      const resultado = bitacora?.Resultado == null ? null : String(bitacora.Resultado).trim().toUpperCase();
      const lineaPagoPendiente = accion === 'APLICAR' && resultado === 'PENDIENTE';
      const usarHistorico = accion === 'TERMINADO' || lineaPagoPendiente;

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

      await runWithTechnicalFirebird(async () => {
        if (usarHistorico) {
          const repo = req.diScope.resolve('aplicacionQuincenalRepo') as AplicacionQuincenalRepository;
          try {
            const historico = await repo.obtenerHistoricoAportaciones(scope.org0, scope.org1, quincena, anio);
            conceptos.ahorro = mapFondos(historico.ahorro ?? []);
            conceptos.vivienda = mapFondos(historico.vivienda ?? []);
            conceptos.prestaciones = mapFondos(historico.prestaciones ?? []);
            conceptos.cair = mapFondos(historico.cair ?? []);
            conceptos.transitorio = mapFondos(historico.transitorio ?? []);
            conceptos.guarderias = mapFondos(historico.guarderias ?? []);
            conceptos.aguinaldo = mapFondos(historico.aguinaldo ?? []);
          } catch (error: any) {
            errores.push({ tipo: 'historico-aportaciones', message: error?.message ? String(error.message) : String(error) });
          }
          try {
            const historicoRetenciones = await repo.obtenerHistoricoRetenciones(scope.org0, scope.org1, quincena, anio);
            conceptos.pcp = mapPrestamos(historicoRetenciones.prestamosCortoPlazo ?? []);
            conceptos.pmp = mapPrestamos(historicoRetenciones.prestamosMedianoPlazo ?? []);
            conceptos.hipotecarios = mapPrestamos(historicoRetenciones.prestamosHipotecarios ?? []);
          } catch (error: any) {
            errores.push({ tipo: 'historico-retenciones', message: error?.message ? String(error.message) : String(error) });
          }
        } else {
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
        }
      });

      return reply.send({ ok: true, data: { org0: scope.org0, org1: scope.org1, org2: ORG2_DEFAULT, org3: ORG3_DEFAULT, periodo, usarDiasLaboradosNomina: usarDias, aplicado: usarHistorico, accion, resultado, fuente: usarHistorico ? 'HISTORICO_SQL' : 'CALCULO_VIVO', conceptos, errores } });
    } catch (error) { return errorReply(reply, error); }
  });
  app.get('/reportes/afiliacion/historial-movimientos', { preHandler: [requireAuth, requireRole('admin')] }, async (req: any, reply) => {
    try {
      const query = req.query ?? {};
      const scope = alcance(req, query.org0, query.org1);
      const periodo = validarPeriodo(query.periodo);
      const page = Math.max(1, Number(query.page ?? 1));
      const pageSize = Math.min(500, Math.max(1, Number(query.pageSize ?? 100)));
      const buscar = typeof query.buscar === 'string' ? query.buscar.trim() : undefined;
      const getHistorial = req.diScope.resolve('getHistorialMovimientosQuincenaFirebirdQuery') as GetHistorialMovimientosQuincenaFirebirdQuery;
      const resultado = await runWithTechnicalFirebird(() => getHistorial.execute({ org0: scope.org0, org1: scope.org1, periodo, buscar, page, pageSize }));
      return reply.send({ ok: true, data: { org0: scope.org0, org1: scope.org1, periodo, buscar: buscar ?? null, ...resultado } });
    } catch (error) { return errorReply(reply, error); }
  });
}