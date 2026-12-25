import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ProductGrid } from '../components/ProductGrid';
import { StatusMessage } from '../components/StatusMessage';
import { useDebounce } from '../hooks/useDebounce';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { plural } from '../lib/format';
import { useShopStore } from '../store/shopStore';
import type { Product } from '../types/product';

const MIN_LENGTH = 2;

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const query = useDebounce(text.trim(), 300);
  const [results, setResults] = useState<Product[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rememberProducts = useShopStore((state) => state.rememberProducts);
  useDocumentTitle('Search');

  // Follow the header search box when it sends a new query to this page.
  useEffect(() => {
    setText(params.get('q') ?? '');
  }, [params]);

  useEffect(() => {
    if (query.length < MIN_LENGTH) {
      setResults(null);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch(`/api/catalog/products/search?q=${encodeURIComponent(query)}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Search failed with status ${response.status}`);
        }
        return response.json() as Promise<{ items: Product[] }>;
      })
      .then((body) => {
        setResults(body.items);
        rememberProducts(body.items);
        setLoading(false);
      })
      .catch((err: Error) => {
        if (err.name !== 'AbortError') {
          setError('Search is not available just now.');
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [query, rememberProducts]);

  function change(value: string) {
    setText(value);
    setParams(value.trim() ? { q: value.trim() } : {}, { replace: true });
  }

  return (
    <section>
      <h1>Search</h1>
      <label className="field search-field">
        <span>What are you looking for?</span>
        <input type="search" value={text} autoFocus onChange={(event) => change(event.target.value)} />
      </label>

      <StatusMessage loading={loading} error={error} />

      {results && !loading && (
        <>
          <p className="muted">
            {plural(results.length, 'result')} for “{query}”
          </p>
          <ProductGrid products={results} emptyMessage="Nothing matched. Try a shorter or different word." />
        </>
      )}
    </section>
  );
}
