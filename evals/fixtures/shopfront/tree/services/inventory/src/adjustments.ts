import type { PoolClient } from 'pg';
import type { StockLevel } from '@shopfront/shared-types';
import { withTransaction } from './db';
import { conflict } from './http';
import { LevelRow, toLevel } from './levels';
import { logger } from './logger';
import { recordMovement } from './movements';
import type { AdjustmentInput, StocktakeInput } from './validation';

// Creates the row if the product has never been stocked, then locks it.
async function lockItem(client: PoolClient, productId: number): Promise<LevelRow> {
  await client.query('INSERT INTO inventory_items (product_id) VALUES ($1) ON CONFLICT (product_id) DO NOTHING', [
    productId,
  ]);
  const result = await client.query<LevelRow>(
    `SELECT product_id, quantity, reserved, reorder_level, updated_at
     FROM inventory_items WHERE product_id = $1 FOR UPDATE`,
    [productId],
  );
  return result.rows[0];
}

async function writeQuantity(client: PoolClient, productId: number, quantity: number): Promise<LevelRow> {
  const result = await client.query<LevelRow>(
    `UPDATE inventory_items SET quantity = $2, updated_at = now() WHERE product_id = $1
     RETURNING product_id, quantity, reserved, reorder_level, updated_at`,
    [productId, quantity],
  );
  return result.rows[0];
}

export async function adjustStock(input: AdjustmentInput): Promise<StockLevel> {
  const level = await withTransaction(async (client) => {
    const item = await lockItem(client, input.productId);
    const next = item.quantity + input.delta;
    if (next < 0) {
      throw conflict('insufficient_stock', `Only ${item.quantity} in stock`);
    }
    if (next < item.reserved) {
      throw conflict('stock_reserved', `${item.reserved} units are held for customers`);
    }
    const updated = await writeQuantity(client, input.productId, next);
    await recordMovement(client, {
      productId: input.productId,
      delta: input.delta,
      reason: input.reason,
      note: input.note,
    });
    return toLevel(updated);
  });
  logger.info('stock adjusted', { productId: input.productId, delta: input.delta, reason: input.reason });
  return level;
}

// Sets the level to what was counted on the shelf and logs the difference.
export async function recordStocktake(input: StocktakeInput): Promise<StockLevel> {
  return withTransaction(async (client) => {
    const item = await lockItem(client, input.productId);
    if (input.counted < item.reserved) {
      throw conflict('stock_reserved', `${item.reserved} units are held for customers`);
    }
    const delta = input.counted - item.quantity;
    if (delta === 0) {
      return toLevel(item);
    }
    const updated = await writeQuantity(client, input.productId, input.counted);
    await recordMovement(client, {
      productId: input.productId,
      delta,
      reason: 'adjustment',
      note: input.note ?? 'Stocktake',
    });
    return toLevel(updated);
  });
}
