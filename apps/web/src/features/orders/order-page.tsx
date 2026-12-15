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
import type { EditState } from './stage-panel.tsx';
import { shownStatus } from './sub-order.ts';

export function OrderPage() {
  const id = Number(useParams().id);
  return <OrderView key={id} id={id} />;
}

function OrderView({ id }: { id: number }) {
  const [edits, setEdits] = useState<Record<number, EditState | undefined>>({});
  const order = useOrder(id);
  const users = useDirectory();
  const [params, setParams] = useSearchParams();

  const data = order.data;
  const sub =
    data?.subOrders.find((item) => String(item.id) === params.get('sub')) ?? data?.subOrders[0];

  const visit = sub?.moves.at(-1)?.id;
  const target = Number(params.get('stage'));
  const last = sub?.moves.findLast((move) => move.toStageId === target);
  const expanded =
    params.get('step') ??
    (target && target !== sub?.currentStageId
      ? last
        ? 'visit-' + last.id
        : 'plan-' + target
      : 'current');

  function select(partId: number, step?: string, stageId?: number | null) {
    const query = new URLSearchParams();
    if (partId !== data?.subOrders[0]?.id) query.set('sub', String(partId));
    if (step && step !== 'current') query.set('step', step);
    if (stageId) query.set('stage', String(stageId));
    setParams(query, { replace: true });
  }
  return (
    <Page
      width="order"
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
            onSubCreated={(subId) => select(subId)}
          />
        )
      }
    >
      {order.isPending && <Loading />}
      {order.isError && <LoadError error={order.error} onRetry={() => void order.refetch()} />}

      {data && sub && (
        <div className="grid min-w-0 items-start gap-6 @[54rem]/order:grid-cols-[minmax(0,1fr)_clamp(18rem,28cqw,23rem)]">
          <aside
            aria-label="Информация о заказе"
            className="min-w-0 @[54rem]/order:sticky @[54rem]/order:top-6 @[54rem]/order:col-start-2 @[54rem]/order:row-start-1 @[54rem]/order:max-h-[calc(100dvh-3rem)] @[54rem]/order:overflow-y-auto"
          >
            <OrderInfo order={data} />
          </aside>
          <div className="flex min-w-0 flex-col gap-6 @[54rem]/order:col-start-1 @[54rem]/order:row-start-1">
            {data.state === 'draft' && <DraftPanel order={data} />}
            {data.subOrders.length > 1 && (
              <div
                role="group"
                aria-label="Подзаказы"
                className={cx(CARD, 'flex flex-wrap gap-1 p-2')}
              >
                {data.subOrders.map((item) => {
                  // Как в списке заказов: у завершённого и отменённого статуса нет – полоска серая.
                  const status = shownStatus(item);
                  return (
                    <button
                      key={item.id}
                      type="button"

                      aria-pressed={item.id === sub.id}
                      onClick={() => select(item.id)}
                      className={cx(
                        'flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg pl-1.5 pr-3 py-1.5 text-left transition-colors duration-100',
                        item.id === sub.id ? 'bg-row-hover' : 'hover:bg-row-hover',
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
                            item.id === sub.id ? 'font-medium text-fg' : 'text-muted',
                          )}
                        >
                          {item.number}
                          {edits[item.moves.at(-1)?.id ?? -1] && (
                            <span className="ml-2 text-xs text-accent-text">Не сохранено</span>
                          )}
                        </span>
                        <span className="block max-w-48 truncate text-xs text-subtle">
                          {placeOf(data, item)}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            <StageList
              order={data}
              sub={sub}
              users={users.data ?? []}
              expanded={expanded}
              onExpand={(step, stageId) => select(sub.id, step, stageId)}
              onSelect={select}
              edit={visit !== undefined ? edits[visit] : undefined}
              onEdit={(edit) => {
                if (visit !== undefined)
                  setEdits((prev) =>
                    prev[visit] === edits[visit] ? { ...prev, [visit]: edit } : prev,
                  );
              }}
            />
            <OrderDocuments order={data} />
            {data.state !== 'draft' && <FinanceSection order={data} />}
            <OrderFeed order={data} />
          </div>
        </div>
      )}
    </Page>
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
