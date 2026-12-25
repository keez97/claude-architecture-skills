import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Price } from '../components/Price';
import { QuantityInput } from '../components/QuantityInput';
import { StatusMessage } from '../components/StatusMessage';
import { StockBadge } from '../components/StockBadge';
import { paths } from '../lib/paths';
import { useShopStore } from '../store/shopStore';
import type { Product, StockLevel } from '../types/product';

export function ProductDetailPage() {
  const { slug = '' } = useParams();
  const [product, setProduct] = useState<Product | null>(null);
  const [available, setAvailable] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);
  const addToCart = useShopStore((state) => state.addToCart);
  const rememberProducts = useShopStore((state) => state.rememberProducts);
  const rememberStock = useShopStore((state) => state.rememberStock);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setMissing(false);
    setError(null);
    setProduct(null);
    setAvailable(null);
    setQuantity(1);
    setAdded(false);

    async function load() {
      try {
        const response = await fetch(`/api/catalog/products/${encodeURIComponent(slug)}`);
        if (response.status === 404) {
          if (!cancelled) {
            setMissing(true);
          }
          return;
        }
        if (!response.ok) {
          throw new Error(`Product request failed with status ${response.status}`);
        }
        const loaded = (await response.json()) as Product;
        if (cancelled) {
          return;
        }
        setProduct(loaded);
        rememberProducts([loaded]);

        const stockResponse = await fetch(`/api/inventory/stock/${loaded.id}`);
        if (stockResponse.ok) {
          const level = (await stockResponse.json()) as StockLevel;
          if (!cancelled) {
            setAvailable(level.available);
            rememberStock([level]);
          }
        }
      } catch {
        if (!cancelled) {
          setError('We could not load this product.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [slug, rememberProducts, rememberStock]);

  if (missing) {
    return (
      <section className="narrow">
        <h1>We no longer sell that</h1>
        <p>
          It may have sold out for good. <Link to={paths.products()}>Back to the shop</Link>
        </p>
      </section>
    );
  }
  if (!product) {
    return <StatusMessage loading={loading} error={error} />;
  }

  const item = product;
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
