import type { PoolClient } from 'pg';
import type { Reservation, ReservationStatus } from '@shopfront/shared-types';
import { query, withTransaction } from './db';
import { conflict, notFound } from './http';
import { logger } from './logger';
import { recordMovement } from './movements';
import type { ReservationFilter, ReservationInput } from './validation';

interface ReservationRow {
  id: number;
  product_id: number;
  quantity: number;
  status: ReservationStatus;
  held_for: string;
  expires_at: Date;
  created_at: Date;
  resolved_at: Date | null;
}

const COLUMNS = 'id, product_id, quantity, status, held_for, expires_at, created_at, resolved_at';

function toReservation(row: ReservationRow): Reservation {
  return {
    id: row.id,
    productId: row.product_id,
    quantity: row.quantity,
    status: row.status,
    heldFor: row.held_for,
    expiresAt: row.expires_at.toISOString(),
    createdAt: row.created_at.toISOString(),
    resolvedAt: row.resolved_at ? row.resolved_at.toISOString() : null,
  };
}

// Holds stock for a showroom or phone customer. The held units stay in
// quantity and are counted in reserved until the hold is committed or ends.
export async function createReservation(input: ReservationInput): Promise<Reservation> {
  const reservation = await withTransaction(async (client) => {
    const item = await client.query<{ quantity: number; reserved: number }>(
      'SELECT quantity, reserved FROM inventory_items WHERE product_id = $1 FOR UPDATE',
      [input.productId],
    );
    const available = item.rows[0] ? item.rows[0].quantity - item.rows[0].reserved : 0;
    if (available < input.quantity) {
      throw conflict('insufficient_stock', `Only ${Math.max(0, available)} available to hold`);
    }
    await client.query(
      'UPDATE inventory_items SET reserved = reserved + $2, updated_at = now() WHERE product_id = $1',
      [input.productId, input.quantity],
    );
    const inserted = await client.query<ReservationRow>(
      `INSERT INTO reservations (product_id, quantity, held_for, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(hours => $4))
       RETURNING ${COLUMNS}`,
      [input.productId, input.quantity, input.heldFor, input.holdHours],
    );
    return toReservation(inserted.rows[0]);
  });
  logger.info('reservation created', { reservationId: reservation.id, productId: reservation.productId });
  return reservation;
}

async function lockActive(client: PoolClient, id: number): Promise<ReservationRow> {
  const result = await client.query<ReservationRow>(`SELECT ${COLUMNS} FROM reservations WHERE id = $1 FOR UPDATE`, [
    id,
  ]);
  const row = result.rows[0];
  if (!row) {
    throw notFound('Reservation');
  }
  if (row.status !== 'active') {
    throw conflict('reservation_closed', `Reservation is already ${row.status}`);
  }
  return row;
}

async function close(client: PoolClient, id: number, status: ReservationStatus): Promise<Reservation> {
  const result = await client.query<ReservationRow>(
    `UPDATE reservations SET status = $2, resolved_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, status],
  );
  return toReservation(result.rows[0]);
}

// Gives the held units back to available stock.
export async function releaseReservation(id: number, status: 'released' | 'expired' = 'released'): Promise<Reservation> {
  return withTransaction(async (client) => {
    const row = await lockActive(client, id);
    await client.query(
      'UPDATE inventory_items SET reserved = reserved - $2, updated_at = now() WHERE product_id = $1',
      [row.product_id, row.quantity],
    );
    return close(client, id, status);
  });
}

// The customer took the goods: the units leave both quantity and reserved.
export async function commitReservation(id: number): Promise<Reservation> {
  return withTransaction(async (client) => {
    const row = await lockActive(client, id);
    await client.query(
      `UPDATE inventory_items
       SET quantity = quantity - $2, reserved = reserved - $2, updated_at = now()
       WHERE product_id = $1`,
      [row.product_id, row.quantity],
    );
    await recordMovement(client, {
      productId: row.product_id,
      delta: -row.quantity,
      reason: 'reservation',
      note: `Held for ${row.held_for}`,
      reservationId: row.id,
    });
    return close(client, id, 'committed');
  });
}

export async function listReservations(filter: ReservationFilter): Promise<Reservation[]> {
  const rows = await query<ReservationRow>(
    `SELECT ${COLUMNS} FROM reservations
     WHERE ($1::text IS NULL OR status = $1)
       AND ($2::int IS NULL OR product_id = $2)
     ORDER BY created_at DESC
     LIMIT 200`,
    [filter.status ?? null, filter.productId ?? null],
  );
  return rows.map(toReservation);
}

// Ends every active hold whose time has run out. Returns how many were ended.
export async function expireReservations(): Promise<number> {
  const due = await query<{ id: number }>(
    "SELECT id FROM reservations WHERE status = 'active' AND expires_at <= now() ORDER BY id",
  );
  let expired = 0;
  for (const { id } of due) {
    try {
      await releaseReservation(id, 'expired');
      expired += 1;
    } catch (err) {
      logger.warn('could not expire reservation', {
        reservationId: id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return expired;
}
