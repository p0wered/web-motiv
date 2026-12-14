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
import { shortName } from '../../lib/format.ts';
import { Section } from '../../components/section.tsx';
import { FinanceSection } from './finance-section.tsx';
import { OrderActions } from './order-actions.tsx';
import { OrderDocuments } from './order-documents.tsx';
import { OrderFeed } from './order-history.tsx';
import { OrderInfo } from './order-info.tsx';
import { OrderStateBadge } from './order-status.tsx';
import { branchStyle, StageList } from './stage-list.tsx';
import type { EditState } from './stage-panel.tsx';
import { subOrderKind } from './sub-order.ts';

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
        : 'scheme-' + target
      : null);

  function select(partId: number, step?: string | null, stageId?: number | null) {
    const query = new URLSearchParams();
    if (partId !== data?.subOrders[0]?.id) query.set('sub', String(partId));
    if (step) query.set('step', step);
    if (stageId) query.set('stage', String(stageId));
    setParams(query, { replace: true });
  }
  return (
    <Page
      width="order"
      description={
        data &&
        [data.customer, shortName(data.responsible.fullName), data.systemId]
          .filter(Boolean)
          .join(' · ')
      }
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
        <>
          <OrderInfo order={data} />
          {data.state === 'draft' && <DraftPanel order={data} />}
          {data.subOrders.length > 1 && (
            <Section
              title="Подзаказы"
              aside={<span className="text-xs text-subtle">{data.subOrders.length}</span>}
            >
              <div
                role="group"
                aria-label="Подзаказы"
                className="grid gap-1.5 [grid-template-columns:repeat(auto-fit,minmax(min(100%,11rem),1fr))]"
              >
                {data.subOrders.map((item) => {
                  const active = item === sub;
                  const dirty = edits[item.moves.at(-1)?.id ?? -1];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => select(item.id)}
                      style={branchStyle(data, item)}
                      className={cx(
                        'flex cursor-pointer flex-col gap-1 rounded-xl px-3 py-2.5 text-left text-sm',
                        active
                          ? 'bg-[color-mix(in_srgb,var(--branch)_10%,var(--surface))] ring-1 ring-inset ring-[color-mix(in_srgb,var(--branch)_35%,transparent)]'
                          : 'hover:bg-row-hover',
                      )}
                    >
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span aria-hidden className="size-2 rounded-full bg-(--branch)" />
                        <span className="tabular font-semibold">{item.number}</span>
                        <span className="text-xs text-subtle">{subOrderKind(data, item)}</span>
                      </span>
                      <span className="text-[13px] wrap-anywhere text-muted">
                        {placeOf(data, item)}
                      </span>
                      {dirty && <span className="text-xs text-accent-text">Не сохранено</span>}
                    </button>
                  );
                })}
              </div>
            </Section>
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
        </>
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
