// Catalog

export interface Category {
  id: number;
  slug: string;
  name: string;
  position: number;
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
  createdAt: string;
  updatedAt: string;
}

export type ProductSort = 'newest' | 'price_asc' | 'price_desc' | 'name';

export interface ProductPage {
  items: Product[];
  total: number;
  page: number;
  pageSize: number;
}

// Inventory

export interface StockLevel {
  productId: number;
  quantity: number;
  reserved: number;
  available: number;
  reorderLevel: number;
  updatedAt: string | null;
}

export type StockMovementReason = 'order' | 'restock' | 'adjustment' | 'return' | 'damage' | 'reservation';

export interface StockMovement {
  id: number;
  productId: number;
  delta: number;
  reason: StockMovementReason;
  note: string | null;
  orderId: number | null;
  reservationId: number | null;
  createdAt: string;
}

export type ReservationStatus = 'active' | 'committed' | 'released' | 'expired';

export interface Reservation {
  id: number;
  productId: number;
  quantity: number;
  status: ReservationStatus;
  heldFor: string;
  expiresAt: string;
  createdAt: string;
  resolvedAt: string | null;
}

// Orders

export type OrderStatus = 'pending' | 'paid' | 'shipped' | 'cancelled' | 'refunded';

export type ShippingMethod = 'standard' | 'express';

export interface Address {
  name: string;
  line1: string;
  line2: string | null;
  city: string;
  region: string | null;
  postcode: string;
  country: string;
}

export interface OrderItem {
  productId: number;
  sku: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

export interface Order {
  id: number;
  email: string;
  status: OrderStatus;
  items: OrderItem[];
  subtotalCents: number;
  discountCents: number;
  discountCode: string | null;
  shippingCents: number;
  totalCents: number;
  shippingMethod: ShippingMethod;
  shippingAddress: Address;
  trackingNumber: string | null;
  paymentReference: string | null;
  createdAt: string;
  paidAt: string | null;
  shippedAt: string | null;
  cancelledAt: string | null;
}

export interface OrderSummary {
  id: number;
  email: string;
  status: OrderStatus;
  totalCents: number;
  itemCount: number;
  createdAt: string;
}

export interface ShippingRate {
  method: ShippingMethod;
  label: string;
  amountCents: number;
  estimatedDays: string;
}

// Errors, as returned by every service

export interface ApiError {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
