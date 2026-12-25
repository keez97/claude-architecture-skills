interface Props {
  available: number | null;
}

const LOW_STOCK = 3;

// Says nothing while stock is plentiful or unknown.
export function StockBadge({ available }: Props) {
  if (available === null || available > LOW_STOCK) {
    return null;
  }
  if (available <= 0) {
    return <span className="badge badge-out">Out of stock</span>;
  }
  return <span className="badge badge-low">Only {available} left</span>;
}
