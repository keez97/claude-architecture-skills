import { Link } from 'react-router-dom';
import type { CartRow } from '../lib/cart';
import { paths } from '../lib/paths';
import { Price } from './Price';
import { QuantityInput } from './QuantityInput';
import { StockBadge } from './StockBadge';

interface Props {
  row: CartRow;
  onQuantity: (productId: number, quantity: number) => void;
  onRemove: (productId: number) => void;
}

export function CartLineRow({ row, onQuantity, onRemove }: Props) {
  return (
    <li className="cart-line">
      <div className="cart-line-name">
        <Link to={paths.product(row.slug)}>{row.name}</Link>
        <StockBadge available={row.available} />
      </div>
      <Price cents={row.unitPriceCents} className="cart-line-unit" />
      <QuantityInput
        id={`quantity-${row.productId}`}
        value={row.quantity}
        onChange={(quantity) => onQuantity(row.productId, quantity)}
      />
      <Price cents={row.lineTotalCents} className="cart-line-total" />
      <button type="button" className="link-button" onClick={() => onRemove(row.productId)}>
        Remove
      </button>
    </li>
  );
}
