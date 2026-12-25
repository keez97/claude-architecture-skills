import { describe, expect, it } from 'vitest';
import type { Product } from '../types/product';
import { cartCount, cartRows, cartSubtotal, orderTotal } from './cart';

function product(id: number, name: string, priceCents: number): Product {
  return {
    id,
    sku: `KIT-${String(id).padStart(4, '0')}`,
    slug: name.toLowerCase().replace(/\s+/g, '-'),
    name,
    description: '',
    priceCents,
    categoryId: 1,
    categorySlug: 'kitchen',
    imageUrl: null,
    featured: false,
    active: true,
  };
}

const products = { 1: product(1, 'Mixing Bowl', 3800), 2: product(2, 'Spoon Set', 1850) };

describe('cartRows', () => {
  it('builds a row per basket line with its line total', () => {
    const rows = cartRows([{ productId: 1, quantity: 2 }], products, { 1: 5 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'Mixing Bowl', quantity: 2, lineTotalCents: 7600, available: 5 });
  });

  it('skips lines for products it has no details for', () => {
    expect(cartRows([{ productId: 9, quantity: 1 }], products, {})).toEqual([]);
  });

  it('reports unknown stock as null', () => {
    expect(cartRows([{ productId: 2, quantity: 1 }], products, {})[0].available).toBeNull();
  });
});

describe('totals', () => {
  const rows = cartRows(
    [
      { productId: 1, quantity: 2 },
      { productId: 2, quantity: 1 },
    ],
    products,
    {},
  );

  it('adds up line totals', () => {
    expect(cartSubtotal(rows)).toBe(9450);
  });

  it('counts units, not lines', () => {
    expect(cartCount([{ productId: 1, quantity: 2 }, { productId: 2, quantity: 1 }])).toBe(3);
  });

  it('takes off the discount and adds delivery', () => {
    expect(orderTotal(9450, 945, 0)).toBe(8505);
    expect(orderTotal(2000, 0, 595)).toBe(2595);
  });
});
