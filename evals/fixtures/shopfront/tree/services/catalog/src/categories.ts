import type { Category } from '@shopfront/shared-types';
import { query, queryOne } from './db';
import { conflict } from './http';
import { slugify } from './slug';
import type { CategoryInput } from './validation';

interface CategoryRow {
  id: number;
  slug: string;
  name: string;
  position: number;
}

export interface CategoryWithCount extends Category {
  productCount: number;
}

export async function listCategories(): Promise<CategoryWithCount[]> {
  const rows = await query<CategoryRow & { product_count: number }>(
    `SELECT c.id, c.slug, c.name, c.position, count(p.id)::int AS product_count
     FROM categories c
     LEFT JOIN products p ON p.category_id = c.id AND p.active
     GROUP BY c.id
     ORDER BY c.position, c.name`,
  );
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    position: row.position,
    productCount: row.product_count,
  }));
}

export async function categoryExists(id: number): Promise<boolean> {
  const row = await queryOne<{ id: number }>('SELECT id FROM categories WHERE id = $1', [id]);
  return row !== null;
}

export async function createCategory(input: CategoryInput): Promise<Category> {
  const row = await queryOne<CategoryRow>(
    `INSERT INTO categories (slug, name, position)
     VALUES ($1, $2, $3)
     ON CONFLICT (slug) DO NOTHING
     RETURNING id, slug, name, position`,
    [slugify(input.name), input.name, input.position],
  );
  if (!row) {
    throw conflict('category_exists', `A category called ${input.name} already exists`);
  }
  return row;
}
