import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AddressForm } from '../components/AddressForm';
import { OrderSummary } from '../components/OrderSummary';
import { Price } from '../components/Price';
import { useCartTotals } from '../hooks/useCartTotals';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { AddressErrors, emptyAddress, hasErrors, validateCheckout } from '../lib/address';
import { orderTotal } from '../lib/cart';
import { createPaymentToken, mountCardField, unmountCardField } from '../lib/payments';
import { paths } from '../lib/paths';
import { useShopStore } from '../store/shopStore';
import type { Address, ShippingMethod, ShippingRate } from '../types/order';

interface CheckoutRequest {
  email: string;
  items: { productId: number; quantity: number }[];
  shippingAddress: Address;
  shippingMethod: ShippingMethod;
  discountCode?: string;
  paymentToken: string;
}

interface AppliedDiscount {
  code: string;
  discountCents: number;
}

interface ErrorBody {
  error?: { message?: string };
}

export function CheckoutPage() {
  const navigate = useNavigate();
  const cart = useShopStore((state) => state.cart);
  const clearCart = useShopStore((state) => state.clearCart);
  const { rows, subtotalCents } = useCartTotals();

  const [email, setEmail] = useState('');
  const [address, setAddress] = useState<Address>(() => emptyAddress());
  const [errors, setErrors] = useState<AddressErrors>({});
  const [rates, setRates] = useState<ShippingRate[]>([]);
  const [method, setMethod] = useState<ShippingMethod>('standard');
  const [codeInput, setCodeInput] = useState('');
  const [discount, setDiscount] = useState<AppliedDiscount | null>(null);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [cardReady, setCardReady] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  useDocumentTitle('Checkout');

  const discountCents = discount ? discount.discountCents : 0;

  // Delivery options depend on the country and on what the goods come to.
  useEffect(() => {
    let cancelled = false;
    const goodsCents = Math.max(0, subtotalCents - discountCents);
    fetch(`/api/orders/checkout/shipping-rates?country=${address.country}&subtotalCents=${goodsCents}`)
      .then((response) => {
        if (!response.ok) {
          throw new Error('Could not load delivery options');
        }
        return response.json() as Promise<{ items: ShippingRate[] }>;
      })
      .then((body) => {
        if (cancelled) {
          return;
        }
        setRates(body.items);
        setMethod((current) => (body.items.some((rate) => rate.method === current) ? current : 'standard'));
      })
      .catch(() => {
        if (!cancelled) {
          setRates([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [address.country, subtotalCents, discountCents]);

  useEffect(() => {
    setCardReady(mountCardField('#card-field'));
    return unmountCardField;
  }, []);

  if (rows.length === 0 && !submitting) {
    return (
      <section className="narrow">
        <h1>Checkout</h1>
        <p>
          Your basket is empty. <Link to={paths.products()}>Back to the shop</Link>
        </p>
      </section>
    );
  }

  const rate = rates.find((candidate) => candidate.method === method) ?? null;
  const totalCents = orderTotal(subtotalCents, discountCents, rate ? rate.amountCents : 0);

  async function applyDiscount() {
    const code = codeInput.trim();
    if (!code) {
      return;
    }
    try {
      const response = await fetch('/api/orders/checkout/discount', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, subtotalCents }),
      });
      const body = (await response.json()) as AppliedDiscount & ErrorBody;
      if (!response.ok) {
        setDiscount(null);
        setDiscountError(body.error?.message ?? 'That code could not be applied.');
        return;
      }
      setDiscount({ code: body.code, discountCents: body.discountCents });
      setDiscountError(null);
    } catch {
      setDiscountError('We could not check that code just now.');
    }
  }

  async function placeOrder(event: FormEvent) {
    event.preventDefault();
    const found = validateCheckout(email, address);
    setErrors(found);
    if (hasErrors(found) || !rate) {
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const paymentToken = await createPaymentToken();
      const request: CheckoutRequest = {
        email: email.trim(),
        items: cart.map((line) => ({ productId: line.productId, quantity: line.quantity })),
        shippingAddress: address,
        shippingMethod: method,
        discountCode: discount ? discount.code : undefined,
        paymentToken,
      };
      const response = await fetch('/api/orders/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      });
      const body = (await response.json()) as { id: number; email: string } & ErrorBody;
      if (!response.ok) {
        throw new Error(body.error?.message ?? 'We could not place your order.');
      }
      clearCart();
      navigate(paths.confirmation(body.id, body.email));
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'We could not place your order.');
      setSubmitting(false);
    }
  }

  return (
    <form className="checkout" onSubmit={placeOrder} noValidate>
      <div className="checkout-main">
        <h1>Checkout</h1>

        <label className="field">
          <span>Email for your receipt</span>
          <input
            type="email"
            value={email}
            autoComplete="email"
            aria-invalid={Boolean(errors.email)}
            onChange={(event) => setEmail(event.target.value)}
          />
          {errors.email && <small className="field-error">{errors.email}</small>}
        </label>

        <AddressForm value={address} errors={errors} onChange={setAddress} />

        <fieldset>
          <legend>Delivery</legend>
          {rates.length === 0 && <p className="muted">Loading delivery options…</p>}
          {rates.map((option) => (
            <label key={option.method} className="radio">
              <input
                type="radio"
                name="shipping"
                checked={method === option.method}
                onChange={() => setMethod(option.method)}
              />
              <span>
                {option.label} ({option.estimatedDays} working days)
              </span>
              {option.amountCents === 0 ? <span className="price">Free</span> : <Price cents={option.amountCents} />}
            </label>
          ))}
        </fieldset>

        <fieldset>
          <legend>Payment</legend>
          <div id="card-field" className="card-field" />
          {!cardReady && <p className="muted">The card form is loading. If it does not appear, refresh the page.</p>}
        </fieldset>
      </div>

      <aside className="checkout-aside">
        <h2>Your order</h2>
        <ul className="checkout-lines">
          {rows.map((row) => (
            <li key={row.productId}>
              <span>
                {row.quantity} × {row.name}
              </span>
              <Price cents={row.lineTotalCents} />
            </li>
          ))}
        </ul>

        <div className="discount">
          <label className="field">
            <span>Discount code</span>
            <input value={codeInput} onChange={(event) => setCodeInput(event.target.value.toUpperCase())} />
          </label>
          <button type="button" onClick={() => void applyDiscount()}>
            Apply
          </button>
          {discount && <small>{discount.code} applied</small>}
          {discountError && <small className="field-error">{discountError}</small>}
        </div>

        <OrderSummary
          subtotalCents={subtotalCents}
          discountCents={discountCents}
          shippingCents={rate ? rate.amountCents : null}
          totalCents={totalCents}
          totalLabel="Total to pay"
        />

        {submitError && (
          <p className="status status-error" role="alert">
            {submitError}
          </p>
        )}
        <button type="submit" className="button" disabled={submitting || !rate}>
          {submitting ? 'Placing your order…' : 'Pay and place order'}
        </button>
      </aside>
    </form>
  );
}
