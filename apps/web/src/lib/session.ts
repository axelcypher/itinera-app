import { useQuery } from '@tanstack/react-query';
import { ApiError, api } from './api';
import { keys } from './queries';

/** The signed-in user, or null. 401 is an answer here, not an error. */
export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: () =>
      api.me().catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }),
    staleTime: Infinity,
  });
}
