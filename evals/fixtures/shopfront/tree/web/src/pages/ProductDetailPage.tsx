import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Price } from '../components/Price';
import { QuantityInput } from '../components/QuantityInput';
import { StatusMessage } from '../components/StatusMessage';
import { StockBadge } from '../components/StockBadge';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { ApiError, fetchJson } from '../lib/api';
import { paths } from '../lib/paths';
import { queryKeys } from '../lib/queryClient';
import { useShopStore } from '../store/shopStore';
import type { Product, StockLevel } from '../types/product';

export function ProductDetailPage() {
  const { slug = '' } = useParams();
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);
  const addToCart = useShopStore((state) => state.addToCart);
  const rememberProducts = useShopStore((state) => state.rememberProducts);
  const rememberStock = useShopStore((state) => state.rememberStock);

  const product = useQuery({
    queryKey: queryKeys.product(slug),
    queryFn: () => fetchJson<Product>(`/api/catalog/products/${encodeURIComponent(slug)}`),
  });
  const productId = product.data?.id;

  const stock = useQuery({
    queryKey: queryKeys.stock(productId ?? 0),
    queryFn: () => fetchJson<StockLevel>(`/api/inventory/stock/${productId}`),
    enabled: productId !== undefined,
  });

  useEffect(() => {
    if (product.data) {
      rememberProducts([product.data]);
    }
  }, [product.data, rememberProducts]);

  useEffect(() => {
    if (stock.data) {
      rememberStock([stock.data]);
    }
  }, [stock.data, rememberStock]);

  useEffect(() => {
    setQuantity(1);
    setAdded(false);
  }, [slug]);

  useDocumentTitle(product.data?.name);

  if (product.isError) {
    const missing = product.error instanceof ApiError && product.error.status === 404;
    return (
      <section className="narrow">
        <h1>{missing ? 'We no longer sell that' : 'This page did not load'}</h1>
        <p>
          {missing ? 'It may have sold out for good.' : 'We could not load this product.'}{' '}
          <Link to={paths.products()}>Back to the shop</Link>
        </p>
      </section>
    );
  }
  if (!product.data) {
    return <StatusMessage loading />;
  }

  const item = product.data;
  const available = stock.data ? stock.data.available : null;
  const soldOut = available !== null && available <= 0;

  function add() {
    addToCart(item, quantity);
    setAdded(true);
  }

  return (
    <article className="product-detail">
      <div className="product-detail-image">
        {item.imageUrl ? <img src={item.imageUrl} alt={item.name} /> : <div className="product-card-placeholder" />}
      </div>
      <div className="product-detail-body">
        <p className="muted">
          <Link to={paths.products(item.categorySlug)}>Back to {item.categorySlug}</Link>
        </p>
        <h1>{item.name}</h1>
        <Price cents={item.priceCents} className="price price-large" />
        <StockBadge available={available} />
        <p className="product-description">{item.description}</p>
        <p className="muted">SKU {item.sku}</p>

        <div className="add-to-basket">
          <label className="visually-hidden" htmlFor="detail-quantity">
            Quantity
          </label>
          <QuantityInput id="detail-quantity" value={quantity} max={available ?? undefined} onChange={setQuantity} />
          <button type="button" className="button" onClick={add} disabled={soldOut}>
            {soldOut ? 'Out of stock' : 'Add to basket'}
          </button>
        </div>
        {added && (
          <p role="status">
            Added. <Link to={paths.cart}>View basket</Link>
          </p>
        )}
      </div>
    </article>
  );
}
