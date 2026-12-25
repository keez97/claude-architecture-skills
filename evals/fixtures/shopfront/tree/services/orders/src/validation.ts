import { z } from 'zod';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value ? value : null));

const country = z
  .string()
  .trim()
  .length(2)
  .transform((value) => value.toUpperCase());

export const addressSchema = z.object({
  name: z.string().trim().min(2).max(120),
  line1: z.string().trim().min(2).max(160),
  line2: optionalText(160),
  city: z.string().trim().min(2).max(80),
  region: optionalText(80),
  postcode: z.string().trim().min(2).max(12),
  country,
});

const discountCode = z
  .string()
  .trim()
  .min(3)
  .max(32)
  .transform((value) => value.toUpperCase());

export const checkoutSchema = z.object({
  email: z
    .string()
    .trim()
    .max(254)
    .email()
    .transform((value) => value.toLowerCase()),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        quantity: z.number().int().min(1).max(50),
      }),
    )
    .min(1)
    .max(50),
  shippingAddress: addressSchema,
  shippingMethod: z.enum(['standard', 'express']).default('standard'),
  discountCode: discountCode.optional(),
  paymentToken: z.string().min(8).max(200),
});

export const shippingQuerySchema = z.object({
  country,
  subtotalCents: z.coerce.number().int().min(0).default(0),
});

export const discountCheckSchema = z.object({
  code: discountCode,
  subtotalCents: z.number().int().min(0),
});

export const idParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const orderLookupSchema = z.object({
  email: z
    .string()
    .trim()
    .email()
    .transform((value) => value.toLowerCase()),
});

export const shipSchema = z.object({
  trackingNumber: z.string().trim().min(4).max(60),
});

export const refundSchema = z.object({
  restock: z.boolean().default(false),
});

export const reportQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});

export type CheckoutInput = z.infer<typeof checkoutSchema>;
