import {
  type CreateStatusRequest,
  statusesResponseSchema,
  statusSchema,
  type UpdateStatusRequest,
} from '@webmotiv/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './client.ts';

const statusesKey = ['statuses'] as const;

export function useStatuses() {
  return useQuery({
    queryKey: statusesKey,
    queryFn: ({ signal }) => apiRequest('/statuses', { signal, schema: statusesResponseSchema }),
    staleTime: 60_000,
  });
}

/** Статусы видны в заказах и этапах — после правок перечитывается и это. */
function useInvalidate() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: statusesKey });
    void client.invalidateQueries({ queryKey: ['stages'] });
    void client.invalidateQueries({ queryKey: ['orders'] });
    void client.invalidateQueries({ queryKey: ['order'] });
  };
}

export function useCreateStatus() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: CreateStatusRequest) =>
      apiRequest('/statuses', { method: 'POST', body, schema: statusSchema }),
    onSuccess: invalidate,
  });
}

export function useUpdateStatus(id: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: UpdateStatusRequest) =>
      apiRequest(`/statuses/${id}`, { method: 'PATCH', body, schema: statusSchema }),
    onSuccess: invalidate,
  });
}

export function useDeleteStatus(id: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => apiRequest(`/statuses/${id}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  });
}
