import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { StatusMessage } from '../components/StatusMessage';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatMoney, formatOrderNumber, plural } from '../lib/format';
import { paths } from '../lib/paths';
import type { Order } from '../types/order';

export function OrderConfirmationPage() {
  const { orderId } = useParams();
  const [params] = useSearchParams();
  const email = params.get('email') ?? '';
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);
  useDocumentTitle('Thank you');

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/orders/${orderId}?email=${encodeURIComponent(email)}`)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Order request failed with status ${response.status}`);
        }
        return response.json() as Promise<Order>;
      })
      .then((loaded) => {
        if (!cancelled) {
          setOrder(loaded);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('Your order went through, but we could not load its details. Check your email for the receipt.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [orderId, email]);

  if (!order) {
    return <StatusMessage loading={!error} error={error} />;
  }

  const units = order.items.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <section className="narrow">
      <h1>Thank you for your order</h1>
      <p>
        Order <strong>{formatOrderNumber(order.id)}</strong> is confirmed. We have sent a receipt to{' '}
        <strong>{order.email}</strong>.
      </p>
      <p>
        {plural(units, 'item')}, {formatMoney(order.totalCents)} paid. Delivery to {order.shippingAddress.name},{' '}
        {order.shippingAddress.city}.
      </p>
      <p>
        <Link to={paths.order(order.id, order.email)}>View your order</Link> or{' '}
        <Link to={paths.products()}>keep browsing</Link>.
      </p>
    </section>
  );
}
