import { z } from 'zod';
import { normalizarOrganica } from './domain/organica.js';

const organicaSchema = z.string().trim().min(1).max(2).regex(/^[a-zA-Z0-9]+$/).transform(normalizarOrganica);

export const BuscarAfiliadosQuerySchema = z.object({
  q: z.string().max(100).optional().default(''),
  org0: organicaSchema,
  org1: organicaSchema,
  limite: z.coerce.number().int().min(1).max(200).optional().default(50)
});

export const RelacionActualQuerySchema = z.object({
  interno: z.coerce.number().int().positive(),
  org0: organicaSchema,
  org1: organicaSchema
});

const fechaIsoValida = (valor: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const fecha = new Date(`${valor}T00:00:00.000Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().slice(0, 10) === valor;
};

export const AsignarCategoriaSchema = z.object({
  interno: z.number().int().positive(),
  org0: organicaSchema,
  org1: organicaSchema,
  categoriaPuestoOrgId: z.number().int().positive(),
  aplicarSueldoCategoria: z.boolean(),
  sueldoManual: z.number().positive().nullable().optional(),
  periodo: z.string().regex(/^\d{4}$/, 'El periodo debe tener formato QQAA'),
  fechaMovimiento: z
    .string()
    .refine(fechaIsoValida, 'La fecha debe ser una fecha real con formato YYYY-MM-DD'),
  motivo: z.string().min(5).max(500),
  confirmarMovimiento: z.boolean().optional(),
  esAltaCambioEntidad: z.boolean().optional()
});

export const MovimientoIdParamSchema = z.object({
  movimientoId: z.coerce.number().int().positive()
});

export const MovimientoDecisionSchema = z.object({
  motivo: z.string().max(500).optional()
});

export type AsignarCategoriaBody = z.infer<typeof AsignarCategoriaSchema>;
