import { z } from 'zod';

const productId = z.coerce.number().int().positive();

export const productParamSchema = z.object({ productId });

export const idParamSchema = z.object({ id: z.coerce.number().int().positive() });

export const idsQuerySchema = z.object({
  ids: z
    .string()
    .regex(/^\d+(,\d+)*$/, 'ids must be a comma-separated list of product ids')
    .transform((value) => [...new Set(value.split(',').map(Number))])
    .refine((ids) => ids.length <= 100, 'At most 100 ids'),
});

export const levelsQuerySchema = z.object({
  low: z.enum(['true', 'false']).default('false'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const adjustmentSchema = z.object({
  productId: z.number().int().positive(),
  delta: z
    .number()
    .int()
    .refine((value) => value !== 0, 'delta cannot be zero'),
  reason: z.enum(['restock', 'adjustment', 'return', 'damage']),
  note: z.string().trim().max(200).optional(),
});

export const stocktakeSchema = z.object({
  productId: z.number().int().positive(),
  counted: z.number().int().min(0).max(100_000),
  note: z.string().trim().max(200).optional(),
});

export const reorderLevelSchema = z.object({
  reorderLevel: z.number().int().min(0).max(10_000),
});

export const reservationSchema = z.object({
  productId: z.number().int().positive(),
  quantity: z.number().int().min(1).max(500),
  heldFor: z.string().trim().min(2).max(120),
  holdHours: z.number().int().min(1).max(336).default(48),
});

export const reservationListSchema = z.object({
  status: z.enum(['active', 'committed', 'released', 'expired']).optional(),
  productId: productId.optional(),
});

export const movementsQuerySchema = z.object({
  productId: productId.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export type AdjustmentInput = z.infer<typeof adjustmentSchema>;
export type StocktakeInput = z.infer<typeof stocktakeSchema>;
export type ReservationInput = z.infer<typeof reservationSchema>;
export type ReservationFilter = z.infer<typeof reservationListSchema>;
