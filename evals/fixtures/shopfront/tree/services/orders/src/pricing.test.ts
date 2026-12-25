import { describe, expect, it } from 'vitest';
import { computeTotals, discountAmount, shippingRates, subtotal, zoneFor } from './pricing';
import type { Discount, PricedLine } from './types';

const bowl: PricedLine = { productId: 1, sku: 'KIT-0101', name: 'Stoneware Mixing Bowl', unitPriceCents: 3800, quantity: 1 };
const plates: PricedLine = { productId: 6, sku: 'TAB-0201', name: 'Dinner Plate, Moss', unitPriceCents: 1600, quantity: 4 };

const tenPercent: Discount = { code: 'WELCOME10', kind: 'percent', value: 10, minSubtotalCents: 0 };
const fiveEuro: Discount = { code: 'SPRING5', kind: 'fixed', value: 500, minSubtotalCents: 4000 };

describe('subtotal', () => {
  it('multiplies price by quantity for each line', () => {
    expect(subtotal([bowl, plates])).toBe(3800 + 6400);
  });

  it('is zero for an empty basket', () => {
    expect(subtotal([])).toBe(0);
  });
});

describe('discountAmount', () => {
  it('takes a percentage of the subtotal, rounded to the cent', () => {
    expect(discountAmount(tenPercent, 3895)).toBe(390);
  });

  it('takes a fixed amount once the minimum spend is met', () => {
    expect(discountAmount(fiveEuro, 4000)).toBe(500);
  });

  it('gives nothing below the minimum spend', () => {
    expect(discountAmount(fiveEuro, 3999)).toBe(0);
  });

  it('never exceeds the subtotal', () => {
    const big: Discount = { code: 'GIFT', kind: 'fixed', value: 5000, minSubtotalCents: 0 };
    expect(discountAmount(big, 1200)).toBe(1200);
  });

  it('gives nothing without a code', () => {
    expect(discountAmount(null, 9000)).toBe(0);
  });
});

describe('shippingRates', () => {
  it('maps countries to delivery zones', () => {
    expect(zoneFor('ie')).toBe('ireland');
    expect(zoneFor('GB')).toBe('uk');
    expect(zoneFor('DE')).toBe('europe');
    expect(zoneFor('US')).toBe('world');
  });

  it('offers standard and express within Ireland', () => {
    const rates = shippingRates('IE', 2000);
    expect(rates.map((rate) => rate.method)).toEqual(['standard', 'express']);
    expect(rates[0].amountCents).toBe(595);
  });

  it('makes standard delivery free in Ireland from 75 euro', () => {
    const rates = shippingRates('IE', 7500);
    expect(rates[0].amountCents).toBe(0);
    expect(rates[1].amountCents).toBe(995);
  });

  it('does not make delivery free outside Ireland', () => {
    expect(shippingRates('FR', 20_000)[0].amountCents).toBe(1495);
  });
});

describe('computeTotals', () => {
  it('adds shipping after taking off the discount', () => {
    expect(computeTotals([bowl, plates], tenPercent, 595)).toEqual({
      subtotalCents: 10_200,
      discountCents: 1020,
      shippingCents: 595,
      totalCents: 9775,
    });
  });
});
