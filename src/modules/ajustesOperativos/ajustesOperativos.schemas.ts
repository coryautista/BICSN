import { z } from 'zod';

export const OrgPatron = /^\d{1,2}$/;
export const PeriodoPatron = /^(0[1-9]|1[0-9]|2[0-4])\d{2}$/;
export const HashPatron = /^[0-9a-fA-F]{64}$/;

export const BuscarBajasQuerySchema = z.object({
  org0: z.string().regex(OrgPatron),
  org1: z.string().regex(OrgPatron),
  org2: z.string().regex(OrgPatron).optional(),
  org3: z.string().regex(OrgPatron).optional(),
  movimientoId: z.coerce.number().int().positive().optional(),
  afiliadoId: z.coerce.number().int().positive().optional(),
  interno: z.coerce.number().int().positive().optional(),
  rfc: z.string().min(10).max(13).optional()
}).refine((data) => Boolean(data.movimientoId || data.afiliadoId || data.interno || data.rfc), {
  message: 'Requiere movimientoId, afiliadoId, interno o rfc'
});

export const PreviewReversionBodySchema = z.object({
  org0: z.string().regex(OrgPatron),
  org1: z.string().regex(OrgPatron),
  org2: z.string().regex(OrgPatron).default('01'),
  org3: z.string().regex(OrgPatron).default('01')
});

export const RevertirBajaBodySchema = z.object({
  org0: z.string().regex(OrgPatron),
  org1: z.string().regex(OrgPatron),
  org2: z.string().regex(OrgPatron).default('01'),
  org3: z.string().regex(OrgPatron).default('01'),
  motivo: z.string().min(10).max(500),
  ticket: z.string().min(3).max(100),
  evidenciaHash: z.string().regex(HashPatron),
  idempotencyKey: z.string().min(8).max(100),
  confirmacionBaseSql: z.string().min(1).max(100)
});

export type BuscarBajasQueryInput = z.infer<typeof BuscarBajasQuerySchema>;
export type PreviewReversionBody = z.infer<typeof PreviewReversionBodySchema>;
export type RevertirBajaBody = z.infer<typeof RevertirBajaBodySchema>;
