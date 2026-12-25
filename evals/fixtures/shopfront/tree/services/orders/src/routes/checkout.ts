import { Router } from 'express';
import { fetchProducts } from '../clients/catalog';
import { chargeCard } from '../clients/payments';
import { createOrder, findDiscount, markPaid, recordDiscountUse } from '../db';
import { queueOrderConfirmation } from '../email';
import { HttpError, asyncHandler } from '../http';
import { logger } from '../logger';
import { computeTotals, discountAmount, shippingRates, subtotal } from '../pricing';
import { checkAvailability, takeStock } from '../stock';
import type { CartLine, Discount, PricedLine } from '../types';
import { checkoutSchema, discountCheckSchema, shippingQuerySchema } from '../validation';

export const checkoutRouter = Router();

// GET /api/orders/checkout/shipping-rates?country=IE&subtotalCents=4200
checkoutRouter.get(
  '/shipping-rates',
  asyncHandler(async (req, res) => {
    const { country, subtotalCents } = shippingQuerySchema.parse(req.query);
    res.json({ items: shippingRates(country, subtotalCents) });
  }),
);

async function requireDiscount(code: string, subtotalCents: number): Promise<Discount> {
  const discount = await findDiscount(code);
  if (!discount) {
    throw new HttpError(422, 'discount_invalid', 'That discount code is not valid');
  }
  if (subtotalCents < discount.minSubtotalCents) {
    throw new HttpError(422, 'discount_minimum', 'Your basket is below the minimum spend for that code', {
      minSubtotalCents: discount.minSubtotalCents,
    });
  }
  return discount;
}

// Lets the checkout page show what a code is worth before the order is placed.
checkoutRouter.post(
  '/discount',
  asyncHandler(async (req, res) => {
    const { code, subtotalCents } = discountCheckSchema.parse(req.body);
    const discount = await requireDiscount(code, subtotalCents);
    res.json({ code: discount.code, discountCents: discountAmount(discount, subtotalCents) });
  }),
);

// Adds up repeated products so each appears on the order once.
function mergeLines(items: CartLine[]): CartLine[] {
  const quantities = new Map<number, number>();
  for (const item of items) {
    quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
  }
  return [...quantities].map(([productId, quantity]) => ({ productId, quantity }));
}

// Prices come from the catalog, never from the browser.
async function priceLines(items: CartLine[]): Promise<PricedLine[]> {
  const products = await fetchProducts(items.map((item) => item.productId));
  const byId = new Map(products.map((product) => [product.id, product]));
  return items.map((item) => {
    const product = byId.get(item.productId);
    if (!product || !product.active) {
      throw new HttpError(422, 'product_unavailable', 'An item in your basket is no longer sold', {
        productId: item.productId,
      });
    }
    return {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      unitPriceCents: product.priceCents,
      quantity: item.quantity,
    };
  });
}

checkoutRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const input = checkoutSchema.parse(req.body);

    const lines = await priceLines(mergeLines(input.items));
    await checkAvailability(lines);

    const goodsCents = subtotal(lines);
    const discount = input.discountCode ? await requireDiscount(input.discountCode, goodsCents) : null;
    const rate = shippingRates(
      input.shippingAddress.country,
      goodsCents - discountAmount(discount, goodsCents),
    ).find((candidate) => candidate.method === input.shippingMethod);
    if (!rate) {
      throw new HttpError(422, 'shipping_unavailable', 'That delivery option is not offered for your country');
    }
    const totals = computeTotals(lines, discount, rate.amountCents);

    const order = await createOrder({
      email: input.email,
      lines,
      totals,
      discountCode: discount ? discount.code : null,
      shippingMethod: input.shippingMethod,
      shippingAddress: input.shippingAddress,
    });
    await takeStock(order.id, lines);

    const charge = await chargeCard({
      amountCents: totals.totalCents,
      token: input.paymentToken,
      reference: `order-${order.id}`,
      email: input.email,
    });
    const paid = await markPaid(order.id, charge.id);
    if (discount) {
      await recordDiscountUse(discount.code);
    }

    await queueOrderConfirmation(paid);
    logger.info('order placed', {
      orderId: paid.id,
      totalCents: paid.totalCents,
      lines: paid.items.length,
      country: paid.shippingAddress.country,
    });
    res.status(201).json(paid);
  }),
);
