import { HttpError } from '../http';

const baseUrl = process.env.CATALOG_URL ?? 'http://localhost:4001';

export interface CatalogProduct {
  id: number;
  sku: string;
  name: string;
  priceCents: number;
  active: boolean;
}

// Current name, SKU and price for each product id, straight from the catalog.
export async function fetchProducts(ids: number[]): Promise<CatalogProduct[]> {
  const response = await fetch(`${baseUrl}/api/catalog/products/lookup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
  if (!response.ok) {
    throw new HttpError(502, 'catalog_unavailable', `Catalog service responded with ${response.status}`);
  }
  const body = (await response.json()) as { items: CatalogProduct[] };
  return body.items;
}
