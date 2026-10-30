import { z } from 'zod';

const CategoriaModificacionSchema = z.object({
  categoriaPuestoOrgId: z.number().int().positive(),
  nombreCategoria: z.string().max(200).optional(),
  ingresoBrutoMensual: z.number().positive().optional(),
  porcentaje: z.number().int().min(0).max(100).nullable().optional(),
  baseConfianza: z.string().length(1).nullable().optional(),
  vigenciaInicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  vigenciaFin: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  sindicalizado: z.boolean().nullable().optional(),
  diasAguinaldo: z.number().int().min(0).max(365).nullable().optional(),
  diasAguinaldoSindicalizado: z.number().int().min(0).max(365).nullable().optional(),
});

const CategoriaNuevaSchema = z.object({
  categoria: z.string().min(1).max(200),
  nombreCategoria: z.string().min(1).max(200),
  ingresoBrutoMensual: z.number().positive(),
  porcentaje: z.number().int().min(0).max(100).nullable().optional(),
  baseConfianza: z.string().length(1).nullable().optional(),
  sindicalizado: z.boolean().nullable().optional(),
  diasAguinaldo: z.number().int().min(0).max(365).nullable().optional(),
  diasAguinaldoSindicalizado: z.number().int().min(0).max(365).nullable().optional(),
  vigenciaInicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  vigenciaFin: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

export const GenerarVersionCatalogoSchema = z.object({
  origenCatalogoId: z.number().int().positive(),
  anioVigencia: z.number().int().min(2000).max(2200),
  vigenciaInicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fechaCorte: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  retiradas: z.array(z.number().int().positive()).default([]),
  modificadas: z.array(CategoriaModificacionSchema).default([]),
  agregadas: z.array(CategoriaNuevaSchema).default([]),
  motivo: z.string().min(5).max(300),
});

export const DecisionLoteSchema = z.object({
  interno: z.number().int().positive(),
  aplicar: z.boolean(),
  sueldo: z.number().nullable().optional(),
  porcentaje: z.number().nullable().optional(),
  bc: z.string().nullable().optional(),
  motivo: z.string().max(300).default(''),
});

export const PreviewLoteSchema = z.object({
  catalogoId: z.number().int().positive(),
  decisiones: z.array(DecisionLoteSchema).default([]),
});

export const AplicarLoteSchema = PreviewLoteSchema.extend({
  periodo: z.string().regex(/^\d{4}$/),
  fechaMovimiento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const CatalogoPuestoIdParamSchema = z.object({
  catalogoId: z.coerce.number().int().positive(),
});
