import { FormEvent, useMemo, useState } from 'react';
import { AdminGate } from '../components/AdminGate';
import { StatusMessage } from '../components/StatusMessage';
import { adminDownload, adminRequest, useApi } from '../hooks/useApi';
import { formatDateTime } from '../lib/format';
import type { Product, Reservation, StockLevel } from '../types/product';

const REASONS = [
  { value: 'restock', label: 'Delivery from supplier' },
  { value: 'adjustment', label: 'Count correction' },
  { value: 'return', label: 'Customer return' },
  { value: 'damage', label: 'Damaged or written off' },
];

function StockAdmin() {
  const [lowOnly, setLowOnly] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [productId, setProductId] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('restock');
  const [heldFor, setHeldFor] = useState('');

  const levels = useApi<{ items: StockLevel[] }>(`/api/inventory/admin/levels?pageSize=200&low=${lowOnly}`);
  const holds = useApi<{ items: Reservation[] }>('/api/inventory/reservations?status=active');

  const ids = useMemo(() => (levels.data ? levels.data.items.map((level) => level.productId) : []), [levels.data]);
  const products = useApi<{ items: Product[] }>(ids.length > 0 ? '/api/catalog/products/lookup' : null, {
    method: 'POST',
    body: { ids: ids.slice(0, 100) },
  });
  const names = useMemo(() => {
    const map = new Map<number, string>();
    for (const product of products.data?.items ?? []) {
      map.set(product.id, `${product.name} (${product.sku})`);
    }
    return map;
  }, [products.data]);
  const nameOf = (id: number) => names.get(id) ?? `Product ${id}`;

  async function run(action: () => Promise<unknown>, done: string) {
    setMessage(null);
    try {
      await action();
      setMessage(done);
      levels.reload();
      holds.reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'That did not work.');
    }
  }

  function adjust(event: FormEvent) {
    event.preventDefault();
    const id = Number(productId);
    const units = Number(amount);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(units) || units <= 0) {
      setMessage('Enter a product id and a whole number of units.');
      return;
    }
    const delta = reason === 'damage' ? -units : units;
    void run(
      () => adminRequest('/api/inventory/admin/adjustments', 'POST', { productId: id, delta, reason }),
      `Stock updated for ${nameOf(id)}.`,
    );
    setAmount('');
  }

  function hold(event: FormEvent) {
    event.preventDefault();
    const id = Number(productId);
    const units = Number(amount);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(units) || units <= 0 || heldFor.trim().length < 2) {
      setMessage('Enter a product id, a quantity and who the hold is for.');
      return;
    }
    void run(
      () => adminRequest('/api/inventory/reservations', 'POST', { productId: id, quantity: units, heldFor }),
      `${units} held for ${heldFor}.`,
    );
    setHeldFor('');
  }

  return (
    <>
      <form className="admin-form" onSubmit={adjust}>
        <label>
          Product id <input value={productId} inputMode="numeric" onChange={(event) => setProductId(event.target.value)} />
        </label>
        <label>
          Units <input value={amount} inputMode="numeric" onChange={(event) => setAmount(event.target.value)} />
        </label>
        <label>
          Reason{' '}
          <select value={reason} onChange={(event) => setReason(event.target.value)}>
            {REASONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit">Record</button>
        <label>
          Hold for <input value={heldFor} placeholder="Customer name" onChange={(event) => setHeldFor(event.target.value)} />
        </label>
        <button type="button" onClick={hold}>
          Hold stock
        </button>
      </form>
      {message && <p role="status">{message}</p>}

      <div className="admin-toolbar">
        <label>
          <input type="checkbox" checked={lowOnly} onChange={(event) => setLowOnly(event.target.checked)} /> Only show
          products at or below their reorder level
        </label>
        <button
          type="button"
          className="link-button"
          onClick={() =>
            void run(() => adminDownload('/api/inventory/admin/export.csv', 'stock-levels.csv'), 'Stock list downloaded.')
          }
        >
          Download CSV
        </button>
      </div>

      <StatusMessage loading={levels.loading} error={levels.error} onRetry={levels.reload} />
      {levels.data && (
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Id</th>
              <th scope="col">Product</th>
              <th scope="col">On shelf</th>
              <th scope="col">Held</th>
              <th scope="col">Available</th>
              <th scope="col">Reorder at</th>
            </tr>
          </thead>
          <tbody>
            {levels.data.items.map((level) => (
              <tr key={level.productId} className={level.available <= level.reorderLevel ? 'is-low' : undefined}>
                <td>{level.productId}</td>
                <td>{nameOf(level.productId)}</td>
                <td>{level.quantity}</td>
                <td>{level.reserved}</td>
                <td>{level.available}</td>
                <td>{level.reorderLevel}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>Stock on hold</h2>
      <StatusMessage loading={holds.loading} error={holds.error} onRetry={holds.reload} />
      {holds.data && holds.data.items.length === 0 && <p className="muted">Nothing is on hold.</p>}
      {holds.data && holds.data.items.length > 0 && (
        <ul className="admin-holds">
          {holds.data.items.map((item) => (
            <li key={item.id}>
              {item.quantity} × {nameOf(item.productId)} for {item.heldFor}, until {formatDateTime(item.expiresAt)}{' '}
              <button
                type="button"
                onClick={() => void run(() => adminRequest(`/api/inventory/reservations/${item.id}/commit`, 'POST'), 'Marked as collected.')}
              >
                Collected
              </button>{' '}
              <button
                type="button"
                onClick={() => void run(() => adminRequest(`/api/inventory/reservations/${item.id}/release`, 'POST'), 'Hold released.')}
              >
                Release
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function AdminStockPage() {
  return (
    <AdminGate title="Stock">
      <StockAdmin />
    </AdminGate>
  );
}
