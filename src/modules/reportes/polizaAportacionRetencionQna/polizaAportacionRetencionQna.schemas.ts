import { z } from 'zod';
import { normalizeClaveOrganica } from '../../../utils/organica.js';

const claveOrganica = z
  .string()
  .trim()
  .min(1)
  .max(2)
  .transform((value) => normalizeClaveOrganica(value) ?? '')
  .refine((value) => /^[A-Z0-9]{2}$/.test(value), {
    message: 'La clave orgánica debe tener dos caracteres alfanuméricos.',
  });

export const PolizaAportacionRetencionQnaParamsSchema = z.object({
  periodo: z
    .string()
    .trim()
    .regex(/^(0[1-9]|1[0-9]|2[0-4])\d{2}$/, 'El periodo debe tener formato QQAA (ej. 1726).'),
  org0: claveOrganica,
  org1: claveOrganica,
});

export type PolizaAportacionRetencionQnaParams = z.infer<
  typeof PolizaAportacionRetencionQnaParamsSchema
>;
