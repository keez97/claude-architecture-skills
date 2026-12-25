import { z } from 'zod';

export const listQuerySchema = z.object({
  category: z.string().trim().min(1).max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(60).default(24),
  sort: z.enum(['newest', 'price_asc', 'price_desc', 'name']).default('newest'),
});

export const searchQuerySchema = z.object({
  q: z.string().trim().min(2).max(80),
  limit: z.coerce.number().int().min(1).max(40).default(20),
});

export const lookupSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(100),
});

export const idParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const productInputSchema = z.object({
  sku: z
    .string()
    .trim()
    .regex(/^[A-Z]{3}-\d{4}$/, 'SKU must look like KIT-0101'),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(4000).default(''),
  priceCents: z.number().int().min(0).max(5_000_000),
  categoryId: z.number().int().positive(),
  imageUrl: z.string().url().nullable().default(null),
  featured: z.boolean().default(false),
  active: z.boolean().default(true),
});

export const productPatchSchema = productInputSchema.partial().refine((patch) => Object.keys(patch).length > 0, {
  message: 'Nothing to update',
});

export const categoryInputSchema = z.object({
  name: z.string().trim().min(2).max(60),
  position: z.number().int().min(0).max(1000).default(0),
});

export const imageUploadSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
});

export type ListQuery = z.infer<typeof listQuerySchema>;
export type ProductInput = z.infer<typeof productInputSchema>;
export type ProductPatch = z.infer<typeof productPatchSchema>;
export type CategoryInput = z.infer<typeof categoryInputSchema>;
export type ImageContentType = z.infer<typeof imageUploadSchema>['contentType'];
