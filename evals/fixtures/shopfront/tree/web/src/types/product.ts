export interface Category {
  id: number;
  slug: string;
  name: string;
  position: number;
  productCount: number;
}

export interface Product {
  id: number;
  sku: string;
  slug: string;
  name: string;
  description: string;
  priceCents: number;
  categoryId: number;
  categorySlug: string;
  imageUrl: string | null;
  featured: boolean;
  active: boolean;
}

export type ProductSort = 'newest' | 'price_asc' | 'price_desc' | 'name';

export interface ProductPage {
  items: Product[];
  total: number;
  page: number;
  pageSize: number;
}

export interface StockLevel {
  productId: number;
  quantity: number;
  reserved: number;
  available: number;
  reorderLevel: number;
  updatedAt: string | null;
}

export interface Reservation {
  id: number;
  productId: number;
  quantity: number;
  status: 'active' | 'committed' | 'released' | 'expired';
  heldFor: string;
  expiresAt: string;
  createdAt: string;
}
