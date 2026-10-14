import {
  type CreateFinanceEntryRequest,
  type CreateOrderRequest,
  type CreateSubOrderRequest,
  directoryResponseSchema,
  myTasksCountSchema,
  type Order,
  type OrderListQuery,
  orderSchema,
  ordersResponseSchema,
  stageOptionsSchema,
  type StageValues,
  type UpdateFinanceEntryRequest,
  type UpdateOrderRequest,
} from '@webmotiv/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './client.ts';

/** Списки и счётчик задач обновляются сами: заказы двигают другие сотрудники. */
const REFRESH_MS = 30_000;

const orderKey = (id: number) => ['order', id] as const;

/** Список заказов: страница по фильтрам и сортировке; при смене – прежняя видна до ответа. */
export function useOrders(query: OrderListQuery) {
  return useQuery({
    queryKey: ['orders', 'list', query],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== '' && value !== false) {
          params.set(key, String(value));
        }
      }
      return apiRequest(`/orders?${params}`, { signal, schema: ordersResponseSchema });
    },
    placeholderData: keepPreviousData,
    refetchInterval: REFRESH_MS,
  });
}

/** Этапы библиотеки для фильтра списка. */
export function useStageOptions() {
  return useQuery({
    queryKey: ['orders', 'stage-options'],
    queryFn: ({ signal }) =>
      apiRequest('/orders/stage-options', { signal, schema: stageOptionsSchema }),
    staleTime: 5 * 60_000,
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

/** Свежий заказ – сразу в кэш карточки; списки и счётчик задач перечитываются. */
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

/** «Готово»: `toStageId = null` – в архив. */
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

/** Новая версия документа (подзаказа или вложения финансов). */
export function useUploadVersion(fileId: string) {
  return useOrderMutation((file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiRequest(`/files/${fileId}/versions`, {
      method: 'POST',
      body: form,
      schema: orderSchema,
    });
  });
}

export const useAddComment = (orderId: number) =>
  useOrderMutation(
    post<{ text: string; subOrderId: number | null }>(`/orders/${orderId}/comments`),
  );

export const useAddFinance = (orderId: number) =>
  useOrderMutation(post<CreateFinanceEntryRequest>(`/orders/${orderId}/finance`));

export const useUpdateFinance = (entryId: number) =>
  useOrderMutation(post<UpdateFinanceEntryRequest>(`/finance/${entryId}`, 'PUT'));

export const useDeleteFinance = (entryId: number) =>
  useOrderMutation(() =>
    apiRequest(`/finance/${entryId}`, { method: 'DELETE', schema: orderSchema }),
  );

export function useUploadFinanceFile(entryId: number) {
  return useOrderMutation((file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiRequest(`/finance/${entryId}/files`, {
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
