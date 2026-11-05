export interface CategoriaCatalogo {
  categoriaPuestoOrgId: number;
  nivel: number;
  org0: string;
  org1: string;
  org2: string | null;
  org3: string | null;
  categoria: string;
  nombreCategoria: string;
  ingresoBrutoMensual: number;
  vigenciaInicio: string;
  vigenciaFin: string | null;
  baseConfianza: string | null;
  porcentaje: number | null;
  sindicalizado: boolean | null;
  diasAguinaldo: number | null;
  diasAguinaldoSindicalizado: number | null;
  asignaciones: number;
}

export interface CatalogoPuesto {
  categoriaPuestoCatalogoId: number;
  org0: string;
  org1: string;
  org2: string | null;
  org3: string | null;
  anioVigencia: number;
  numeroVersion: number;
  letraVersion: string;
  vigenciaInicio: string;
  vigenciaFin: string | null;
  activo: boolean;
  origenId: number | null;
  createdAt: string | null;
  createdBy: string | null;
  categorias: number;
  asignaciones: number;
}

export interface CategoriaModificacion {
  categoriaPuestoOrgId: number;
  nombreCategoria?: string;
  ingresoBrutoMensual?: number;
  porcentaje?: number | null;
  baseConfianza?: string | null;
  vigenciaInicio?: string;
  vigenciaFin?: string | null;
  sindicalizado?: boolean | null;
  diasAguinaldo?: number | null;
  diasAguinaldoSindicalizado?: number | null;
}

export interface CategoriaNueva {
  categoria: string;
  nombreCategoria: string;
  ingresoBrutoMensual: number;
  porcentaje?: number | null;
  baseConfianza?: string | null;
  sindicalizado?: boolean | null;
  diasAguinaldo?: number | null;
  diasAguinaldoSindicalizado?: number | null;
  vigenciaInicio?: string;
  vigenciaFin?: string | null;
}

export interface GenerarVersionCatalogoInput {
  origenCatalogoId: number;
  anioVigencia: number;
  vigenciaInicio: string;
  fechaCorte?: string;
  retiradas: number[];
  modificadas: CategoriaModificacion[];
  agregadas: CategoriaNueva[];
  motivo: string;
  actor?: string;
}

export interface VistaPreviaVersion {
  origen: CatalogoPuesto;
  nuevaVersion: {
    anioVigencia: number;
    numeroVersion: number;
    letraVersion: string;
    vigenciaInicio: string;
    vigenciaFinPrevia: string | null;
  };
  conservadas: Array<{ origenId: number; categoria: string; nombreCategoria: string; ingresoBrutoMensual: number; porcentaje: number | null; asignaciones: number }>;
  modificadas: Array<{ origenId: number; categoria: string; antes: Record<string, unknown>; despues: Record<string, unknown>; asignaciones: number }>;
  agregadas: CategoriaNueva[];
  retiradas: Array<{ origenId: number; categoria: string; nombreCategoria: string; asignaciones: number; bloqueada: boolean }>;
  bloqueos: string[];
  avisos: string[];
  resumen: {
    totalCategorias: number;
    copiadas: number;
    modificadas: number;
    agregadas: number;
    retiradas: number;
    asignacionesRemapeadas: number;
    asignacionesEnRetiradas: number;
  };
}

export interface FilaLote {
  interno: number;
  afiliadoId: number;
  afiliadoOrgId: number;
  /** Fila vigente que se actualiza; `afiliadoOrgId` queda como origen histórico. */
  afiliadoOrgVigenteId: number;
  folio: number | null;
  curp: string | null;
  nombre: string | null;
  organica: string;
  categoriaPuestoOrgId: number;
  categoria: string;
  nombreCategoria: string;
  sueldoActual: number | null;
  sueldoPropuesto: number | null;
  porcentajeActual: number | null;
  porcentajePropuesto: number | null;
  bcActual: string | null;
  bcPropuesto: string | null;
  firebirdSueldo: number | null;
  firebirdPorcentaje: number | null;
  firebirdBc: string | null;
  requiereCambio: boolean;
  firebirdDisponible: boolean;
}

export interface DecisionLote {
  interno: number;
  aplicar: boolean;
  sueldo?: number | null;
  porcentaje?: number | null;
  bc?: string | null;
  motivo: string;
}

export interface PreviewLote {
  catalogoId: number;
  filas: number;
  conCambio: number;
  errores: string[];
  advertencias: string[];
  resumen: {
    aAplicar: number;
    sinCambio: number;
    sinFirebird: number;
  };
}
