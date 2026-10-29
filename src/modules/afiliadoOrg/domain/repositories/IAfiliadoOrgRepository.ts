import { AfiliadoOrg, CreateAfiliadoOrgData, UpdateAfiliadoOrgData } from '../entities/AfiliadoOrg.js';

export interface IAfiliadoOrgRepository {
  findAll(): Promise<AfiliadoOrg[]>;
  findById(id: number): Promise<AfiliadoOrg | undefined>;
  findByAfiliadoId(afiliadoId: number): Promise<AfiliadoOrg[]>;
  findActivoByInterno(interno: number, org0: string, org1: string): Promise<AfiliadoOrg | undefined>;
  create(data: CreateAfiliadoOrgData): Promise<AfiliadoOrg>;
  update(data: UpdateAfiliadoOrgData): Promise<AfiliadoOrg>;
  delete(id: number): Promise<void>;
}
