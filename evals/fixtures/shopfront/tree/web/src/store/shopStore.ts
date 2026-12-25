import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Product, StockLevel } from '../types/product';

export interface CartLine {
  productId: number;
  quantity: number;
}

interface ShopState {
  // Products and stock levels the customer has seen, by product id.
  products: Record<number, Product>;
  stock: Record<number, number>;
  cart: CartLine[];

  rememberProducts: (products: Product[]) => void;
  rememberStock: (levels: StockLevel[]) => void;
  addToCart: (product: Product, quantity: number) => void;
  setQuantity: (productId: number, quantity: number) => void;
  removeFromCart: (productId: number) => void;
  clearCart: () => void;
}

export const MAX_PER_LINE = 50;

const clamp = (quantity: number) => Math.max(1, Math.min(MAX_PER_LINE, Math.floor(quantity)));

// Kept in localStorage so the basket is still there when the customer comes back.
export const useShopStore = create<ShopState>()(
  persist(
    (set) => ({
      products: {},
      stock: {},
      cart: [],

      rememberProducts: (products) =>
        set((state) => {
          const next = { ...state.products };
          for (const product of products) {
            next[product.id] = product;
          }
          return { products: next };
        }),

      rememberStock: (levels) =>
        set((state) => {
          const next = { ...state.stock };
          for (const level of levels) {
            next[level.productId] = level.available;
          }
          return { stock: next };
        }),

      addToCart: (product, quantity) =>
        set((state) => {
          const existing = state.cart.find((line) => line.productId === product.id);
          const cart = existing
            ? state.cart.map((line) =>
                line.productId === product.id ? { ...line, quantity: clamp(line.quantity + quantity) } : line,
              )
            : [...state.cart, { productId: product.id, quantity: clamp(quantity) }];
          return { cart, products: { ...state.products, [product.id]: product } };
        }),

      setQuantity: (productId, quantity) =>
        set((state) => ({
          cart: state.cart.map((line) => (line.productId === productId ? { ...line, quantity: clamp(quantity) } : line)),
        })),

      removeFromCart: (productId) =>
        set((state) => ({ cart: state.cart.filter((line) => line.productId !== productId) })),

      clearCart: () => set({ cart: [] }),
    }),
    { name: 'shopfront', version: 2 },
  ),
);
