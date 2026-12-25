export const paths = {
  home: '/',
  products: (category?: string) => (category ? `/products?category=${encodeURIComponent(category)}` : '/products'),
  product: (slug: string) => `/products/${slug}`,
  search: (query?: string) => (query ? `/search?q=${encodeURIComponent(query)}` : '/search'),
  cart: '/basket',
  checkout: '/checkout',
  confirmation: (orderId: number, email: string) =>
    `/orders/${orderId}/thank-you?email=${encodeURIComponent(email)}`,
  order: (orderId: number, email: string) => `/orders/${orderId}?email=${encodeURIComponent(email)}`,
  trackOrder: '/track-order',
  adminOrders: '/admin/orders',
  adminStock: '/admin/stock',
  adminProducts: '/admin/products',
};
