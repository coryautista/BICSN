export interface RelacionActualAfiliadoOrg {
  /** Fila vigente en afi.AfiliadoOrgVigente. */
  afiliadoOrgVigenteId: number;
  /** Fila de afi.AfiliadoOrg que originó la vigente (nullable). */
  afiliadoOrgId: number | null;
  /** NULL cuando afi.Afiliado no tiene una fila inequívoca por interno. */
  afiliadoId: number | null;
  folio: number | null;
  interno: number | null;
  curp: string | null;
  rfc: string | null;
  nombre: string | null;
  claveOrganica0: string | null;
  claveOrganica1: string | null;
  claveOrganica2: string | null;
  claveOrganica3: string | null;
  sueldo: number | null;
  porcentaje: number | null;
  bc: string | null;
  otrasPrestaciones: number | null;
  quinquenios: number | null;
  activo: boolean;
}

export interface CategoriaAsignada {
  categoriaPuestoOrgId: number;
  categoria: string;
  nombreCategoria: string;
  ingresoBrutoMensual: number;
  porcentaje: number | null;
  baseConfianza: string | null;
  vigenciaInicio: string;
  vigenciaFin: string | null;
  categoriaPuestoCatalogoId: number | null;
  catalogoActivo: boolean | null;
  anioVigencia: number | null;
  letraVersion: string | null;
}

export interface CategoriaDisponible extends CategoriaAsignada {}

export interface EntradaHistorico {
  afiliadoOrgCategoriaHistoricoId: number;
  fechaEfectiva: string;
  categoriaAnterior: string | null;
  categoriaNueva: string | null;
  motivo: string;
  createdBy: string;
  createdAt: string;
}

export interface DatosFirebird {
  interno: number;
  sueldo: number | null;
  porcentaje: number | null;
  bc: string | null;
  activo: string | null;
  fechaMovAlt: string | null;
}

export interface DiferenciaCampo {
  campo: 'sueldo' | 'porcentaje' | 'bc';
  sql: number | string | null;
  firebird: number | string | null;
}

export interface CategoriaPendienteResumen {
  categoriaPuestoOrgId: number;
  categoria: string;
  nombreCategoria: string;
  movimientoId: number | null;
  fechaEfectiva: string;
}

export interface MovimientoPendienteResumen {
  id: number;
  quincenaId: string | null;
  tipoMovimientoId: number;
  fechaMovimiento: string | null;
  estatus: string | null;
}

export interface PropuestaSueldo {
  sueldoActualFirebird: number | null;
  sueldoPropuesto: number;
  porcentajePropuesto: number | null;
  bcPropuesto: string | null;
}

export interface RelacionActualResultado {
  relacion: RelacionActualAfiliadoOrg;
  categoria: CategoriaAsignada | null;
  historico: EntradaHistorico[];
  firebird: DatosFirebird | null;
  diferencias: DiferenciaCampo[];
  estado: 'CONSISTENTE' | 'DIFERENTE' | 'SIN_FIREBIRD' | 'DETERMINADO_POR_PORCENTAJE';
  categoriasDisponibles: CategoriaDisponible[];
  /** Quincena vigente (QQAA) reportada por Firebird para la entidad. */
  qnaVigente: string | null;
  requiereMovimiento: boolean;
  /** m5: false cuando la base de cotización no pudo calcularse desde bruto/%. */
  baseCalculable: boolean;
  movimientoPendiente: MovimientoPendienteResumen | null;
  /** Categoría capturada como PENDIENTE y aún no aplicada a la vigente. */
  categoriaPendiente: CategoriaPendienteResumen | null;
}

export interface AfiliadoFirebirdBusqueda {
  interno: number;
  curp: string | null;
  rfc: string | null;
  noEmpleado: string | null;
  nombre: string | null;
  sueldo: number | null;
  porcentaje: number | null;
  bc: string | null;
  activoFirebird: string | null;
}

