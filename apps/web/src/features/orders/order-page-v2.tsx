// Эксперимент: вторая итерация раскладки карточки заказа (/orders/:id/v2) – смотрим рядом с
// текущей (order-page.tsx). Если приживётся – заменит её, если нет – файл и роут удаляются.
import type { Order, SubOrder } from '@webmotiv/shared';
import { Archive, Ban, Check } from 'lucide-react';
import { useId } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useDirectory, useOrder } from '../../api/orders.ts';
import { Page } from '../../components/page.tsx';
import { FlatSections } from '../../components/section.tsx';
import { LoadError, Loading } from '../../components/status.tsx';
import { CARD, cx } from '../../components/ui.tsx';
import { formatDateTime, shortName } from '../../lib/format.ts';
import { StatusBadge } from '../statuses/status-badge.tsx';
import { DocumentsSection } from './documents-section.tsx';
import { FinanceSection } from './finance-section.tsx';
import { OrderActions } from './order-actions.tsx';
import { OrderFeed } from './order-history.tsx';
import { InfoRow } from './order-info.tsx';
import { DraftPanel, placeOf } from './order-page.tsx';
import { OrderStateBadge, SubOrderStateBadge } from './order-status.tsx';
import { stageCaption } from './stage-list.tsx';
import { StagePanel } from './stage-panel.tsx';
import { StatusField } from './sub-order-dialogs.tsx';
import {
  defaultStageId,
  inheritedStages,
  nextOptions,
  shownStatus,
  type StageState,
  stageState,
  subOrderKind,
} from './sub-order.ts';

/**
 * Карточка заказа, вторая итерация – по образцу карточек записей в CRM и трекерах (Linear,
 * Shopify, Pipedrive), в бенто-блоках: два больших блока вместо россыпи мелких. Слева – панель
 * заказа: покупатель, комментарий, подзаказы, финансы, кто ведёт. Справа – выбранный подзаказ:
 * статус, путь по этапам полосой, этап, документы и лента.
 */
