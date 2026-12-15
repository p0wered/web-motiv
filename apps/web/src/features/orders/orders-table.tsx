import { type OrderSort, type OrderSummary, plural, type SubOrderSummary } from '@webmotiv/shared';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Badge } from '../../components/badge.tsx';
import { gridMinWidth } from '../../components/table.tsx';
import { CARD, cx } from '../../components/ui.tsx';
import { formatDateTime, shortName } from '../../lib/format.ts';
import { executorsLabel } from '../stages/executor-picker.tsx';
import { StatusBadge } from '../statuses/status-badge.tsx';
import { statusColorProps } from '../statuses/status-color.ts';
import { SubOrderStateBadge } from './order-status.tsx';
import { shownStatus } from './sub-order.ts';

export interface SortState {
  sort: OrderSort;
  dir: 'asc' | 'desc';
}

interface OrdersTableProps {
  items: OrderSummary[];
  /** Строка на подзаказ – без групп по заказу. */
  flat: boolean;
  label: string;
  /** Без сортировки заголовки – просто подписи (например, в «Моих задачах»). */
  sort?: SortState;
  onSort?: (sort: SortState) => void;
}

const GRID = {
  gridTemplateColumns:
    '140px minmax(150px, 1.3fr) minmax(200px, 2fr) minmax(150px, 1.2fr) minmax(120px, 0.8fr) 120px',
};

const COLUMNS: { id: string; header: string; sort?: OrderSort }[] = [
  { id: 'number', header: 'Номер', sort: 'number' },
  { id: 'customer', header: 'Покупатель', sort: 'customer' },
  { id: 'stage', header: 'Этап', sort: 'stage' },
  { id: 'status', header: 'Статус', sort: 'status' },
  { id: 'responsible', header: 'Ответственный' },
  { id: 'created', header: 'Создан', sort: 'created' },
];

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
      <span className="min-w-0">
        <span className="block truncate">{sub.stage.name}</span>
        <span className="block truncate text-[13px] text-subtle">{executors}</span>
      </span>
      {sub.waitingForMe && <Badge tone="accent">Ваш</Badge>}
    </span>
  );
}

const Cell = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <div role="cell" className={cx('min-w-0 pl-4 pr-2.5 py-2', className)}>
    {children}
  </div>
);

/**
 * Цветная полоска у левого края строки – статус подзаказа видно сразу, строка спокойная.
 * У заказа с несколькими подзаказами полоска делится на отрезки – по одному на подзаказ.
 */
function Stripe({ subs }: { subs: SubOrderSummary[] }) {
  const statuses = subs.map(shownStatus);
  if (!statuses.some(Boolean)) return null;
  return (
    <span aria-hidden className="absolute top-2 bottom-2 left-0.5 flex w-[3px] flex-col gap-0.5">
      {subs.map((sub, index) => {
        const status = statuses[index];
        return (
          <span
            key={sub.id}
            {...(status && statusColorProps(status.color))}
            className={cx('flex-1 rounded-full', status ? 'bg-(--st-dot)' : 'bg-line-strong')}
          />
        );
      })}
    </span>
  );
}

const ROW =
  'relative grid items-center rounded-lg text-sm text-fg transition-colors duration-100 ' +
  'hover:bg-row-hover focus-visible:bg-row-hover';

/**
 * Список заказов (REWORK.md §5.2): строка на заказ; у заказа с несколькими подзаказами этапы
 * и статусы – сводкой, выбор подзаказа – в карточке. В плоском режиме – строка на подзаказ:
 * его номер содержит номер заказа, поэтому связь не теряется.
 */
