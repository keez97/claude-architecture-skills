import { useState } from 'react';
import { AdminGate } from '../components/AdminGate';
import { StatusMessage } from '../components/StatusMessage';
import { adminRequest, useApi } from '../hooks/useApi';
import { formatDateTime, formatMoney, formatOrderNumber, titleCase } from '../lib/format';
import type { Order, OrderStatus, OrderSummary } from '../types/order';

const STATUSES: OrderStatus[] = ['pending', 'paid', 'shipped', 'cancelled', 'refunded'];

interface DailySales {
  day: string;
  orders: number;
  revenueCents: number;
}

function OrdersAdmin() {
  const [status, setStatus] = useState<OrderStatus | ''>('paid');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const listPath = `/api/orders/admin?page=${page}${status ? `&status=${status}` : ''}`;
  const list = useApi<{ items: OrderSummary[]; pageSize: number }>(listPath);
  const detail = useApi<Order>(selectedId === null ? null : `/api/orders/admin/${selectedId}`);
  const sales = useApi<{ items: DailySales[] }>('/api/orders/admin/reports/daily?days=7');

  async function act(path: string, body?: unknown) {
    setActionError(null);
    try {
      await adminRequest<Order>(path, 'POST', body ?? {});
      list.reload();
      detail.reload();
      sales.reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'That did not work.');
    }
  }

  function ship(order: Order) {
    const trackingNumber = window.prompt(`Tracking number for ${formatOrderNumber(order.id)}`);
    if (trackingNumber) {
      void act(`/api/orders/admin/${order.id}/ship`, { trackingNumber });
    }
  }

  function cancel(order: Order) {
    const refundNote = order.status === 'paid' ? ' The customer will be refunded in full.' : '';
    if (window.confirm(`Cancel ${formatOrderNumber(order.id)}?${refundNote}`)) {
      void act(`/api/orders/admin/${order.id}/cancel`);
    }
  }

  function refund(order: Order) {
    if (window.confirm(`Refund ${formatMoney(order.totalCents)} for ${formatOrderNumber(order.id)}?`)) {
      const restock = window.confirm('Have the goods come back in a condition to sell again?');
      void act(`/api/orders/admin/${order.id}/refund`, { restock });
    }
  }

  const week = sales.data?.items ?? [];
  const order = detail.data;

  return (
    <>
      <p className="muted">
        Last 7 days: {week.reduce((sum, day) => sum + day.orders, 0)} orders,{' '}
        {formatMoney(week.reduce((sum, day) => sum + day.revenueCents, 0))}
      </p>

      <div className="admin-toolbar">
        <label>
          Status{' '}
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as OrderStatus | '');
              setPage(1);
            }}
          >
            <option value="">All</option>
            {STATUSES.map((option) => (
              <option key={option} value={option}>
                {titleCase(option)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => setPage(page - 1)} disabled={page <= 1}>
          Newer
        </button>
        <button
          type="button"
          onClick={() => setPage(page + 1)}
          disabled={!list.data || list.data.items.length < list.data.pageSize}
        >
          Older
        </button>
      </div>

      <StatusMessage loading={list.loading} error={list.error} onRetry={list.reload} />

      {list.data && (
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Order</th>
              <th scope="col">Placed</th>
              <th scope="col">Customer</th>
              <th scope="col">Items</th>
              <th scope="col">Total</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((summary) => (
              <tr key={summary.id} className={summary.id === selectedId ? 'is-selected' : undefined}>
                <td>
                  <button type="button" className="link-button" onClick={() => setSelectedId(summary.id)}>
                    {formatOrderNumber(summary.id)}
                  </button>
                </td>
                <td>{formatDateTime(summary.createdAt)}</td>
                <td>{summary.email}</td>
                <td>{summary.itemCount}</td>
                <td>{formatMoney(summary.totalCents)}</td>
                <td>{titleCase(summary.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {actionError && (
        <p className="status status-error" role="alert">
          {actionError}
        </p>
      )}

      {order && (
        <section className="admin-panel">
          <h2>
            {formatOrderNumber(order.id)} · {titleCase(order.status)}
          </h2>
          <p>
            {order.shippingAddress.name}, {order.shippingAddress.line1}, {order.shippingAddress.city},{' '}
            {order.shippingAddress.postcode}, {order.shippingAddress.country}
          </p>
          <ul>
            {order.items.map((item) => (
              <li key={item.productId}>
                {item.quantity} × {item.name} ({item.sku})
              </li>
            ))}
          </ul>
          <div className="admin-actions">
            {order.status === 'paid' && (
              <button type="button" onClick={() => ship(order)}>
                Mark as shipped
              </button>
            )}
            {(order.status === 'pending' || order.status === 'paid') && (
              <button type="button" onClick={() => cancel(order)}>
                Cancel order
              </button>
            )}
            {order.status === 'shipped' && (
              <button type="button" onClick={() => refund(order)}>
                Refund
              </button>
            )}
          </div>
        </section>
      )}
    </>
  );
}

export function AdminOrdersPage() {
  return (
    <AdminGate title="Orders">
      <OrdersAdmin />
    </AdminGate>
  );
}
