import { HttpError } from '../http';

const baseUrl = process.env.INVENTORY_URL ?? 'http://localhost:4003';

export interface StockLevel {
  productId: number;
  quantity: number;
  reserved: number;
  available: number;
}

export async function fetchStockLevels(productIds: number[]): Promise<StockLevel[]> {
  const response = await fetch(`${baseUrl}/api/inventory/stock?ids=${productIds.join(',')}`);
  if (!response.ok) {
    throw new HttpError(502, 'inventory_unavailable', `Inventory service responded with ${response.status}`);
  }
  const body = (await response.json()) as { items: StockLevel[] };
  return body.items;
}
