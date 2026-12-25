import type { PoolClient } from 'pg';
import type { StockMovement, StockMovementReason } from '@shopfront/shared-types';
import { query } from './db';

interface MovementRow {
  id: number;
  product_id: number;
  delta: number;
  reason: StockMovementReason;
  note: string | null;
  order_id: number | null;
  reservation_id: number | null;
  created_at: Date;
}

export interface NewMovement {
  productId: number;
  delta: number;
  reason: StockMovementReason;
  note?: string | null;
  reservationId?: number | null;
}

// Written on the caller's transaction so the log and the level change together.
export async function recordMovement(client: PoolClient, movement: NewMovement): Promise<void> {
  await client.query(
    `INSERT INTO stock_movements (product_id, delta, reason, note, reservation_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [movement.productId, movement.delta, movement.reason, movement.note ?? null, movement.reservationId ?? null],
  );
}

export async function listMovements(options: { productId?: number; limit: number }): Promise<StockMovement[]> {
  const rows = await query<MovementRow>(
    `SELECT id, product_id, delta, reason, note, order_id, reservation_id, created_at
     FROM stock_movements
     WHERE ($1::int IS NULL OR product_id = $1)
     ORDER BY created_at DESC, id DESC
     LIMIT $2`,
    [options.productId ?? null, options.limit],
  );
  return rows.map((row) => ({
    id: row.id,
    productId: row.product_id,
    delta: row.delta,
    reason: row.reason,
    note: row.note,
    orderId: row.order_id,
    reservationId: row.reservation_id,
    createdAt: row.created_at.toISOString(),
  }));
}
