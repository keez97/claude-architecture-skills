import { FormEvent, useState } from 'react';
import { AdminGate } from '../components/AdminGate';
import { Pagination } from '../components/Pagination';
import { StatusMessage } from '../components/StatusMessage';
import { adminRequest, useApi } from '../hooks/useApi';
import { formatMoney } from '../lib/format';
import type { Category, Product, ProductPage } from '../types/product';

const PAGE_SIZE = 30;

const EMPTY_FORM = { sku: '', name: '', price: '', categoryId: '' };

// "38" or "38.50" in euro becomes cents; anything else is rejected.
function toCents(text: string): number | null {
  const match = /^(\d{1,5})(?:[.,](\d{2}))?$/.exec(text.trim());
  return match ? Number(match[1]) * 100 + Number(match[2] ?? 0) : null;
}

function ProductsAdmin() {
  const [page, setPage] = useState(1);
  const [form, setForm] = useState(EMPTY_FORM);
  const [message, setMessage] = useState<string | null>(null);

  const products = useApi<ProductPage>(`/api/catalog/admin/products?sort=name&page=${page}&pageSize=${PAGE_SIZE}`);
  const categories = useApi<{ items: Category[] }>('/api/catalog/categories');

  async function save(action: () => Promise<unknown>, done: string) {
    setMessage(null);
    try {
      await action();
      setMessage(done);
      products.reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'That did not work.');
    }
  }

  function patch(product: Product, changes: Partial<Product>, done: string) {
    void save(() => adminRequest(`/api/catalog/admin/products/${product.id}`, 'PATCH', changes), done);
  }

  function changePrice(product: Product) {
    const answer = window.prompt(`New price for ${product.name}, in euro`, (product.priceCents / 100).toFixed(2));
    if (answer === null) {
      return;
    }
    const priceCents = toCents(answer);
    if (priceCents === null) {
      setMessage('Enter a price such as 38 or 38.50.');
      return;
    }
    patch(product, { priceCents }, `${product.name} now costs ${formatMoney(priceCents)}.`);
  }

  function create(event: FormEvent) {
    event.preventDefault();
    const priceCents = toCents(form.price);
    const categoryId = Number(form.categoryId);
    if (priceCents === null || !categoryId || form.name.trim().length < 2) {
      setMessage('Fill in the SKU, name, price and category.');
      return;
    }
    void save(
      () =>
        adminRequest('/api/catalog/admin/products', 'POST', {
          sku: form.sku.trim().toUpperCase(),
          name: form.name.trim(),
          priceCents,
          categoryId,
          active: false,
        }),
      `${form.name.trim()} added. It stays hidden until you make it active.`,
    );
    setForm(EMPTY_FORM);
  }

  return (
    <>
      <form className="admin-form" onSubmit={create}>
        <label>
          SKU <input value={form.sku} placeholder="KIT-0106" onChange={(event) => setForm({ ...form, sku: event.target.value })} />
        </label>
        <label>
          Name <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </label>
        <label>
          Price (€) <input value={form.price} inputMode="decimal" onChange={(event) => setForm({ ...form, price: event.target.value })} />
        </label>
        <label>
          Category{' '}
          <select value={form.categoryId} onChange={(event) => setForm({ ...form, categoryId: event.target.value })}>
            <option value="">Choose…</option>
            {(categories.data?.items ?? []).map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit">Add product</button>
      </form>
      {message && <p role="status">{message}</p>}

      <StatusMessage loading={products.loading} error={products.error} onRetry={products.reload} />
      {products.data && (
        <>
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Id</th>
                <th scope="col">SKU</th>
                <th scope="col">Name</th>
                <th scope="col">Price</th>
                <th scope="col">On sale</th>
                <th scope="col">Featured</th>
              </tr>
            </thead>
            <tbody>
              {products.data.items.map((product) => (
                <tr key={product.id} className={product.active ? undefined : 'is-inactive'}>
                  <td>{product.id}</td>
                  <td>{product.sku}</td>
                  <td>{product.name}</td>
                  <td>
                    <button type="button" className="link-button" onClick={() => changePrice(product)}>
                      {formatMoney(product.priceCents)}
                    </button>
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={product.active}
                      aria-label={`${product.name} on sale`}
                      onChange={(event) =>
                        patch(product, { active: event.target.checked }, `${product.name} updated.`)
                      }
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={product.featured}
                      aria-label={`${product.name} featured`}
                      onChange={(event) =>
                        patch(product, { featured: event.target.checked }, `${product.name} updated.`)
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={products.data.page} pageSize={PAGE_SIZE} total={products.data.total} onChange={setPage} />
        </>
      )}
    </>
  );
}

export function AdminProductsPage() {
  return (
    <AdminGate title="Products">
      <ProductsAdmin />
    </AdminGate>
  );
}
