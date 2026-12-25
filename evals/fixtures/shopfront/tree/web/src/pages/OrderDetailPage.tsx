import { FormEvent, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { OrderSummary } from '../components/OrderSummary';
import { Price } from '../components/Price';
import { StatusMessage } from '../components/StatusMessage';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { countryName } from '../lib/countries';
import { formatDate, formatOrderNumber, parseOrderNumber, titleCase } from '../lib/format';
import { paths } from '../lib/paths';
import type { Order } from '../types/order';

// Shown at /track-order, and at /orders/:id when the link has no email on it.
function LookupForm({ initialNumber }: { initialNumber: string }) {
  const navigate = useNavigate();
  const [number, setNumber] = useState(initialNumber);
  const [email, setEmail] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const id = parseOrderNumber(number);
    if (id === null || !email.includes('@')) {
      setProblem('Enter your order number and the email address you ordered with.');
      return;
    }
    navigate(paths.order(id, email.trim()));
  }

  return (
    <form className="narrow" onSubmit={submit}>
      <h1>Track an order</h1>
      <label className="field">
        <span>Order number</span>
        <input value={number} placeholder="TK-000123" onChange={(event) => setNumber(event.target.value)} />
      </label>
      <label className="field">
        <span>Email address</span>
        <input type="email" value={email} autoComplete="email" onChange={(event) => setEmail(event.target.value)} />
      </label>
      {problem && <p className="field-error">{problem}</p>}
      <button type="submit" className="button">
        Find my order
      </button>
    </form>
  );
}

export function OrderDetailPage() {
  const { orderId } = useParams();
  const [params] = useSearchParams();
  const email = params.get('email');
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDocumentTitle(order ? `Order ${formatOrderNumber(order.id)}` : 'Track an order');

  useEffect(() => {
    if (!orderId || !email) {
      setOrder(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/orders/${orderId}?email=${encodeURIComponent(email)}`)
      .then((response) => {
        if (response.status === 404) {
          throw new Error('We could not find an order with that number and email address.');
        }
        if (!response.ok) {
          throw new Error('We could not load your order just now.');
        }
        return response.json() as Promise<Order>;
      })
      .then((loaded) => {
        if (!cancelled) {
          setOrder(loaded);
          setLoading(false);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) {
          setError(err.message);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [orderId, email]);

  if (!orderId || !email) {
    return <LookupForm initialNumber={orderId ? formatOrderNumber(Number(orderId)) : ''} />;
  }
  if (loading || error || !order) {
    return <StatusMessage loading={loading} error={error} />;
  }

  const address = order.shippingAddress;

  return (
    <section className="order-detail">
      <h1>Order {formatOrderNumber(order.id)}</h1>
      <p className="muted">
        Placed on {formatDate(order.createdAt)}. Status: <strong>{titleCase(order.status)}</strong>
      </p>
      {order.trackingNumber && (
        <p>
          Dispatched{order.shippedAt ? ` on ${formatDate(order.shippedAt)}` : ''}. Tracking number{' '}
          <strong>{order.trackingNumber}</strong>.
        </p>
      )}

      <table className="order-items">
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col">Price</th>
            <th scope="col">Quantity</th>
            <th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((item) => (
            <tr key={item.productId}>
              <td>{item.name}</td>
              <td>
                <Price cents={item.unitPriceCents} />
              </td>
              <td>{item.quantity}</td>
              <td>
                <Price cents={item.lineTotalCents} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <OrderSummary
        subtotalCents={order.subtotalCents}
        shippingCents={order.shippingCents}
        totalCents={order.totalCents}
        totalLabel={order.paidAt ? 'Total paid' : 'Total'}
      />

      <h2>Delivery address</h2>
      <address>
        {address.name}
        <br />
        {address.line1}
        <br />
        {address.line2 && (
          <>
            {address.line2}
            <br />
          </>
        )}
        {address.city}
        {address.region ? `, ${address.region}` : ''}
        <br />
        {address.postcode}
        <br />
        {countryName(address.country)}
      </address>
    </section>
  );
}
