import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CartLineRow } from '../components/CartLineRow';
import { OrderSummary } from '../components/OrderSummary';
import { useCartTotals } from '../hooks/useCartTotals';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { orderTotal } from '../lib/cart';
import { plural } from '../lib/format';
import { paths } from '../lib/paths';
import { useShopStore } from '../store/shopStore';
import type { ShippingRate } from '../types/order';

export function CartPage() {
  const { rows, count, subtotalCents } = useCartTotals();
  const setQuantity = useShopStore((state) => state.setQuantity);
  const removeFromCart = useShopStore((state) => state.removeFromCart);
  const [standardRate, setStandardRate] = useState<ShippingRate | null>(null);
  useDocumentTitle('Basket');

  // Most orders are delivered within Ireland, so the estimate uses that rate.
  useEffect(() => {
    if (subtotalCents === 0) {
      setStandardRate(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/orders/checkout/shipping-rates?country=IE&subtotalCents=${subtotalCents}`)
      .then((response) => (response.ok ? (response.json() as Promise<{ items: ShippingRate[] }>) : { items: [] }))
      .then((body) => {
        if (!cancelled) {
          setStandardRate(body.items.find((rate) => rate.method === 'standard') ?? null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStandardRate(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [subtotalCents]);

  if (rows.length === 0) {
    return (
      <section className="narrow">
        <h1>Your basket is empty</h1>
        <p>
          <Link to={paths.products()}>Have a look around the shop.</Link>
        </p>
      </section>
    );
  }

  const shippingCents = standardRate ? standardRate.amountCents : null;

  return (
    <section>
      <h1>Your basket</h1>
      <p className="muted">{plural(count, 'item')}</p>

      <ul className="cart-lines">
        {rows.map((row) => (
          <CartLineRow key={row.productId} row={row} onQuantity={setQuantity} onRemove={removeFromCart} />
        ))}
      </ul>

      <aside className="cart-aside">
        <OrderSummary
          subtotalCents={subtotalCents}
          shippingCents={shippingCents}
          totalCents={orderTotal(subtotalCents, 0, shippingCents ?? 0)}
          totalLabel="Estimated total"
        />
        {standardRate && (
          <p className="muted">
            {standardRate.label} within Ireland, {standardRate.estimatedDays} working days.
          </p>
        )}
        <Link to={paths.checkout} className="button">
          Go to checkout
        </Link>
      </aside>
    </section>
  );
}
