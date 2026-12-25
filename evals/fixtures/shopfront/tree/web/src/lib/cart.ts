import type { CartLine } from '../store/shopStore';
import type { Product } from '../types/product';

export interface CartRow {
  productId: number;
  name: string;
  slug: string;
  imageUrl: string | null;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
  // Units available, when known.
  available: number | null;
}

// Joins the basket with the product details held in the store.
export function cartRows(
  cart: CartLine[],
  products: Record<number, Product>,
  stock: Record<number, number>,
): CartRow[] {
  const rows: CartRow[] = [];
  for (const line of cart) {
    const product = products[line.productId];
    if (!product) {
      continue;
    }
    rows.push({
      productId: product.id,
      name: product.name,
      slug: product.slug,
      imageUrl: product.imageUrl,
      unitPriceCents: product.priceCents,
      quantity: line.quantity,
      lineTotalCents: product.priceCents * line.quantity,
      available: stock[product.id] ?? null,
    });
  }
  return rows;
}

export function cartSubtotal(rows: CartRow[]): number {
  return rows.reduce((sum, row) => sum + row.lineTotalCents, 0);
}

export function cartCount(cart: CartLine[]): number {
  return cart.reduce((sum, line) => sum + line.quantity, 0);
}

export function orderTotal(subtotalCents: number, discountCents: number, shippingCents: number): number {
  return Math.max(0, subtotalCents - discountCents) + shippingCents;
}
