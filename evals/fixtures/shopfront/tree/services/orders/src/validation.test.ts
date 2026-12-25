import { describe, expect, it } from 'vitest';
import { checkoutSchema, shippingQuerySchema } from './validation';

const valid = {
  email: 'Aoife.Byrne@Example.com ',
  items: [{ productId: 6, quantity: 2 }],
  shippingAddress: {
    name: 'Aoife Byrne',
    line1: '14 Quay Street',
    city: 'Galway',
    region: 'Galway',
    postcode: 'H91 X2Y3',
    country: 'ie',
  },
  discountCode: 'welcome10',
  paymentToken: 'sandbox-token-12345',
};

describe('checkoutSchema', () => {
  it('normalises email, country and discount code', () => {
    const parsed = checkoutSchema.parse(valid);
    expect(parsed.email).toBe('aoife.byrne@example.com');
    expect(parsed.shippingAddress.country).toBe('IE');
    expect(parsed.discountCode).toBe('WELCOME10');
  });

  it('defaults to standard delivery and a null second address line', () => {
    const parsed = checkoutSchema.parse(valid);
    expect(parsed.shippingMethod).toBe('standard');
    expect(parsed.shippingAddress.line2).toBeNull();
  });

  it('rejects an empty basket', () => {
    expect(checkoutSchema.safeParse({ ...valid, items: [] }).success).toBe(false);
  });

  it('rejects a quantity of zero', () => {
    const result = checkoutSchema.safeParse({ ...valid, items: [{ productId: 6, quantity: 0 }] });
    expect(result.success).toBe(false);
  });
});

describe('shippingQuerySchema', () => {
  it('reads the subtotal from the query string', () => {
    expect(shippingQuerySchema.parse({ country: 'gb', subtotalCents: '4200' })).toEqual({
      country: 'GB',
      subtotalCents: 4200,
    });
  });
});
