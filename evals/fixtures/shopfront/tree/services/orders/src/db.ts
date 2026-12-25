import { Pool, PoolClient, QueryResultRow } from 'pg';
import { logger } from './logger';
import type { Discount, NewOrder, Order, OrderItem, OrderStatus, OrderSummary, ShippingMethod } from './types';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

export const pool = new Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });

pool.on('error', (err) => {
  logger.error('idle database client failed', { error: err.message });
});

export async function query<T extends QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const result = await pool.query<T>(text, params);
  return result.rows;
}

export async function queryOne<T extends QueryResultRow>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function ping(): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

// Orders

interface OrderRow {
  id: number;
  email: string;
  status: OrderStatus;
  subtotal_cents: number;
  discount_cents: number;
  discount_code: string | null;
  shipping_cents: number;
  total_cents: number;
  shipping_method: ShippingMethod;
  ship_name: string;
  ship_line1: string;
  ship_line2: string | null;
  ship_city: string;
  ship_region: string | null;
  ship_postcode: string;
  ship_country: string;
  tracking_number: string | null;
  payment_reference: string | null;
  created_at: Date;
  paid_at: Date | null;
  shipped_at: Date | null;
  cancelled_at: Date | null;
}

interface ItemRow {
  product_id: number;
  sku: string;
  name: string;
  unit_price_cents: number;
  quantity: number;
}

export interface OrderSummaryRow {
  id: number;
  email: string;
  status: OrderStatus;
  total_cents: number;
  item_count: number;
  created_at: Date;
}

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null);

function toOrder(row: OrderRow, items: ItemRow[]): Order {
  return {
    id: row.id,
    email: row.email,
    status: row.status,
    items: items.map(
      (item): OrderItem => ({
        productId: item.product_id,
        sku: item.sku,
        name: item.name,
        unitPriceCents: item.unit_price_cents,
        quantity: item.quantity,
        lineTotalCents: item.unit_price_cents * item.quantity,
      }),
    ),
    subtotalCents: row.subtotal_cents,
    discountCents: row.discount_cents,
    discountCode: row.discount_code,
    shippingCents: row.shipping_cents,
    totalCents: row.total_cents,
    shippingMethod: row.shipping_method,
    shippingAddress: {
      name: row.ship_name,
      line1: row.ship_line1,
      line2: row.ship_line2,
      city: row.ship_city,
      region: row.ship_region,
      postcode: row.ship_postcode,
      country: row.ship_country.trim(),
    },
    trackingNumber: row.tracking_number,
    paymentReference: row.payment_reference,
    createdAt: row.created_at.toISOString(),
    paidAt: iso(row.paid_at),
    shippedAt: iso(row.shipped_at),
    cancelledAt: iso(row.cancelled_at),
  };
}

export function toSummary(row: OrderSummaryRow): OrderSummary {
  return {
    id: row.id,
    email: row.email,
    status: row.status,
    totalCents: row.total_cents,
    itemCount: row.item_count,
    createdAt: row.created_at.toISOString(),
  };
}

export async function getOrder(id: number): Promise<Order | null> {
  const row = await queryOne<OrderRow>('SELECT * FROM orders WHERE id = $1', [id]);
  if (!row) {
    return null;
  }
  const items = await query<ItemRow>(
    'SELECT product_id, sku, name, unit_price_cents, quantity FROM order_items WHERE order_id = $1 ORDER BY id',
    [id],
  );
  return toOrder(row, items);
}

// Inserts the order and its lines together, in the pending state.
export async function createOrder(order: NewOrder): Promise<Order> {
  const id = await withTransaction(async (client) => {
    const address = order.shippingAddress;
    const inserted = await client.query<{ id: number }>(
      `INSERT INTO orders (email, status, subtotal_cents, discount_cents, discount_code, shipping_cents, total_cents,
                           shipping_method, ship_name, ship_line1, ship_line2, ship_city, ship_region, ship_postcode,
                           ship_country)
       VALUES ($1, 'pending', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING id`,
      [
        order.email,
        order.totals.subtotalCents,
        order.totals.discountCents,
        order.discountCode,
        order.totals.shippingCents,
        order.totals.totalCents,
        order.shippingMethod,
        address.name,
        address.line1,
        address.line2,
        address.city,
        address.region,
        address.postcode,
        address.country,
      ],
    );
    const orderId = inserted.rows[0].id;
    for (const line of order.lines) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, sku, name, unit_price_cents, quantity)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [orderId, line.productId, line.sku, line.name, line.unitPriceCents, line.quantity],
      );
    }
    return orderId;
  });
  const created = await getOrder(id);
  if (!created) {
    throw new Error(`order ${id} could not be read back`);
  }
  return created;
}

