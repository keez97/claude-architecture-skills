import { fetchStockLevels } from './clients/inventory';
import { pool } from './db';
import { HttpError } from './http';
import { logger } from './logger';
import type { CartLine, PricedLine } from './types';

export interface Shortfall {
  productId: number;
  name: string;
  requested: number;
  available: number;
}

// Asks the inventory service what is available and rejects the basket if any
// line asks for more than that.
export async function checkAvailability(lines: PricedLine[]): Promise<void> {
  const levels = await fetchStockLevels(lines.map((line) => line.productId));
  const available = new Map(levels.map((level) => [level.productId, level.available]));

  const short: Shortfall[] = [];
  for (const line of lines) {
    const inStock = available.get(line.productId) ?? 0;
    if (inStock < line.quantity) {
      short.push({ productId: line.productId, name: line.name, requested: line.quantity, available: inStock });
    }
  }
  if (short.length > 0) {
    throw new HttpError(409, 'out_of_stock', 'Some items are no longer available in that quantity', short);
  }
}

// Takes the ordered quantities out of stock and logs a movement per line.
export async function takeStock(orderId: number, lines: CartLine[]): Promise<void> {
  for (const line of lines) {
    await pool.query('UPDATE inventory_items SET quantity = quantity - $1, updated_at = now() WHERE product_id = $2', [
      line.quantity,
      line.productId,
    ]);
    await pool.query(
      `INSERT INTO stock_movements (product_id, delta, reason, order_id)
       VALUES ($1, $2, 'order', $3)`,
      [line.productId, -line.quantity, orderId],
    );
  }
  await reportLowStock(lines.map((line) => line.productId));
}

// Puts the quantities back when an order is cancelled or returned.
export async function returnStock(orderId: number, lines: CartLine[]): Promise<void> {
  for (const line of lines) {
    await pool.query('UPDATE inventory_items SET quantity = quantity + $1, updated_at = now() WHERE product_id = $2', [
      line.quantity,
      line.productId,
    ]);
    await pool.query(
      `INSERT INTO stock_movements (product_id, delta, reason, order_id)
       VALUES ($1, $2, 'return', $3)`,
      [line.productId, line.quantity, orderId],
    );
  }
  logger.info('stock returned', { orderId, lines: lines.length });
}

interface LowStockRow {
  product_id: number;
  quantity: number;
  reorder_level: number;
}

// Logs every product an order has brought down to its reorder level, so the
// daily log digest shows what to reorder.
async function reportLowStock(productIds: number[]): Promise<void> {
  const result = await pool.query<LowStockRow>(
    `SELECT product_id, quantity, reorder_level
     FROM inventory_items
     WHERE product_id = ANY($1::int[]) AND quantity <= reorder_level`,
    [productIds],
  );
  for (const row of result.rows) {
    logger.warn('stock at reorder level', {
      productId: row.product_id,
      quantity: row.quantity,
      reorderLevel: row.reorder_level,
    });
  }
}
