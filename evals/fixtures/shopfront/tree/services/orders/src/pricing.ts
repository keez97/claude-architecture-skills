import type { Discount, PricedLine, ShippingRate, Totals } from './types';

export function lineTotal(line: PricedLine): number {
  return line.unitPriceCents * line.quantity;
}

export function subtotal(lines: PricedLine[]): number {
  return lines.reduce((sum, line) => sum + lineTotal(line), 0);
}

// Prices include VAT, so a discount comes straight off the subtotal. It can
// never be more than the subtotal itself.
export function discountAmount(discount: Discount | null, subtotalCents: number): number {
  if (!discount || subtotalCents < discount.minSubtotalCents) {
    return 0;
  }
  const amount = discount.kind === 'percent' ? Math.round((subtotalCents * discount.value) / 100) : discount.value;
  return Math.min(amount, subtotalCents);
}

type Zone = 'ireland' | 'uk' | 'europe' | 'world';

const EUROPE = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IT', 'LV', 'LT', 'LU', 'MT',
  'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'NO', 'CH', 'IS',
]);

export function zoneFor(country: string): Zone {
  const code = country.toUpperCase();
  if (code === 'IE') {
    return 'ireland';
  }
  if (code === 'GB') {
    return 'uk';
  }
  return EUROPE.has(code) ? 'europe' : 'world';
}

// Standard delivery within Ireland is free once the basket reaches this amount.
export const FREE_SHIPPING_FROM_CENTS = 7500;

const RATES: Record<Zone, ShippingRate[]> = {
  ireland: [
    { method: 'standard', label: 'Standard delivery', amountCents: 595, estimatedDays: '2-3' },
    { method: 'express', label: 'Next working day', amountCents: 995, estimatedDays: '1' },
  ],
  uk: [
    { method: 'standard', label: 'Standard delivery', amountCents: 995, estimatedDays: '3-5' },
    { method: 'express', label: 'Express courier', amountCents: 1895, estimatedDays: '1-2' },
  ],
  europe: [{ method: 'standard', label: 'European delivery', amountCents: 1495, estimatedDays: '4-7' }],
  world: [{ method: 'standard', label: 'International delivery', amountCents: 2995, estimatedDays: '7-14' }],
};

export function shippingRates(country: string, goodsCents: number): ShippingRate[] {
  const zone = zoneFor(country);
  return RATES[zone].map((rate) => {
    if (zone === 'ireland' && rate.method === 'standard' && goodsCents >= FREE_SHIPPING_FROM_CENTS) {
      return { ...rate, label: 'Free standard delivery', amountCents: 0 };
    }
    return { ...rate };
  });
}

export function computeTotals(lines: PricedLine[], discount: Discount | null, shippingCents: number): Totals {
  const subtotalCents = subtotal(lines);
  const discountCents = discountAmount(discount, subtotalCents);
  return {
    subtotalCents,
    discountCents,
    shippingCents,
    totalCents: subtotalCents - discountCents + shippingCents,
  };
}
