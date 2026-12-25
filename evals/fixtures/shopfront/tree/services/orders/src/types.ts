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

// What the customer sends: a product and how many.
export interface CartLine {
  productId: number;
  quantity: number;
}

// A cart line with the name and price the catalog gave us at checkout.
export interface PricedLine extends CartLine {
  sku: string;
  name: string;
  unitPriceCents: number;
}

export interface Discount {
  code: string;
  kind: 'percent' | 'fixed';
  value: number;
  minSubtotalCents: number;
}

export interface Totals {
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  totalCents: number;
}

export interface NewOrder {
  email: string;
  lines: PricedLine[];
  totals: Totals;
  discountCode: string | null;
  shippingMethod: ShippingMethod;
  shippingAddress: Address;
}

const NEXT_STATUSES: Record<OrderStatus, OrderStatus[]> = {
  pending: ['paid', 'cancelled'],
  paid: ['shipped', 'cancelled'],
  shipped: ['refunded'],
  cancelled: [],
  refunded: [],
};

export function canMove(from: OrderStatus, to: OrderStatus): boolean {
  return NEXT_STATUSES[from].includes(to);
}
