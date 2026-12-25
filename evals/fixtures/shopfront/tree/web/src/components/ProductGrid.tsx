import type { Product } from '../types/product';
import { ProductCard } from './ProductCard';

interface Props {
  products: Product[];
  emptyMessage?: string;
}

export function ProductGrid({ products, emptyMessage = 'Nothing to show here yet.' }: Props) {
  if (products.length === 0) {
    return <p className="muted">{emptyMessage}</p>;
  }
  return (
    <div className="product-grid">
      {products.map((product) => (
        <ProductCard key={product.id} product={product} />
      ))}
    </div>
  );
}
