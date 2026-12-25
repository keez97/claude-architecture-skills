import type { Product, ProductPage, ProductSort } from '@shopfront/shared-types';
import { query, queryOne } from './db';
import { likePattern, looksLikeSku, searchTerms } from './search';
import type { ProductInput, ProductPatch } from './validation';

interface ProductRow {
  id: number;
  sku: string;
  slug: string;
  name: string;
  description: string;
  price_cents: number;
  category_id: number;
  category_slug: string;
  image_url: string | null;
  featured: boolean;
  active: boolean;
  created_at: Date;
  updated_at: Date;
}

const SELECT_PRODUCT = `
  SELECT p.id, p.sku, p.slug, p.name, p.description, p.price_cents, p.category_id,
         c.slug AS category_slug, p.image_url, p.featured, p.active, p.created_at, p.updated_at
  FROM products p
  JOIN categories c ON c.id = p.category_id`;

const ORDER_BY: Record<ProductSort, string> = {
  newest: 'p.created_at DESC, p.id DESC',
  price_asc: 'p.price_cents ASC, p.id ASC',
  price_desc: 'p.price_cents DESC, p.id DESC',
  name: 'p.name ASC, p.id ASC',
};

function toProduct(row: ProductRow): Product {
  return {
    id: row.id,
    sku: row.sku,
    slug: row.slug,
    name: row.name,
    description: row.description,
    priceCents: row.price_cents,
    categoryId: row.category_id,
    categorySlug: row.category_slug,
    imageUrl: row.image_url,
    featured: row.featured,
    active: row.active,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export interface ListOptions {
  categorySlug?: string;
  page: number;
  pageSize: number;
  sort: ProductSort;
  includeInactive?: boolean;
}

export async function listProducts(options: ListOptions): Promise<ProductPage> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (!options.includeInactive) {
    conditions.push('p.active');
  }
  if (options.categorySlug) {
    params.push(options.categorySlug);
    conditions.push(`c.slug = $${params.length}`);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const counted = await queryOne<{ total: number }>(
    `SELECT count(*)::int AS total FROM products p JOIN categories c ON c.id = p.category_id ${where}`,
    params,
  );
  const rows = await query<ProductRow>(
    `${SELECT_PRODUCT} ${where}
     ORDER BY ${ORDER_BY[options.sort]}
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, options.pageSize, (options.page - 1) * options.pageSize],
  );
  return {
    items: rows.map(toProduct),
    total: counted?.total ?? 0,
    page: options.page,
    pageSize: options.pageSize,
  };
}

export async function listFeatured(limit: number): Promise<Product[]> {
  const rows = await query<ProductRow>(
    `${SELECT_PRODUCT} WHERE p.active AND p.featured ORDER BY p.updated_at DESC LIMIT $1`,
    [limit],
  );
  return rows.map(toProduct);
}

export async function getProductBySlug(slug: string): Promise<Product | null> {
  const row = await queryOne<ProductRow>(`${SELECT_PRODUCT} WHERE p.slug = $1 AND p.active`, [slug]);
  return row ? toProduct(row) : null;
}

export async function getProductById(id: number): Promise<Product | null> {
  const row = await queryOne<ProductRow>(`${SELECT_PRODUCT} WHERE p.id = $1`, [id]);
  return row ? toProduct(row) : null;
}

export async function getProductsByIds(ids: number[]): Promise<Product[]> {
  const rows = await query<ProductRow>(`${SELECT_PRODUCT} WHERE p.id = ANY($1::int[]) ORDER BY p.id`, [ids]);
  return rows.map(toProduct);
}

export async function searchProducts(input: string, limit: number): Promise<Product[]> {
  if (looksLikeSku(input)) {
    const rows = await query<ProductRow>(`${SELECT_PRODUCT} WHERE p.active AND p.sku = $1`, [
      input.trim().toUpperCase(),
    ]);
    if (rows.length > 0) {
      return rows.map(toProduct);
    }
  }
  const terms = searchTerms(input);
  if (terms.length === 0) {
    return [];
  }
  // Every term has to appear in the name or the description.
  const params: unknown[] = terms.map(likePattern);
  const conditions = terms.map((_, index) => `(p.name ILIKE $${index + 1} OR p.description ILIKE $${index + 1})`);
  params.push(likePattern(terms[0]), limit);
  const rows = await query<ProductRow>(
    `${SELECT_PRODUCT}
     WHERE p.active AND ${conditions.join(' AND ')}
     ORDER BY (p.name ILIKE $${terms.length + 1}) DESC, p.name ASC
     LIMIT $${terms.length + 2}`,
    params,
  );
  return rows.map(toProduct);
}

export async function slugTaken(slug: string): Promise<boolean> {
  const row = await queryOne<{ id: number }>('SELECT id FROM products WHERE slug = $1', [slug]);
  return row !== null;
}

export async function skuTaken(sku: string, exceptId?: number): Promise<boolean> {
  const row = await queryOne<{ id: number }>('SELECT id FROM products WHERE sku = $1 AND id <> $2', [
    sku,
    exceptId ?? 0,
  ]);
  return row !== null;
}

export async function createProduct(input: ProductInput, slug: string): Promise<Product> {
  const inserted = await queryOne<{ id: number }>(
    `INSERT INTO products (sku, slug, name, description, price_cents, category_id, image_url, featured, active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      input.sku,
      slug,
      input.name,
      input.description,
      input.priceCents,
      input.categoryId,
      input.imageUrl,
      input.featured,
      input.active,
    ],
  );
  const product = inserted ? await getProductById(inserted.id) : null;
  if (!product) {
    throw new Error('product was not created');
  }
  return product;
}

const PATCH_COLUMNS: Record<keyof ProductPatch, string> = {
  sku: 'sku',
  name: 'name',
  description: 'description',
  priceCents: 'price_cents',
  categoryId: 'category_id',
  imageUrl: 'image_url',
  featured: 'featured',
  active: 'active',
};

export async function updateProduct(id: number, patch: ProductPatch): Promise<Product | null> {
  const assignments: string[] = [];
  const params: unknown[] = [];
  for (const key of Object.keys(PATCH_COLUMNS) as (keyof ProductPatch)[]) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      assignments.push(`${PATCH_COLUMNS[key]} = $${params.length}`);
    }
  }
  params.push(id);
  await query(
    `UPDATE products SET ${assignments.join(', ')}, updated_at = now() WHERE id = $${params.length}`,
    params,
  );
  return getProductById(id);
}