export interface AfiliadoBusqueda extends AfiliadoFirebirdBusqueda {
  afiliadoOrgId: number | null;
  afiliadoId: number | null;
  folio: number | null;
  tieneRelacion: boolean;
  categoriaPuestoOrgId: number | null;
  categoria: string | null;
  nombreCategoria: string | null;
  categoriaPorcentaje: number | null;
  sueldoCategoria: number | null;
  estadoRelacion: 'SIN_RELACION' | 'SIN_CATEGORIA' | 'CON_CATEGORIA' | 'MULTIPLE';
  puedeAsignar: boolean;
}

export interface AsignarCategoriaInput {
  interno: number;
  org0: string;
  org1: string;
  categoriaPuestoOrgId: number;
  aplicarSueldoCategoria: boolean;
  sueldoManual?: number | null;
  periodo: string;
  fechaMovimiento: string;
  motivo: string;
  confirmarMovimiento?: boolean;
  /** Única excepción al bloqueo por base menor (alta por cambio de entidad). */
  esAltaCambioEntidad?: boolean;
  userId?: number | null;
  userUid?: string | null;
}

export interface AsignarResultado {
  afiliadoOrg: RelacionActualAfiliadoOrg;
  categoriaAnterior: CategoriaAsignada | null;
  categoriaNueva: CategoriaAsignada | null;
  historicoGenerado: EntradaHistorico | null;
  movimiento: MovimientoPendienteResumen | null;
  requiereMovimiento: boolean;
  pendienteAprobacion: boolean;
  propuesta: PropuestaSueldo;
  diferencias: DiferenciaCampo[];
  detalle: number | null;
  /** Histórico PENDIENTE creado al capturar el movimiento CS. */
  historicoPendienteId: number | null;
}

export interface MovimientoLaboralDetalleSnapshot {
  movimientoLaboralDetalleId: number;
  afiliadoOrgId: number;
  subtipoCambio: 'CATEGORIA' | 'SUELDO' | 'CATEGORIA_SUELDO' | null;
  claveOrganica0: string;
  claveOrganica1: string | null;
  claveOrganica2: string | null;
  claveOrganica3: string | null;
  internoSnapshot: number | null;
  categoriaPuestoOrgIdAnterior: number | null;
  categoriaPuestoOrgIdNuevo: number | null;
  sueldoAnterior: number | null;
  sueldoNuevo: number | null;
  otrasPrestaciones: number | null;
  quinquenios: number | null;
  porcentajeAnterior: number | null;
  porcentajeNuevo: number | null;
  bcAnterior: string | null;
  bcNuevo: string | null;
  fechaEfectiva: string;
}

export interface MovimientoConDetalle {
  movimiento: MovimientoPendienteResumen & {
    afiliadoId: number;
    observaciones: string | null;
    folio: string | null;
  };
  detalle: MovimientoLaboralDetalleSnapshot | null;
}

export interface AfiliadoOrgBasico {
  /** Fila de afi.AfiliadoOrg usada como origen del movimiento. */
  afiliadoOrgId: number;
  afiliadoOrgVigenteId: number;
  afiliadoId: number | null;
  interno: number | null;
  claveOrganica0: string | null;
  claveOrganica1: string | null;
  claveOrganica2: string | null;
  claveOrganica3: string | null;
  sueldo: number | null;
  porcentaje: number | null;
  bc: string | null;
  activo: boolean;
  categoriaPuestoOrgId: number | null;
}

export interface AprobarMovimientoInput {
  movimientoId: number;
  motivo?: string | null;
  userId?: number | null;
  userUid?: string | null;
}

export interface AprobarMovimientoResultado {
  movimientoId: number;
  afiliadoOrgId: number;
  categoriaPuestoOrgId: number | null;
  sueldo: number | null;
  porcentaje: number | null;
  bc: string | null;
  fechaEfectiva: string;
  /** El CS quedó autorizado para el flujo de quincena. Firebird no se tocó. */
  autorizado: boolean;
  /** La categoría y el sueldo se aplicarán al procesar la quincena. */
  pendienteAplicacionQuincena: boolean;
  /** true cuando el histórico ya estaba AUTORIZADO. */
  idempotente: boolean;
}
