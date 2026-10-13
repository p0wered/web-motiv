import type { OrderSummary, SubOrderSummary } from '@webmotiv/shared';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { EmptyState, LoadError, Loading } from '../../components/status.tsx';
import { type Column, Table } from '../../components/table.tsx';
import { formatDateTime, shortName } from '../../lib/format.ts';
import { executorsLabel } from '../stages/executor-picker.tsx';
import { StatusBadge } from '../statuses/status-badge.tsx';
import { SubOrderStateBadge } from './order-status.tsx';

/** Где подзаказ: этап с исполнителями или его положение (черновик, архив, отменён). */
function SubPlace({ order, sub }: { order: OrderSummary; sub: SubOrderSummary }) {
  if (!sub.stage) return <SubOrderStateBadge sub={sub} />;
  const executors =
    sub.stage.executors.responsible &&
    sub.stage.executors.roles.length === 0 &&
    sub.stage.executors.users.length === 0
      ? shortName(order.responsible.fullName)
      : executorsLabel(sub.stage.executors);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 truncate" title={`${sub.stage.name} · ${executors}`}>
        {sub.stage.name}
        <span className="text-[13px] text-subtle"> · {executors}</span>
      </span>
      {sub.waitingForMe && <Badge tone="accent">Ваш</Badge>}
    </span>
  );
}

/** У заказа с подзаказами — строка на каждый: номер, этап, статус. */
const lines = (order: OrderSummary) => order.subOrders;
const several = (order: OrderSummary) => order.subOrders.length > 1;

const COLUMNS: Column<OrderSummary>[] = [
  {
    id: 'order',
    header: 'Заказ',
    width: 'minmax(200px, 2fr)',
    cell: (order) => (
      <span className="block min-w-0">
        <span className="flex items-baseline gap-2">
          <span className="tabular font-medium">{order.number}</span>
          {order.systemId && <span className="tabular text-xs text-subtle">{order.systemId}</span>}
        </span>
        <span className="block truncate text-[13px] text-subtle">{order.customer}</span>
      </span>
    ),
  },
  {
    id: 'stage',
    header: 'Этап',
    width: 'minmax(240px, 3fr)',
    cell: (order) => (
      <span className="flex flex-col gap-1">
        {lines(order).map((sub) => (
          <span key={sub.id} className="flex h-6 min-w-0 items-center gap-2">
            {several(order) && (
              <span className="tabular w-20 shrink-0 text-[13px] text-muted">{sub.number}</span>
            )}
            <SubPlace order={order} sub={sub} />
          </span>
        ))}
      </span>
    ),
  },
  {
    id: 'status',
    header: 'Статус',
    width: 'minmax(140px, 1fr)',
    cell: (order) => (
      <span className="flex flex-col gap-1">
        {lines(order).map((sub) => (
          <span key={sub.id} className="flex h-6 min-w-0 items-center">
            {sub.status ? (
              <StatusBadge status={sub.status} />
            ) : (
              <span className="text-subtle">—</span>
            )}
          </span>
        ))}
      </span>
    ),
  },
  {
    id: 'responsible',
    header: 'Ответственный',
    width: 'minmax(140px, 1fr)',
    cell: (order) => (
      <span className="block truncate text-[13px]" title={order.responsible.fullName}>
        {shortName(order.responsible.fullName)}
      </span>
    ),
  },
  {
    id: 'updated',
    header: 'Изменён',
    width: '140px',
    cell: (order) => (
      <span className="text-[13px] text-muted">{formatDateTime(order.updatedAt)}</span>
    ),
  },
];

type OrdersQuery = UseInfiniteQueryResult<
  InfiniteData<{ items: OrderSummary[]; nextBefore: number | null }>
>;

/** Таблица заказов с подгрузкой — для «Заказов» и «Моих задач». */
export function OrdersTable({
  query,
  empty,
}: {
  query: OrdersQuery;
  empty: { title: string; text?: string };
}) {
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  if (query.isPending) return <Loading />;
  if (query.isError) return <LoadError error={query.error} onRetry={() => void query.refetch()} />;
  if (items.length === 0) return <EmptyState {...empty} />;
  return (
    <div className="flex flex-col gap-3">
      <Table
        label="Заказы"
        columns={COLUMNS}
        rows={items}
        rowKey={(order) => order.id}
        rowHref={(order) => `/orders/${order.id}`}
      />
      {query.hasNextPage && (
        <div className="flex justify-center">
          <Button
            variant="ghost"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? 'Загрузка…' : 'Показать ещё'}
          </Button>
        </div>
      )}
    </div>
  );
}
