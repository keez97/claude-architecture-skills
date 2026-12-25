import { useMemo } from 'react';
import { CartRow, cartCount, cartRows, cartSubtotal } from '../lib/cart';
import { useShopStore } from '../store/shopStore';

interface CartTotals {
  rows: CartRow[];
  count: number;
  subtotalCents: number;
}

// The basket as rows with names, prices and line totals, plus the subtotal.
export function useCartTotals(): CartTotals {
  const cart = useShopStore((state) => state.cart);
  const products = useShopStore((state) => state.products);
  const stock = useShopStore((state) => state.stock);

  return useMemo(() => {
    const rows = cartRows(cart, products, stock);
    return { rows, count: cartCount(cart), subtotalCents: cartSubtotal(rows) };
  }, [cart, products, stock]);
}
