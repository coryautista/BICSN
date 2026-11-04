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
  org1: z.string().length(2)
});

const fechaIsoValida = (valor: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const fecha = new Date(`${valor}T00:00:00.000Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().slice(0, 10) === valor;
};

export const AsignarCategoriaSchema = z.object({
  interno: z.number().int().positive(),
  org0: z.string().length(2),
  org1: z.string().length(2),
  categoriaPuestoOrgId: z.number().int().positive(),
  aplicarSueldoCategoria: z.boolean(),
  sueldoManual: z.number().positive().nullable().optional(),
  periodo: z.string().regex(/^\d{4}$/, 'El periodo debe tener formato QQAA'),
  fechaMovimiento: z
    .string()
    .refine(fechaIsoValida, 'La fecha debe ser una fecha real con formato YYYY-MM-DD'),
  motivo: z.string().min(5).max(500),
  confirmarMovimiento: z.boolean().optional()
});

export const MovimientoIdParamSchema = z.object({
  movimientoId: z.coerce.number().int().positive()
});

export const MovimientoDecisionSchema = z.object({
  motivo: z.string().max(500).optional()
});

export type AsignarCategoriaBody = z.infer<typeof AsignarCategoriaSchema>;
