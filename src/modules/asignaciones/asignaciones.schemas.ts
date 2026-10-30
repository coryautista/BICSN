import { z } from 'zod';

export const BuscarAfiliadosQuerySchema = z.object({
  q: z.string().max(100).optional().default(''),
  org0: z.string().length(2),
  org1: z.string().length(2),
  limite: z.coerce.number().int().min(1).max(200).optional().default(50)
});

export const RelacionActualQuerySchema = z.object({
  interno: z.coerce.number().int().positive(),
  org0: z.string().length(2),
  org1: z.string().length(2),
  curp: z.string().max(20).optional(),
  rfc: z.string().max(20).optional()
});

export const AsignarCategoriaSchema = z.object({
  interno: z.number().int().positive(),
  org0: z.string().length(2),
  org1: z.string().length(2),
  curp: z.string().max(20).nullable().optional(),
  rfc: z.string().max(20).nullable().optional(),
  categoriaPuestoOrgId: z.number().int().positive(),
  aplicarSueldoCategoria: z.boolean(),
  sueldoManual: z.number().positive().nullable().optional(),
  periodo: z.string().regex(/^\d{4}$/, 'El periodo debe tener formato QQAA'),
  fechaMovimiento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha debe tener formato YYYY-MM-DD'),
  motivo: z.string().min(5).max(500)
});

export type AsignarCategoriaBody = z.infer<typeof AsignarCategoriaSchema>;
