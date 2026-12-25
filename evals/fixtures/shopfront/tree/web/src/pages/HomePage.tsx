import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CategoryNav } from '../components/CategoryNav';
import { ProductGrid } from '../components/ProductGrid';
import { StatusMessage } from '../components/StatusMessage';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { paths } from '../lib/paths';
import { useShopStore } from '../store/shopStore';
import type { Category, Product } from '../types/product';

export function HomePage() {
  const [featured, setFeatured] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const rememberProducts = useShopStore((state) => state.rememberProducts);
  useDocumentTitle();

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const [productsResponse, categoriesResponse] = await Promise.all([
          fetch('/api/catalog/products/featured'),
          fetch('/api/catalog/categories'),
        ]);
        if (!productsResponse.ok || !categoriesResponse.ok) {
          throw new Error('Request failed');
        }
        const products = (await productsResponse.json()) as { items: Product[] };
        const cats = (await categoriesResponse.json()) as { items: Category[] };
        if (cancelled) {
          return;
        }
        setFeatured(products.items);
        setCategories(cats.items);
        rememberProducts(products.items);
      } catch {
        if (!cancelled) {
          setError('We could not load the shop just now. Please try again in a moment.');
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
  }, [rememberProducts]);

  return (
    <>
      <section className="hero">
        <h1>Homeware made to be used every day</h1>
        <p>Pottery, linen and woodwork from small workshops in Ireland and nearby, chosen in our Galway shop.</p>
        <Link to={paths.products()} className="button">
          Browse the shop
        </Link>
      </section>

      <StatusMessage loading={loading} error={error} />

      {!loading && !error && (
        <>
          <CategoryNav categories={categories} />
          <section>
            <h2>This season's favourites</h2>
            <ProductGrid products={featured} />
          </section>
        </>
      )}
    </>
  );
}
