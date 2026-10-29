export type PolizaSeccionClave =
  'FONDO_AHORRO' | 'FONDO_PRESTACIONES' | 'FONDO_VIVIENDA' | 'SAR' | 'PMP';

export interface PolizaPartida {
  orden: number;
  cuentas: string[];
  nombre: string;
  cargo: number | null;
  abono: number | null;
}

export interface PolizaSeccion {
  clave: PolizaSeccionClave;
  titulo: string;
  numeroPoliza: string | null;
  partidas: PolizaPartida[];
  totalCargo: number;
  totalAbono: number;
}

export interface PolizaPeriodo {
  anio: number;
  quincena: number;
  clave: string;
  descripcion: string;
}

export interface PolizaOrganica {
  org0: string;
  org1: string;
}

export interface PolizaAportacionRetencionQna {
  periodo: PolizaPeriodo;
  organica: PolizaOrganica;
  generadoPor: string;
  generadoEn: string;
  polizas: PolizaSeccion[];
}
