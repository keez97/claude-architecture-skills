import { formatMoney } from '../lib/format';

interface Props {
  subtotalCents: number;
  discountCents?: number;
  // null while the delivery charge is not known yet.
  shippingCents: number | null;
  totalCents: number;
  totalLabel?: string;
}

export function OrderSummary({ subtotalCents, discountCents = 0, shippingCents, totalCents, totalLabel }: Props) {
  return (
    <dl className="order-summary">
      <div>
        <dt>Subtotal</dt>
        <dd>{formatMoney(subtotalCents)}</dd>
      </div>
      {discountCents > 0 && (
        <div>
          <dt>Discount</dt>
          <dd>−{formatMoney(discountCents)}</dd>
        </div>
      )}
      <div>
        <dt>Delivery</dt>
        <dd>{shippingCents === null ? 'Calculated at checkout' : shippingCents === 0 ? 'Free' : formatMoney(shippingCents)}</dd>
      </div>
      <div className="order-summary-total">
        <dt>{totalLabel ?? 'Total'}</dt>
        <dd>{formatMoney(totalCents)}</dd>
      </div>
    </dl>
  );
}
