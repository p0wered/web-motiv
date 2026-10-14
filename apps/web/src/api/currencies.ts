import {
  type CreateCurrencyRequest,
  currenciesResponseSchema,
  currencySchema,
  type UpdateCurrencyRequest,
} from '@webmotiv/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './client.ts';

const currenciesKey = ['currencies'] as const;

export function useCurrencies() {
  return useQuery({
    queryKey: currenciesKey,
    queryFn: ({ signal }) =>
      apiRequest('/currencies', { signal, schema: currenciesResponseSchema }),
    staleTime: 60_000,
  });
}

function useInvalidate() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: currenciesKey });
    void client.invalidateQueries({ queryKey: ['order'] });
  };
}

export function useCreateCurrency() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: CreateCurrencyRequest) =>
      apiRequest('/currencies', { method: 'POST', body, schema: currencySchema }),
    onSuccess: invalidate,
  });
}

export function useUpdateCurrency(id: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: UpdateCurrencyRequest) =>
      apiRequest(`/currencies/${id}`, { method: 'PATCH', body, schema: currencySchema }),
    onSuccess: invalidate,
  });
}

export function useDeleteCurrency(id: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => apiRequest(`/currencies/${id}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  });
}
