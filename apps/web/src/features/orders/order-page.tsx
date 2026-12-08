import type { Order, SubOrder } from '@webmotiv/shared';
import { Play, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { isApiError } from '../../api/client.ts';
import { useDeleteDraft, useDirectory, useOrder, useStartOrder } from '../../api/orders.ts';
import { Button } from '../../components/button.tsx';
import { ConfirmDialog } from '../../components/dialog.tsx';
import { Page } from '../../components/page.tsx';
import { LoadError, Loading } from '../../components/status.tsx';
import { CARD, cx, Notice } from '../../components/ui.tsx';
import { statusColorProps } from '../statuses/status-color.ts';
import { FinanceSection } from './finance-section.tsx';
import { OrderActions } from './order-actions.tsx';
import { OrderDocuments } from './order-documents.tsx';
import { OrderFeed } from './order-history.tsx';
import { OrderInfo } from './order-info.tsx';
import { OrderStateBadge } from './order-status.tsx';
import { StageList } from './stage-list.tsx';
import { StagePanel } from './stage-panel.tsx';
import { defaultStageId, shownStatus } from './sub-order.ts';

/**
 * Карточка заказа (REWORK.md §5.3): переключатель подзаказов; слева – этапы схемы и путь
 * выбранного подзаказа, в центре – этап, финансы и лента, справа – заказ и его документы. Действия – меню в шапке. Выбор подзаказа и этапа хранится в адресе
 * (?sub=, ?stage=); по умолчанию – основной подзаказ на текущем этапе.
 */
export function OrderPage() {
  const id = Number(useParams().id);
  const order = useOrder(id);
  const users = useDirectory();
  const [params, setParams] = useSearchParams();

  const data = order.data;
  const sub =
    data?.subOrders.find((item) => String(item.id) === params.get('sub')) ?? data?.subOrders[0];
  const fallbackStage = data && sub ? defaultStageId(data, sub) : null;
  const stage =
    data?.stages.find((item) => String(item.id) === params.get('stage')) ??
    data?.stages.find((item) => item.id === fallbackStage);

  const select = (next: { sub?: number | undefined; stage?: number | undefined }) => {
    const query: Record<string, string> = {};
    if (next.sub !== undefined && next.sub !== data?.subOrders[0]?.id) query.sub = String(next.sub);
    if (next.stage !== undefined) query.stage = String(next.stage);
    setParams(query, { replace: true });
  };

  return (
    <Page
      title={data ? `Заказ ${data.number}` : 'Заказ'}
      badge={data && data.state !== 'active' && <OrderStateBadge state={data.state} />}
      back={{ to: data?.state === 'draft' ? '/orders?view=drafts' : '/orders', label: 'Заказы' }}
      actions={
        data &&
        sub && (
          <OrderActions
            order={data}
            sub={sub}
            users={users.data ?? []}
            onSubCreated={(subId) => select({ sub: subId })}
          />
        )
      }
    >
      {order.isPending && <Loading />}
      {order.isError && <LoadError error={order.error} onRetry={() => void order.refetch()} />}
      {data && data.state === 'draft' && <DraftPanel order={data} />}
      {data && data.subOrders.length > 1 && sub && (
        <SubOrderTabs
          order={data}
          selectedId={sub.id}
          onSelect={(subId) => select({ sub: subId })}
        />
      )}
      {data && sub && (
        <div className="grid items-start gap-6 lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)_320px]">
          {/* Прилипает только в три колонки: в две под ним идёт заказ во всю ширину. */}
          <div className="xl:sticky xl:top-6">
            <StageList
              order={data}
              sub={sub}
              selectedId={stage?.id ?? null}
              onSelect={(stageId) =>
                select({ sub: sub.id, stage: stageId === fallbackStage ? undefined : stageId })
              }
            />
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            {stage && (
              <StagePanel
                key={`${sub.id}-${stage.id}`}
                order={data}
                sub={sub}
                stage={stage}
                users={users.data ?? []}
                onMoved={() => select({ sub: sub.id })}
              />
            )}
            {data.state !== 'draft' && <FinanceSection order={data} />}
            <OrderFeed order={data} />
          </div>
          {/* Как этапы: прилипает только в три колонки. */}
          <div className="flex min-w-0 flex-col gap-6 lg:col-span-2 xl:sticky xl:top-6 xl:col-span-1">
            <OrderInfo order={data} sub={sub} />
            <OrderDocuments key={data.id} order={data} />
          </div>
        </div>
      )}
    </Page>
  );
}

/** Подзаказы заказа: полоска статуса (как в списке заказов), номер и где он сейчас. */
function SubOrderTabs({
  order,
  selectedId,
  onSelect,
}: {
  order: Order;
  selectedId: number;
  onSelect: (subId: number) => void;
}) {
  return (
    <div role="tablist" aria-label="Подзаказы" className={cx(CARD, 'flex flex-wrap gap-1 p-2')}>
      {order.subOrders.map((item) => {
        // Как в списке заказов: у завершённого и отменённого статуса нет – полоска серая.
        const status = shownStatus(item);
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={item.id === selectedId}
            onClick={() => onSelect(item.id)}
            className={cx(
              'flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg pl-1 pr-3 py-1.5 text-left transition-colors duration-100',
              item.id === selectedId ? 'bg-row-hover' : 'hover:bg-row-hover',
            )}
          >
            <span
              aria-hidden
              {...(status && statusColorProps(status.color))}
              className={cx(
                'w-[3px] shrink-0 self-stretch rounded-full',
                status ? 'bg-(--st-dot)' : 'bg-line-strong',
              )}
            />
            <span className="min-w-0">
              <span
                className={cx(
                  'tabular block text-sm',
                  item.id === selectedId ? 'font-medium text-fg' : 'text-muted',
                )}
              >
                {item.number}
              </span>
              <span className="block max-w-48 truncate text-xs text-subtle">
                {placeOf(order, item)}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function placeOf(order: Order, sub: SubOrder): string {
  if (sub.state === 'archived') return sub.cancelled ? 'Отменён' : 'Архив';
  return order.stages.find((stage) => stage.id === sub.currentStageId)?.name ?? 'Черновик';
}

/** Черновик виден только автору: запустить в работу или удалить. */
function DraftPanel({ order }: { order: Order }) {
  const navigate = useNavigate();
  const start = useStartOrder(order.id);
  const remove = useDeleteDraft(order.id);
  const [confirm, setConfirm] = useState<'start' | 'delete' | null>(null);
  const first = order.stages[0];
  const error = [start.error, remove.error].find(
    (item) => item && !(isApiError(item, 409) && item.code === 'version_conflict'),
  );

  return (
    <div className={cx(CARD, 'flex flex-wrap items-center gap-x-6 gap-y-3 pl-4 p-3')}>
      <div className="min-w-0 flex-1 basis-80">
        <p className="text-sm font-medium text-fg">Черновик – его видите только вы</p>
        <p className="mt-0.5 text-[13px] text-subtle">
          Когда всё готово, запустите заказ: он получит системный ID и встанет на этап «
          {first?.name ?? '–'}».
        </p>
      </div>
      {order.canStart && (
        <div className="flex flex-wrap gap-2">
          <Button variant="danger-ghost" icon={Trash2} onClick={() => setConfirm('delete')}>
            Удалить
          </Button>
          <Button variant="primary" icon={Play} onClick={() => setConfirm('start')}>
            Запустить
          </Button>
        </div>
      )}
      {error && <Notice tone="error">{error.message}</Notice>}
      <ConfirmDialog
        open={confirm === 'start'}
        onClose={() => setConfirm(null)}
        onConfirm={() =>
          start.mutate(
            { version: order.version },
            { onSuccess: () => setConfirm(null), onError: () => setConfirm(null) },
          )
        }
        title={`Запустить заказ ${order.number}?`}
        description="Заказ увидят исполнители его этапов."
        confirmLabel="Запустить"
        pending={start.isPending}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onClose={() => setConfirm(null)}
        onConfirm={() =>
          remove.mutate(order.version, {
            onSuccess: () => navigate('/orders?view=drafts', { replace: true }),
            onError: () => setConfirm(null),
          })
        }
        title={`Удалить черновик ${order.number}?`}
        description="Отменить удаление нельзя."
        confirmLabel="Удалить"
        tone="danger"
        pending={remove.isPending}
      />
    </div>
  );
}
