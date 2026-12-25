import { Link } from 'react-router-dom';
import { paths } from '../lib/paths';
import type { Product } from '../types/product';
import { Price } from './Price';

interface Props {
  product: Product;
}

export function ProductCard({ product }: Props) {
  return (
    <article className="product-card">
      <Link to={paths.product(product.slug)}>
        {product.imageUrl ? (
          <img src={product.imageUrl} alt="" loading="lazy" width={320} height={320} />
        ) : (
          <div className="product-card-placeholder" aria-hidden="true" />
        )}
        <h3>{product.name}</h3>
      </Link>
      <Price cents={product.priceCents} />
    </article>
  );
}
