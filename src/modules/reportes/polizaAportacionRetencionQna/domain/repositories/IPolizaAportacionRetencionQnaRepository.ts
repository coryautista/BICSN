import { PolizaSeccion } from '../entities/PolizaAportacionRetencionQna.js';

export interface IPolizaAportacionRetencionQnaRepository {
  obtenerPolizas(periodo: string, scope: { org0: string; org1: string }): Promise<PolizaSeccion[]>;
}
