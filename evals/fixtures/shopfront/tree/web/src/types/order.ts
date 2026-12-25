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