export function OrdersTable({ items, flat, label, sort, onSort }: OrdersTableProps) {
  return (
    <div className={cx(CARD, 'overflow-x-auto p-2')}>
      <div
        role="table"
        aria-label={label}
        style={{ minWidth: gridMinWidth(GRID.gridTemplateColumns) }}
      >
        <div role="rowgroup" className="mb-1">
          <div role="row" className="grid h-8 items-center rounded-lg bg-sunken" style={GRID}>
            {COLUMNS.map((column) => (
              <HeaderCell key={column.id} column={column} sort={sort} onSort={onSort} />
            ))}
          </div>
        </div>
        <div role="rowgroup">
          {items.map((order, index) => (
            <div
              key={flat ? `${order.id}-${order.subOrders[0]?.id}` : order.id}
              className={cx(
                'relative',
                index < items.length - 1 &&
                  'after:absolute after:inset-x-2.5 after:bottom-0 after:h-px after:bg-line',
              )}
            >
              {flat || order.subOrders.length <= 1 ? (
                <SingleRow order={order} flat={flat} />
              ) : (
                <SummaryRow order={order} />
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function HeaderCell({
  column,
  sort,
  onSort,
}: {
  column: (typeof COLUMNS)[number];
  sort: SortState | undefined;
  onSort: ((sort: SortState) => void) | undefined;
}) {
  const active = sort && column.sort === sort.sort;
  if (!column.sort || !onSort || !sort) {
    return (
      <div role="columnheader" className="truncate px-2.5 text-[13px] text-subtle">
        {column.header}
      </div>
    );
  }
  const Arrow = sort.dir === 'asc' ? ArrowUp : ArrowDown;
  const key = column.sort;
  return (
    <div
      role="columnheader"
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className="min-w-0 px-1"
    >
      <button
        type="button"
        onClick={() =>
          onSort({
            sort: key,
            // Повторный клик – обратный порядок; новая колонка – с привычного направления.
            dir: active
              ? sort.dir === 'asc'
                ? 'desc'
                : 'asc'
              : key === 'created'
                ? 'desc'
                : 'asc',
          })
        }
        className={cx(
          'flex h-7 max-w-full cursor-pointer items-center gap-1 rounded-md px-1.5 text-[13px] transition-colors duration-100 hover:text-fg',
          active ? 'font-medium text-fg' : 'text-subtle',
        )}
      >
        <span className="truncate">{column.header}</span>
        {active && (
          <Arrow aria-hidden size={13} strokeWidth={2} className="inline-arrow shrink-0" />
        )}
      </button>
    </div>
  );
}

function NumberCell({ number, systemId }: { number: string; systemId: string | null }) {
  return (
    <Cell>
      <span className="tabular block truncate font-medium">{number}</span>
      {systemId && <span className="tabular block text-xs text-subtle">{systemId}</span>}
    </Cell>
  );
}

/** Одна строка: заказ без подзаказов или подзаказ в плоском списке. */
function SingleRow({ order, flat }: { order: OrderSummary; flat: boolean }) {
  const sub = order.subOrders[0];
  const status = sub && shownStatus(sub);
  const href =
    sub && flat && sub.kind !== 'main'
      ? `/orders/${order.id}?sub=${sub.id}`
      : `/orders/${order.id}`;
  return (
    <Link to={href} role="row" className={cx(ROW, 'min-h-14')} style={GRID}>
      {sub && <Stripe subs={[sub]} />}
      <NumberCell number={sub?.number ?? order.number} systemId={order.systemId} />
      <Cell>
        <span className="block truncate">{order.customer}</span>
      </Cell>
      <Cell>{sub && <SubPlace order={order} sub={sub} />}</Cell>
      <Cell>{status ? <StatusBadge status={status} /> : <Dash />}</Cell>
      <ResponsibleCell order={order} />
      <Cell className="text-[13px] text-muted">
        {formatDateTime(flat && sub ? sub.createdAt : order.createdAt)}
      </Cell>
    </Link>
  );
}

/**
 * Заказ с несколькими подзаказами – одной строкой: этапы и статусы подзаказов сводкой
 * (первый статус и «+N»), отрезки полоски – по подзаказу. Выбор подзаказа – в карточке.
 */
function SummaryRow({ order }: { order: OrderSummary }) {
  const subs = order.subOrders;
  const stages = [...new Set(subs.flatMap((sub) => (sub.stage ? [sub.stage.name] : [])))];
  const statuses = [
    ...new Map(
      subs.flatMap((sub) => {
        const shown = shownStatus(sub);
        return shown ? [[shown.id, shown] as const] : [];
      }),
    ).values(),
  ];
  const [status, ...otherStatuses] = statuses;
  // Карточка открывается сразу на подзаказе, который ждёт вошедшего.
  const mine = subs.find((sub) => sub.waitingForMe);
  const href =
    mine && mine.kind !== 'main' ? `/orders/${order.id}?sub=${mine.id}` : `/orders/${order.id}`;
  return (
    <Link to={href} role="row" className={cx(ROW, 'min-h-14')} style={GRID}>
      <Stripe subs={subs} />
      <NumberCell number={order.number} systemId={order.systemId} />
      <Cell>
        <span className="block truncate">{order.customer}</span>
      </Cell>
      <Cell>
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0">
            {stages.length > 0 && (
              <span className="block truncate" title={stages.join(', ')}>
                {stages.join(', ')}
              </span>
            )}
            <span className="block truncate text-[13px] text-subtle">
              {subs.length} {plural(subs.length, ['подзаказ', 'подзаказа', 'подзаказов'])}
            </span>
          </span>
          {mine && <Badge tone="accent">Ваш</Badge>}
        </span>
      </Cell>
      <Cell>
        {status ? (
          <span
            className="flex min-w-0 items-center gap-1"
            title={
              otherStatuses.length > 0 ? statuses.map((item) => item.name).join(', ') : undefined
            }
          >
            <span className="min-w-0">
              <StatusBadge status={status} />
            </span>
            {otherStatuses.length > 0 && (
              <Badge>
                <span aria-hidden>+{otherStatuses.length}</span>
                <span className="sr-only">
                  ещё: {otherStatuses.map((item) => item.name).join(', ')}
                </span>
              </Badge>
            )}
          </span>
        ) : (
          <Dash />
        )}
      </Cell>
      <ResponsibleCell order={order} />
      <Cell className="text-[13px] text-muted">{formatDateTime(order.createdAt)}</Cell>
    </Link>
  );
}

function ResponsibleCell({ order }: { order: OrderSummary }) {
  return (
    <Cell>
      <span className="block truncate text-[13px]" title={order.responsible.fullName}>
        {shortName(order.responsible.fullName)}
      </span>
    </Cell>
  );
}

const Dash = () => <span className="text-subtle">–</span>;