export async function markPaid(id: number, paymentReference: string): Promise<Order> {
  await query(
    `UPDATE orders SET status = 'paid', payment_reference = $2, paid_at = now()
     WHERE id = $1 AND status = 'pending'`,
    [id, paymentReference],
  );
  const order = await getOrder(id);
  if (!order) {
    throw new Error(`order ${id} could not be read back`);
  }
  return order;
}

const STATUS_TIMESTAMPS: Partial<Record<OrderStatus, string>> = {
  shipped: 'shipped_at',
  cancelled: 'cancelled_at',
  refunded: 'cancelled_at',
};

// Moves an order to a new status only if it is still in the expected one.
// Returns null when another request changed it first.
export async function moveOrder(
  id: number,
  from: OrderStatus,
  to: OrderStatus,
  trackingNumber?: string,
): Promise<Order | null> {
  const stamp = STATUS_TIMESTAMPS[to];
  const updated = await query<{ id: number }>(
    `UPDATE orders
     SET status = $3, tracking_number = COALESCE($4, tracking_number)${stamp ? `, ${stamp} = now()` : ''}
     WHERE id = $1 AND status = $2
     RETURNING id`,
    [id, from, to, trackingNumber ?? null],
  );
  return updated.length > 0 ? getOrder(id) : null;
}

// Discount codes

interface DiscountRow {
  code: string;
  kind: 'percent' | 'fixed';
  value: number;
  min_subtotal_cents: number;
}

// Returns the code only while it is running and has uses left.
export async function findDiscount(code: string): Promise<Discount | null> {
  const row = await queryOne<DiscountRow>(
    `SELECT code, kind, value, min_subtotal_cents
     FROM discount_codes
     WHERE code = $1
       AND starts_at <= now()
       AND (ends_at IS NULL OR ends_at > now())
       AND (max_uses IS NULL OR used_count < max_uses)`,
    [code],
  );
  if (!row) {
    return null;
  }
  return { code: row.code, kind: row.kind, value: row.value, minSubtotalCents: row.min_subtotal_cents };
}

export async function recordDiscountUse(code: string): Promise<void> {
  await query('UPDATE discount_codes SET used_count = used_count + 1 WHERE code = $1', [code]);
}

// Reports

export interface DailySales {
  day: string;
  orders: number;
  revenueCents: number;
}

export async function dailySales(days: number): Promise<DailySales[]> {
  const rows = await query<{ day: string; orders: number; revenue_cents: number }>(
    `SELECT to_char(date_trunc('day', paid_at), 'YYYY-MM-DD') AS day,
            count(*)::int AS orders,
            sum(total_cents)::int AS revenue_cents
     FROM orders
     WHERE paid_at >= now() - make_interval(days => $1) AND status IN ('paid', 'shipped')
     GROUP BY 1
     ORDER BY 1 DESC`,
    [days],
  );
  return rows.map((row) => ({ day: row.day, orders: row.orders, revenueCents: row.revenue_cents }));
}

export interface ProductSales {
  productId: number;
  sku: string;
  name: string;
  unitsSold: number;
  revenueCents: number;
}

export async function topProducts(days: number, limit: number): Promise<ProductSales[]> {
  const rows = await query<{ product_id: number; sku: string; name: string; units: number; revenue_cents: number }>(
    `SELECT i.product_id, i.sku, max(i.name) AS name,
            sum(i.quantity)::int AS units,
            sum(i.quantity * i.unit_price_cents)::int AS revenue_cents
     FROM order_items i
     JOIN orders o ON o.id = i.order_id
     WHERE o.paid_at >= now() - make_interval(days => $1) AND o.status IN ('paid', 'shipped')
     GROUP BY i.product_id, i.sku
     ORDER BY units DESC, revenue_cents DESC
     LIMIT $2`,
    [days, limit],
  );
  return rows.map((row) => ({
    productId: row.product_id,
    sku: row.sku,
    name: row.name,
    unitsSold: row.units,
    revenueCents: row.revenue_cents,
  }));
}
