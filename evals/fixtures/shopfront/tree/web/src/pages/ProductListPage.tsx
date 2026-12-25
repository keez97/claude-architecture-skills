import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CategoryNav } from '../components/CategoryNav';
import { Pagination } from '../components/Pagination';
import { ProductGrid } from '../components/ProductGrid';
import { StatusMessage } from '../components/StatusMessage';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { fetchJson, queryString } from '../lib/api';
import { plural } from '../lib/format';
import { queryKeys } from '../lib/queryClient';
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
  const category = params.get('category') ?? undefined;
  const sort = (params.get('sort') as ProductSort | null) ?? 'newest';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const rememberProducts = useShopStore((state) => state.rememberProducts);

  const categories = useQuery({
    queryKey: queryKeys.categories,
    queryFn: () => fetchJson<{ items: Category[] }>('/api/catalog/categories'),
    select: (data) => data.items,
  });

  const products = useQuery({
    queryKey: queryKeys.products({ category, sort, page }),
    queryFn: () =>
      fetchJson<ProductPage>(`/api/catalog/products${queryString({ category, sort, page, pageSize: PAGE_SIZE })}`),
    placeholderData: keepPreviousData,
  });

  useEffect(() => {
    if (products.data) {
      rememberProducts(products.data.items);
    }
  }, [products.data, rememberProducts]);

  const currentCategory = categories.data?.find((candidate) => candidate.slug === category);
  useDocumentTitle(currentCategory ? currentCategory.name : 'Shop');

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
      <CategoryNav categories={categories.data ?? []} current={category} />

      <div className="list-toolbar">
        <span className="muted">{products.data ? plural(products.data.total, 'product') : ''}</span>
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

      <StatusMessage
        loading={products.isPending}
        error={products.isError ? 'We could not load these products.' : null}
        onRetry={() => void products.refetch()}
      />

      {products.data && (
        <>
          <ProductGrid products={products.data.items} emptyMessage="Nothing in this category at the moment." />
          <Pagination
            page={products.data.page}
            pageSize={products.data.pageSize}
            total={products.data.total}
            onChange={(next) => update({ page: next > 1 ? String(next) : undefined })}
          />
        </>
      )}
    </section>
  );
}
