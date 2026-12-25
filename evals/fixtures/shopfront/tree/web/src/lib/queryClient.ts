import { QueryClient } from '@tanstack/react-query';
import { ApiError } from './api';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      // A 404 will not get better by asking again.
      retry: (failureCount, error) => !(error instanceof ApiError && error.status < 500) && failureCount < 2,
    },
  },
});

export const queryKeys = {
  categories: ['categories'] as const,
  products: (filters: { category?: string; sort: string; page: number }) => ['products', filters] as const,
  product: (slug: string) => ['product', slug] as const,
  stock: (productId: number) => ['stock', productId] as const,
};
