import {
  type CreateOrderRequest,
  type CreateSubOrderRequest,
  directoryResponseSchema,
  myTasksCountSchema,
  type Order,
  type OrderListQuery,
  orderSchema,
  ordersResponseSchema,
  type StageValues,
  type UpdateOrderRequest,
} from '@webmotiv/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './client.ts';

const PAGE_SIZE = 50;
/** Списки и счётчик задач обновляются сами: заказы двигают другие сотрудники. */
const REFRESH_MS = 30_000;

const orderKey = (id: number) => ['order', id] as const;

export function useOrders(query: Omit<OrderListQuery, 'before' | 'limit'>) {
  return useInfiniteQuery({
    queryKey: ['orders', query],
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== '') params.set(key, String(value));
      }
      if (pageParam) params.set('before', String(pageParam));
      return apiRequest(`/orders?${params}`, { signal, schema: ordersResponseSchema });
    },
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    refetchInterval: REFRESH_MS,
  });
}

export function useTaskCount() {
  return useQuery({
    queryKey: ['orders', 'tasks', 'count'],
    queryFn: ({ signal }) =>
      apiRequest('/orders/tasks/count', { signal, schema: myTasksCountSchema }),
    refetchInterval: REFRESH_MS,
  });
}

export function useOrder(id: number) {
  return useQuery({
    queryKey: orderKey(id),
    queryFn: ({ signal }) => apiRequest(`/orders/${id}`, { signal, schema: orderSchema }),
  });
}

/** Сотрудники для выбора: поле «Сотрудник», ответственный, исполнители этапа. */
export function useDirectory() {
  return useQuery({
    queryKey: ['users', 'directory'],
    queryFn: ({ signal }) =>
      apiRequest('/users/directory', { signal, schema: directoryResponseSchema }),
    staleTime: 5 * 60_000,
  });
}

/** Свежий заказ — сразу в кэш карточки; списки и счётчик задач перечитываются. */
function useApplyOrder() {
  const client = useQueryClient();
  return (order: Order) => {
    client.setQueryData(orderKey(order.id), order);
    void client.invalidateQueries({ queryKey: ['orders'] });
  };
}

/** Мутация, отвечающая свежим заказом. */
function useOrderMutation<T>(request: (body: T) => Promise<Order>) {
  const apply = useApplyOrder();
  return useMutation({ mutationFn: request, onSuccess: apply });
}

const post =
  <T>(path: string, method: 'POST' | 'PUT' | 'PATCH' = 'POST') =>
  (body: T) =>
    apiRequest(path, { method, body, schema: orderSchema });

export const useCreateOrder = () => useOrderMutation(post<CreateOrderRequest>('/orders'));

export const useUpdateOrder = (id: number) =>
  useOrderMutation(post<UpdateOrderRequest>(`/orders/${id}`, 'PATCH'));

export const useStartOrder = (id: number) =>
  useOrderMutation(post<{ version: number }>(`/orders/${id}/start`));

export function useDeleteDraft(id: number) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (version: number) =>
      apiRequest(`/orders/${id}?version=${version}`, { method: 'DELETE' }),
    onSuccess: () => {
      client.removeQueries({ queryKey: orderKey(id) });
      void client.invalidateQueries({ queryKey: ['orders'] });
    },
  });
}

export const useCancelOrder = (id: number) =>
  useOrderMutation(
    post<{ version: number; reason: string; subOrderId?: number }>(`/orders/${id}/cancel`),
  );

export const useCreateSubOrder = (orderId: number) =>
  useOrderMutation(post<CreateSubOrderRequest>(`/orders/${orderId}/sub-orders`));

export const useSaveStage = (subId: number, stageId: number) =>
  useOrderMutation(
    post<{ version: number; values: StageValues }>(`/sub-orders/${subId}/stages/${stageId}`, 'PUT'),
  );

/** «Готово»: `toStageId = null` — в архив. */
export const useForward = (subId: number) =>
  useOrderMutation(
    post<{ version: number; toStageId: number | null }>(`/sub-orders/${subId}/forward`),
  );

export const useReturn = (subId: number) =>
  useOrderMutation(post<{ version: number; comment: string }>(`/sub-orders/${subId}/return`));

export const useUnarchive = (subId: number) =>
  useOrderMutation(post<{ version: number }>(`/sub-orders/${subId}/unarchive`));

export const useSetStatus = (subId: number) =>
  useOrderMutation(
    post<{ version: number; statusId: number | null }>(`/sub-orders/${subId}/status`, 'PUT'),
  );

export function useUploadFile(subId: number, stageId: number, fieldId: string) {
  return useOrderMutation((file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiRequest(`/sub-orders/${subId}/stages/${stageId}/fields/${fieldId}/files`, {
      method: 'POST',
      body: form,
      schema: orderSchema,
    });
  });
}

export const useDeleteFile = () =>
  useOrderMutation((fileId: string) =>
    apiRequest(`/files/${fileId}`, { method: 'DELETE', schema: orderSchema }),
  );

export const fileUrl = (fileId: string, inline = false) =>
  `/api/files/${fileId}${inline ? '?inline=1' : ''}`;
