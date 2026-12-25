import { QueryClientProvider } from '@tanstack/react-query';
import { Link, Navigate, RouterProvider, createBrowserRouter } from 'react-router-dom';
import { Layout } from './components/Layout';
import { paths } from './lib/paths';
import { queryClient } from './lib/queryClient';
import { AdminOrdersPage } from './pages/AdminOrdersPage';
import { AdminProductsPage } from './pages/AdminProductsPage';
import { AdminStockPage } from './pages/AdminStockPage';
import { CartPage } from './pages/CartPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { HomePage } from './pages/HomePage';
import { OrderConfirmationPage } from './pages/OrderConfirmationPage';
import { OrderDetailPage } from './pages/OrderDetailPage';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { ProductListPage } from './pages/ProductListPage';
import { SearchPage } from './pages/SearchPage';

function NotFound() {
  return (
    <section className="narrow">
      <h1>Page not found</h1>
      <p>
        That page does not exist. <Link to={paths.products()}>Browse the shop</Link> instead.
      </p>
    </section>
  );
}

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/products', element: <ProductListPage /> },
      { path: '/products/:slug', element: <ProductDetailPage /> },
      { path: '/search', element: <SearchPage /> },
      { path: '/basket', element: <CartPage /> },
      { path: '/checkout', element: <CheckoutPage /> },
      { path: '/orders/:orderId/thank-you', element: <OrderConfirmationPage /> },
      { path: '/orders/:orderId', element: <OrderDetailPage /> },
      { path: '/track-order', element: <OrderDetailPage /> },
      { path: '/admin', element: <Navigate to={paths.adminOrders} replace /> },
      { path: '/admin/orders', element: <AdminOrdersPage /> },
      { path: '/admin/stock', element: <AdminStockPage /> },
      { path: '/admin/products', element: <AdminProductsPage /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]);

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
