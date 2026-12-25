import type { StockLevel } from '@shopfront/shared-types';
import { query, queryOne } from './db';

export interface LevelRow {
  product_id: number;
  quantity: number;
  reserved: number;
  reorder_level: number;
  updated_at: Date;
}

const SELECT_LEVEL = 'SELECT product_id, quantity, reserved, reorder_level, updated_at FROM inventory_items';

export function toLevel(row: LevelRow): StockLevel {
  return {
    productId: row.product_id,
    quantity: row.quantity,
    reserved: row.reserved,
    available: Math.max(0, row.quantity - row.reserved),
    reorderLevel: row.reorder_level,
    updatedAt: row.updated_at.toISOString(),
  };
}

// A product that has never been stocked reports zero.
function untracked(productId: number): StockLevel {
  return { productId, quantity: 0, reserved: 0, available: 0, reorderLevel: 0, updatedAt: null };
}

export async function getLevel(productId: number): Promise<StockLevel> {
  const row = await queryOne<LevelRow>(`${SELECT_LEVEL} WHERE product_id = $1`, [productId]);
  return row ? toLevel(row) : untracked(productId);
}

export async function getLevels(productIds: number[]): Promise<StockLevel[]> {
  const rows = await query<LevelRow>(`${SELECT_LEVEL} WHERE product_id = ANY($1::int[])`, [productIds]);
  const byId = new Map(rows.map((row) => [row.product_id, toLevel(row)]));
  return productIds.map((id) => byId.get(id) ?? untracked(id));
}

export interface LevelPage {
  items: StockLevel[];
  total: number;
  page: number;
  pageSize: number;
}

export async function listLevels(options: { lowOnly: boolean; page: number; pageSize: number }): Promise<LevelPage> {
  const where = options.lowOnly ? 'WHERE quantity - reserved <= reorder_level' : '';
  const counted = await queryOne<{ total: number }>(`SELECT count(*)::int AS total FROM inventory_items ${where}`);
  const rows = await query<LevelRow>(
    `${SELECT_LEVEL} ${where} ORDER BY (quantity - reserved) ASC, product_id ASC LIMIT $1 OFFSET $2`,
    [options.pageSize, (options.page - 1) * options.pageSize],
  );
  return {
    items: rows.map(toLevel),
    total: counted?.total ?? 0,
    page: options.page,
    pageSize: options.pageSize,
  };
}

export async function setReorderLevel(productId: number, reorderLevel: number): Promise<StockLevel> {
  const row = await queryOne<LevelRow>(
    `INSERT INTO inventory_items (product_id, reorder_level)
     VALUES ($1, $2)
     ON CONFLICT (product_id) DO UPDATE SET reorder_level = EXCLUDED.reorder_level, updated_at = now()
     RETURNING product_id, quantity, reserved, reorder_level, updated_at`,
    [productId, reorderLevel],
  );
  return row ? toLevel(row) : untracked(productId);
}
