import { QueryClient } from '@tanstack/react-query';

/**
 * Shared TanStack Query client instance so server switches and tenant purges
 * can synchronously clear all cached query data.
 */
export const appQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 15_000,
    },
  },
});