export function OrderPageV2() {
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
  const several = (data?.subOrders.length ?? 0) > 1;

  const select = (next: { sub?: number | undefined; stage?: number | undefined }) => {
    const query: Record<string, string> = {};
    if (next.sub !== undefined && next.sub !== data?.subOrders[0]?.id) query.sub = String(next.sub);
    if (next.stage !== undefined) query.stage = String(next.stage);
    setParams(query, { replace: true });
  };

  const actions = (scope: 'all' | 'order' | 'sub') =>
    data &&
    sub && (
      <OrderActions
        order={data}
        sub={sub}
        users={users.data ?? []}
        scope={scope}
        onSubCreated={(subId) => select({ sub: subId })}
      />
    );

  return (
    <Page
      title={data ? `Заказ ${data.number}` : 'Заказ'}
      description={data && sub && <StateBadge order={data} sub={sub} />}
      back={{ to: data?.state === 'draft' ? '/orders?view=drafts' : '/orders', label: 'Заказы' }}
      actions={actions(several ? 'order' : 'all')}
    >
      {order.isPending && <Loading />}
      {order.isError && <LoadError error={order.error} onRetry={() => void order.refetch()} />}
      {data && data.state === 'draft' && <DraftPanel order={data} />}
      {data && sub && (
        <FlatSections.Provider value>
          {/* Бенто: слева панель заказа, справа блоки выбранного подзаказа – путь, этап,
              документы, лента; заголовки разделов – внутри блоков, как в панели. */}
          <div className="grid items-start gap-6 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)]">
            <OrderPanel order={data} sub={sub} onSelect={(subId) => select({ sub: subId })} />
            <div className="flex min-w-0 flex-col gap-6">
              <div className={cx(BLOCK, 'flex flex-col gap-4')}>
                {several && (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="tabular text-base font-semibold tracking-[-0.01em] text-fg">
                        Подзаказ {sub.number}
                      </h2>
                      <p className="text-[13px] text-subtle">{subOrderKind(data, sub)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <SubOrderStatus order={data} sub={sub} />
                      {actions('sub')}
                    </div>
                  </div>
                )}
                <StagePath
                  order={data}
                  sub={sub}
                  selectedId={stage?.id ?? null}
                  onSelect={(stageId) =>
                    select({ sub: sub.id, stage: stageId === fallbackStage ? undefined : stageId })
                  }
                />
              </div>
              {stage && (
                <div className={BLOCK}>
                  <StagePanel
                    key={`${sub.id}-${stage.id}`}
                    order={data}
                    sub={sub}
                    stage={stage}
                    users={users.data ?? []}
                    onMoved={() => select({ sub: sub.id })}
                    readGrid
                  />
                </div>
              )}
              {data.state !== 'draft' && (
                <div className={BLOCK}>
                  <DocumentsSection order={data} sub={sub} />
                </div>
              )}
              <div className={BLOCK}>
                <OrderFeed order={data} />
              </div>
            </div>
          </div>
        </FlatSections.Provider>
      )}
    </Page>
  );
}

/** Бенто-блок карточки; разделы внутри – без своих блоков (FlatSections). */
const BLOCK = cx(CARD, 'p-5 lg:p-6');

/** Под номером – положение, если заказ не просто в работе. */
function StateBadge({ order, sub }: { order: Order; sub: SubOrder }) {
  // Подзаказ один – его итог («Завершён», «Отменён») и есть итог заказа.
  if (order.state === 'draft' || order.subOrders.length > 1 || sub.state === 'active') {
    return <OrderStateBadge state={order.state} />;
  }
  return <SubOrderStateBadge sub={sub} />;
}

/** Статус подзаказа; у завершённого и отменённого вместо него – итог. */
function SubOrderStatus({ order, sub }: { order: Order; sub: SubOrder }) {
  if (sub.state === 'archived') return <SubOrderStateBadge sub={sub} />;
  return <StatusField order={order} sub={sub} compact />;
}

/** Блок панели заказа: между блоками – тонкая линия. */
const PANEL_BLOCK = 'py-5 first:pt-0 last:pb-0';

/** Панель заказа: всё, что общее для его частей. */
function OrderPanel({
  order,
  sub,
  onSelect,
}: {
  order: Order;
  sub: SubOrder;
  onSelect: (subId: number) => void;
}) {
  const several = order.subOrders.length > 1;
  return (
    // Панель прилипает: баланс и подзаказы видны, пока листаешь этап и ленту.
    <aside
      aria-label="Заказ"
      className={cx(
        BLOCK,
        'flex min-w-0 flex-col divide-y divide-line lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto',
      )}
    >
      <div className={cx(PANEL_BLOCK, 'flex flex-col gap-3')}>
        <div>
          <p className="text-lg leading-snug font-semibold tracking-[-0.01em] break-words text-fg">
            {order.customer}
          </p>
          <p className="mt-0.5 text-[13px] text-subtle">
            <span className="tabular">{order.systemId ?? 'ID – при запуске'}</span> ·{' '}
            {order.template.name}
          </p>
        </div>
        {/* Подзаказ один – его статус и есть статус заказа: он здесь, под покупателем. */}
        {!several && order.state !== 'draft' && <SubOrderStatus order={order} sub={sub} />}
        {order.comment && (
          <p className="text-sm break-words whitespace-pre-wrap text-muted">{order.comment}</p>
        )}
      </div>
      {several && (
        <div className={PANEL_BLOCK}>
          <SubOrderList order={order} selectedId={sub.id} onSelect={onSelect} />
        </div>
      )}
      {order.state !== 'draft' && (
        <div className={PANEL_BLOCK}>
          <FinanceSection order={order} collapsible />
        </div>
      )}
      <dl className={cx(PANEL_BLOCK, 'flex flex-col gap-3')}>
        <InfoRow label="Ответственный">{order.responsible.fullName}</InfoRow>
        <InfoRow label="Создан">
          {formatDateTime(order.createdAt)} · {shortName(order.createdBy.fullName)}
        </InfoRow>
      </dl>
    </aside>
  );
}

/** Части заказа: где каждая сейчас и её статус; выбранная – справа. */
function SubOrderList({
  order,
  selectedId,
  onSelect,
}: {
  order: Order;
  selectedId: number;
  onSelect: (subId: number) => void;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2">
      <h2 id={titleId} className="text-sm font-semibold tracking-[-0.01em] text-fg">
        Подзаказы
      </h2>
      <div
        role="tablist"
        aria-labelledby={titleId}
        aria-orientation="vertical"
        className="-mx-2 flex flex-col gap-0.5"
      >
        {order.subOrders.map((item) => {
          const selected = item.id === selectedId;
          const status = shownStatus(item);
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onSelect(item.id)}
              className={cx(
                'flex cursor-pointer flex-col gap-0.5 rounded-xl px-2 py-1.5 text-left transition-colors duration-100',
                selected ? 'bg-row-hover' : 'hover:bg-row-hover',
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span
                  className={cx('tabular text-sm', selected ? 'font-medium text-fg' : 'text-muted')}
                >
                  {item.number}
                </span>
                {status ? <StatusBadge status={status} /> : <SubOrderStateBadge sub={item} />}
              </span>
              <span className="truncate text-xs text-subtle">{placeOf(order, item)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

const STATE_TEXT: Record<StageState, string> = {
  done: 'пройден',
  active: 'сейчас здесь',
  pending: 'не пройден',
};

const BAR: Record<StageState, string> = {
  done: 'bg-success/45',
  active: 'bg-accent',
  pending: 'bg-line',
};

/**
 * Путь подзаказа полосой: этапы схемы слева направо, пройденные – зелёным, текущий – акцентом.
 * Клик по этапу показывает его ниже; дальше по ветке – подпись под полосой.
 */
function StagePath({
  order,
  sub,
  selectedId,
  onSelect,
}: {
  order: Order;
  sub: SubOrder;
  selectedId: number | null;
  onSelect: (stageId: number) => void;
}) {
  const inherited = inheritedStages(order, sub);
  const current = order.stages.find((stage) => stage.id === sub.currentStageId);
  const next =
    current && sub.state === 'active'
      ? nextOptions(order, current).map((option) => (option.id === null ? 'архив' : option.name))
      : [];
  const lastMove = sub.moves.at(-1);

  return (
    <nav aria-label="Этапы подзаказа" className="flex flex-col gap-1.5">
      {/* Узко – этапы переносятся на вторую строку, а не уезжают за край. */}
      <ol className="-mx-1.5 grid grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-y-1">
        {order.stages.map((stage) => {
          const own = stageState(sub, stage.id);
          const state: StageState = own === 'pending' && inherited.has(stage.id) ? 'done' : own;
          const selected = stage.id === selectedId;
          const mine = state === 'active' && sub.waitingForMe;
          return (
            <li key={stage.id} className="min-w-0">
              <button
                type="button"
                aria-current={selected ? 'step' : undefined}
                title={stage.name}
                onClick={() => onSelect(stage.id)}
                className={cx(
                  'flex w-full cursor-pointer flex-col gap-2 rounded-xl px-1.5 py-2 text-left transition-colors duration-100',
                  selected ? 'bg-row-hover' : 'hover:bg-row-hover',
                )}
              >
                <span aria-hidden className={cx('h-1 w-full rounded-full', BAR[state])} />
                <span className="min-w-0">
                  <span
                    className={cx(
                      'flex items-center gap-1 text-[13px]',
                      state === 'pending' ? 'text-muted' : 'text-fg',
                      (selected || state === 'active') && 'font-medium',
                    )}
                  >
                    {state === 'done' && (
                      <Check
                        aria-hidden
                        size={13}
                        strokeWidth={2.5}
                        className="shrink-0 text-success"
                      />
                    )}
                    <span className="truncate">{stage.name}</span>
                    <span className="sr-only">, {STATE_TEXT[state]}</span>
                  </span>
                  <span
                    className={cx(
                      'block truncate text-xs',
                      mine ? 'text-accent-text' : 'text-subtle',
                    )}
                  >
                    {mine ? 'ждёт вас' : stageCaption(order, sub, stage, inherited)}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
        {sub.state === 'archived' && (
          <li className="min-w-0">
            <div className="flex flex-col gap-2 px-1.5 py-2">
              <span
                aria-hidden
                className={cx(
                  'h-1 w-full rounded-full',
                  sub.cancelled ? 'bg-danger/60' : 'bg-success/45',
                )}
              />
              <span className="min-w-0">
                <span className="flex items-center gap-1 text-[13px] font-medium text-fg">
                  {sub.cancelled ? (
                    <Ban aria-hidden size={13} strokeWidth={2} className="shrink-0 text-danger" />
                  ) : (
                    <Archive
                      aria-hidden
                      size={13}
                      strokeWidth={2}
                      className="shrink-0 text-success"
                    />
                  )}
                  {sub.cancelled ? 'Отменён' : 'Архив'}
                </span>
                {lastMove && (
                  <span className="block truncate text-xs text-subtle">
                    {formatDateTime(lastMove.at)}
                  </span>
                )}
              </span>
            </div>
          </li>
        )}
      </ol>
      {next.length > 1 && (
        <p className="px-0.5 text-xs text-subtle">
          После «{current?.name}»: {next.join(' или ')}
        </p>
      )}
    </nav>
  );
}
