export interface RelacionActualAfiliadoOrg {
  afiliadoOrgId: number;
  afiliadoId: number;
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

export interface RelacionActualResultado {
  relacion: RelacionActualAfiliadoOrg;
  categoria: CategoriaAsignada | null;
  historico: EntradaHistorico[];
  firebird: DatosFirebird | null;
  diferencias: DiferenciaCampo[];
  estado: 'CONSISTENTE' | 'DIFERENTE' | 'SIN_FIREBIRD';
  categoriasDisponibles: CategoriaDisponible[];
}

export interface AfiliadoBusqueda {
  interno: number;
  curp: string | null;
  rfc: string | null;
  noEmpleado: string | null;
  nombre: string | null;
  sueldo: number | null;
  porcentaje: number | null;
  bc: string | null;
}

export interface AsignarCategoriaInput {
  interno: number;
  org0: string;
  org1: string;
  curp?: string | null;
  rfc?: string | null;
  categoriaPuestoOrgId: number;
  aplicarSueldoCategoria: boolean;
  sueldoManual?: number | null;
  periodo: string;
  fechaMovimiento: string;
  motivo: string;
  userId?: number | null;
  userUid?: string | null;
}

export interface AsignarResultado {
  afiliadoOrg: RelacionActualAfiliadoOrg;
  resolucion: 'INTERNO' | 'CURP_RFC';
  internoSincronizado: boolean;
  categoriaAnterior: CategoriaAsignada | null;
  categoriaNueva: CategoriaAsignada | null;
  historicoGenerado: EntradaHistorico | null;
  movimiento: {
    id: number;
    quincenaId: string;
    tipoMovimientoId: number;
    fechaMovimiento: string;
    estatus: string | null;
  } | null;
  firebirdCambio: boolean;
  diferencias: DiferenciaCampo[];
  detalle: number | null;
}
