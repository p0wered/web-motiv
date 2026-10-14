import { type OrderSort, type OrderSummary, plural, type SubOrderSummary } from '@webmotiv/shared';
import { ArrowDown, ArrowUp, CornerDownRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Badge } from '../../components/badge.tsx';
import { CARD, cx } from '../../components/ui.tsx';
import { formatDateTime, shortName } from '../../lib/format.ts';
import { executorsLabel } from '../stages/executor-picker.tsx';
import { StatusBadge } from '../statuses/status-badge.tsx';
import { SubOrderStateBadge } from './order-status.tsx';

export interface SortState {
  sort: OrderSort;
  dir: 'asc' | 'desc';
}

interface OrdersTableProps {
  items: OrderSummary[];
  /** Строка на подзаказ — без групп по заказу. */
  flat: boolean;
  label: string;
  /** Без сортировки заголовки — просто подписи (например, в «Моих задачах»). */
  sort?: SortState;
  onSort?: (sort: SortState) => void;
}

const GRID = {
  gridTemplateColumns:
    '140px minmax(150px, 1.3fr) minmax(200px, 2fr) minmax(130px, 1fr) minmax(120px, 1fr) 120px',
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
  <div role="cell" className={cx('min-w-0 px-2.5 py-2', className)}>
    {children}
  </div>
);

/** Цветная полоска у левого края строки — статус подзаказа видно сразу, строка спокойная. */
function Stripe({ sub }: { sub: SubOrderSummary }) {
  if (!sub.status) return null;
  return (
    <span
      aria-hidden
      data-status={sub.status.color}
      className="absolute top-2 bottom-2 left-0.5 w-[3px] rounded-full bg-(--st-dot)"
    />
  );
}

const ROW =
  'relative grid items-center rounded-lg text-sm text-fg transition-colors duration-100 ' +
  'hover:bg-row-hover focus-visible:bg-row-hover';

/**
 * Список заказов (REWORK.md §5.2): заказ с одним подзаказом — одна строка; с несколькими —
 * строка заказа и под ней строки подзаказов. В плоском режиме — строка на подзаказ: его номер
 * содержит номер заказа, поэтому связь не теряется.
 */
export function OrdersTable({ items, flat, label, sort, onSort }: OrdersTableProps) {
  return (
    <div className={cx(CARD, 'overflow-x-auto p-2')}>
      <div role="table" aria-label={label} className="min-w-[860px]">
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
                <GroupRows order={order} />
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
            // Повторный клик — обратный порядок; новая колонка — с привычного направления.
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
        {active && <Arrow aria-hidden size={13} strokeWidth={2} className="shrink-0" />}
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
  const href =
    sub && flat && sub.kind !== 'main'
      ? `/orders/${order.id}?sub=${sub.id}`
      : `/orders/${order.id}`;
  return (
    <Link to={href} role="row" className={cx(ROW, 'min-h-14')} style={GRID}>
      {sub && <Stripe sub={sub} />}
      <NumberCell number={sub?.number ?? order.number} systemId={order.systemId} />
      <Cell>
        <span className="block truncate">{order.customer}</span>
      </Cell>
      <Cell>{sub && <SubPlace order={order} sub={sub} />}</Cell>
      <Cell>{sub?.status ? <StatusBadge status={sub.status} /> : <Dash />}</Cell>
      <ResponsibleCell order={order} />
      <Cell className="text-[13px] text-muted">
        {formatDateTime(flat && sub ? sub.createdAt : order.createdAt)}
      </Cell>
    </Link>
  );
}

/** Заказ с подзаказами: строка заказа и под ней — строки подзаказов. */
function GroupRows({ order }: { order: OrderSummary }) {
  return (
    <div role="rowgroup" aria-label={`Заказ ${order.number}`}>
      <Link to={`/orders/${order.id}`} role="row" className={cx(ROW, 'min-h-12')} style={GRID}>
        <NumberCell number={order.number} systemId={order.systemId} />
        <Cell>
          <span className="block truncate">{order.customer}</span>
        </Cell>
        <Cell className="text-[13px] text-subtle">
          {order.subOrders.length}{' '}
          {plural(order.subOrders.length, ['подзаказ', 'подзаказа', 'подзаказов'])}
        </Cell>
        <Cell />
        <ResponsibleCell order={order} />
        <Cell className="text-[13px] text-muted">{formatDateTime(order.createdAt)}</Cell>
      </Link>
      {order.subOrders.map((sub) => (
        <Link
          key={sub.id}
          to={`/orders/${order.id}${sub.kind === 'main' ? '' : `?sub=${sub.id}`}`}
          role="row"
          className={cx(ROW, 'min-h-12')}
          style={GRID}
        >
          <Stripe sub={sub} />
          <Cell className="flex items-center gap-1.5 pl-4">
            <CornerDownRight
              aria-hidden
              size={13}
              strokeWidth={1.75}
              className="shrink-0 text-subtle"
            />
            <span className="tabular truncate text-[13px] text-muted">{sub.number}</span>
          </Cell>
          <Cell />
          <Cell>
            <SubPlace order={order} sub={sub} />
          </Cell>
          <Cell>{sub.status ? <StatusBadge status={sub.status} /> : <Dash />}</Cell>
          <Cell />
          <Cell />
        </Link>
      ))}
    </div>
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

const Dash = () => <span className="text-subtle">—</span>;
