import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CategoryNav } from '../components/CategoryNav';
import { Pagination } from '../components/Pagination';
import { ProductGrid } from '../components/ProductGrid';
import { StatusMessage } from '../components/StatusMessage';
import { useShopStore } from '../store/shopStore';
import type { Category, ProductPage, ProductSort } from '../types/product';

const SORTS: { value: ProductSort; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'price_asc', label: 'Price, low to high' },
  { value: 'price_desc', label: 'Price, high to low' },
  { value: 'name', label: 'Name' },
];

const PAGE_SIZE = 24;

export function ProductListPage() {
  const [params, setParams] = useSearchParams();
  const category = params.get('category') ?? '';
  const sort = (params.get('sort') as ProductSort | null) ?? 'newest';
  const page = Math.max(1, Number(params.get('page')) || 1);

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<ProductPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const rememberProducts = useShopStore((state) => state.rememberProducts);

  useEffect(() => {
    fetch('/api/catalog/categories')
      .then((response) => response.json() as Promise<{ items: Category[] }>)
      .then((body) => setCategories(body.items))
      .catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const query = new URLSearchParams({ sort, page: String(page), pageSize: String(PAGE_SIZE) });
    if (category) {
      query.set('category', category);
    }
    fetch(`/api/catalog/products?${query.toString()}`)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Products request failed with status ${response.status}`);
        }
        return response.json() as Promise<ProductPage>;
      })
      .then((body) => {
        if (cancelled) {
          return;
        }
        setProducts(body);
        rememberProducts(body.items);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setError('We could not load these products.');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [category, sort, page, rememberProducts]);

  const currentCategory = categories.find((candidate) => candidate.slug === category);

  function update(changes: Record<string, string | undefined>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === undefined) {
        next.delete(key);
      } else {
        next.set(key, value);
      }
    }
    setParams(next);
  }

  return (
    <section>
      <h1>{currentCategory ? currentCategory.name : 'Everything'}</h1>
      <CategoryNav categories={categories} current={category || undefined} />

      <div className="list-toolbar">
        <span className="muted">{products ? `${products.total} products` : ''}</span>
        <label>
          Sort by{' '}
          <select value={sort} onChange={(event) => update({ sort: event.target.value, page: undefined })}>
            {SORTS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <StatusMessage loading={loading} error={error} />

      {products && !loading && !error && (
        <>
          <ProductGrid products={products.items} emptyMessage="Nothing in this category at the moment." />
          <Pagination
            page={products.page}
            pageSize={products.pageSize}
            total={products.total}
            onChange={(next) => update({ page: next > 1 ? String(next) : undefined })}
          />
        </>
      )}
    </section>
  );
}
