import type { OrderSummary } from '@webmotiv/shared';
import { useOrders } from '../../api/orders.ts';
import { Page } from '../../components/page.tsx';
import { EmptyState, LoadError, Loading } from '../../components/status.tsx';
import { OrdersTable } from './orders-table.tsx';

/**
 * Мои задачи: подзаказы, которые сейчас на этапе вошедшего сотрудника. Этапов несколько —
 * группы по этапу.
 */
export function TasksPage() {
  const query = useOrders({ view: 'active', tasks: 'true', sort: 'stage', dir: 'asc', limit: 100 });
  const items = query.data?.items ?? [];
  const groups = new Map<string, OrderSummary[]>();
  for (const item of items) {
    const stage = item.subOrders[0]?.stage?.name ?? '—';
    groups.set(stage, [...(groups.get(stage) ?? []), item]);
  }

  return (
    <Page title="Мои задачи" description="Подзаказы, которые сейчас на вашем этапе">
      {query.isPending && <Loading />}
      {query.isError && <LoadError error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && items.length === 0 && <EmptyState title="Задач пока нет" />}
      {groups.size === 1 && <OrdersTable items={items} flat label="Мои задачи" />}
      {groups.size > 1 &&
        [...groups].map(([stage, rows]) => (
          <section key={stage} className="flex flex-col gap-2">
            <h2 className="flex items-baseline gap-2 px-1 text-sm font-semibold text-fg">
              {stage}
              <span className="tabular text-[13px] font-normal text-subtle">{rows.length}</span>
            </h2>
            <OrdersTable items={rows} flat label={`Мои задачи: ${stage}`} />
          </section>
        ))}
    </Page>
  );
}
