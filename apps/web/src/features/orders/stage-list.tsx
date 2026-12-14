import type { DirectoryUser, Move, Order, OrderStage, SubOrder } from '@webmotiv/shared';
import { ChevronDown, GitBranch, Undo2, Archive, Ban, Check, ArrowUpRight } from 'lucide-react';
import { type CSSProperties, type ReactNode } from 'react';
import { Badge } from '../../components/badge.tsx';
import { Section } from '../../components/section.tsx';
import { cx } from '../../components/ui.tsx';
import { formatDateTime, shortName } from '../../lib/format.ts';
import { orderRoute, routePlan } from './order-route.ts';
import { SubOrderStateBadge } from './order-status.tsx';
import { StagePanel, StageValuesView, stageExecutorsText, type EditState } from './stage-panel.tsx';
import { StatusField } from './sub-order-dialogs.tsx';
import { nextOptions, subOrderKind } from './sub-order.ts';
import './order-route.css';

const colors = [
  'var(--accent)',
  'var(--color-violet-500)',
  'var(--color-teal-600)',
  'var(--color-rose-500)',
  'var(--color-amber-600)',
];
export function branchStyle(order: Order, part: SubOrder) {
  return { '--branch': colors[order.subOrders.indexOf(part) % colors.length] } as CSSProperties;
}
interface Props {
  order: Order;
  sub: SubOrder;
  users: DirectoryUser[];
  onSelect: (id: number) => void;
  expanded: string | null;
  onExpand: (key: string | null, stageId: number | null) => void;
  edit: EditState | undefined;
  onEdit: (edit: EditState | undefined) => void;
}

function Transition({ move }: { move: Move }) {
  if (!move.comment) return null;
  return (
    <p className="mb-3 rounded-lg bg-sunken px-3 py-2 text-[13px] whitespace-pre-wrap wrap-anywhere text-muted">
      {move.kind === 'return' && move.actor && (
        <span className="block font-medium">{shortName(move.actor.fullName)}</span>
      )}
      {move.comment}
    </p>
  );
}

function RouteRow({
  name,
  move,
  kind,
  open,
  onToggle,
  children,
  extra,
  branches,
}: {
  name: string;
  move?: Move | undefined;
  kind: 'past' | 'current' | 'future' | 'archive';
  open?: boolean;
  onToggle?: () => void;
  children?: ReactNode;
  extra?: ReactNode;
  branches?: ReactNode;
}) {
  const content = (
    <>
      <span className="route-pin" aria-hidden>
        {kind === 'past' && <Check size={11} strokeWidth={3} />}
        {kind === 'archive' &&
          (move?.kind === 'cancel' ? <Ban size={13} /> : <Archive size={13} />)}
      </span>
      <span
        className={cx(
          'min-w-0 wrap-anywhere',
          kind === 'current' ? 'text-base font-semibold text-fg' : 'text-sm',
        )}
      >
        {name}
      </span>
      {move?.kind === 'return' && (
        <span className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
          <Undo2 size={13} />
          Возврат
        </span>
      )}
      {move?.kind === 'unarchive' && <Badge>Из архива</Badge>}
      {extra}
      {move && (
        <time dateTime={move.at} className="ml-auto text-xs text-subtle">
          {formatDateTime(move.at)}
        </time>
      )}
      {onToggle && (
        <ChevronDown size={15} className={cx('shrink-0 text-subtle', open && 'rotate-180')} />
      )}
    </>
  );
  return (
    <div className={'route-row ' + kind}>
      {onToggle ? (
        <button type="button" className="route-heading" aria-expanded={open} onClick={onToggle}>
          {content}
        </button>
      ) : (
        <div className="route-heading" aria-current={kind === 'current' ? 'step' : undefined}>
          {content}
        </div>
      )}
      {branches}
      {children && <div className="route-body">{children}</div>}
    </div>
  );
}

export function StageList({
  order,
  sub,
  users,
  onSelect,
  expanded,
  onExpand,
  edit,
  onEdit,
}: Props) {
  const { segments, children } = orderRoute(order.subOrders, sub);
  const stages = new Map(order.stages.map((stage) => [stage.id, stage]));
  const current = stages.get(sub.currentStageId ?? -1);
  const { path, exit } = routePlan(order.stages, current);
  const options = exit ? nextOptions(order, exit) : [];
  const several = order.subOrders.length > 1;
  const selected = sub.moves.at(-1);
  function preview(
    part: SubOrder,
    stage: OrderStage,
    key: string,
    move?: Move,
    branches?: ReactNode,
  ) {
    const open = expanded === key;
    return (
      <RouteRow
        key={key}
        name={stage.name}
        move={move}
        kind={move ? 'past' : 'future'}
        branches={branches}
        open={open}
        onToggle={() => onExpand(open ? null : key, open ? null : stage.id)}
      >
        {open && (
          <div className="mb-3 flex flex-col gap-2 rounded-lg bg-sunken p-3 text-[13px] text-muted">
            {move && <Transition move={move} />}
            {move?.actor && <p>На этап перевёл · {move.actor.fullName}</p>}
            <p>Исполнитель · {stageExecutorsText(order, stage)}</p>
            {stage.description && <p>{stage.description}</p>}
            {stage.fields.length > 0 && (
              <>
                {part.moves.filter((m) => m.toStageId === stage.id).length > 1 && (
                  <p className="text-xs text-subtle">
                    Последние сохранённые значения этапа за все посещения
                  </p>
                )}
                <StageValuesView sub={part} stage={stage} users={users} />
              </>
            )}
          </div>
        )}
      </RouteRow>
    );
  }
  function segment(index: number): ReactNode {
    const entry = segments[index];
    if (!entry) return null;
    const { part, visits } = entry;
    const next = segments[index + 1]?.part;
    return (
      <div style={branchStyle(order, part)} className="route-segment">
        {index === 0 && next && (
          <div className="route-label">
            <button type="button" onClick={() => onSelect(part.id)}>
              {part.number} · {subOrderKind(order, part)} <ArrowUpRight size={14} />
            </button>
          </div>
        )}
        {visits.map((move) => {
          const stage = move.toStageId === null ? undefined : stages.get(move.toStageId);
          const live = move === selected && part === sub && sub.state === 'active';
          const links = part === sub ? children.get(move.id) : undefined;
          const branches = links && (
            <div className="route-links">
              {links.map((child) => (
                <button
                  type="button"
                  key={child.id}
                  style={branchStyle(order, child)}
                  onClick={() => onSelect(child.id)}
                  title={formatDateTime(child.createdAt)}
                >
                  <GitBranch size={13} />
                  {child.number} · {subOrderKind(order, child)} <ArrowUpRight size={13} />
                </button>
              ))}
            </div>
          );
          return (
            <div key={move.id} className="route-visit">
              {!stage ? (
                <RouteRow
                  name={move.kind === 'cancel' ? 'Отменён' : 'Архив'}
                  kind="archive"
                  move={move}
                >
                  {move.comment && <Transition move={move} />}
                </RouteRow>
              ) : live ? (
                <RouteRow
                  name={stage.name}
                  kind="current"
                  move={move}
                  branches={branches}
                  extra={<Badge tone="accent">{sub.waitingForMe ? 'Ваш этап' : 'Сейчас'}</Badge>}
                >
                  <Transition move={move} />
                  <StagePanel
                    key={move.id}
                    order={order}
                    sub={sub}
                    stage={stage}
                    users={users}
                    onMoved={() => onSelect(sub.id)}
                    edit={edit}
                    onEdit={onEdit}
                  />
                </RouteRow>
              ) : (
                preview(part, stage, 'visit-' + move.id, move, branches)
              )}
            </div>
          );
        })}
        {next && (
          <div className="route-child" style={branchStyle(order, next)}>
            <div className="route-label fork">
              <svg viewBox="0 0 36 42" aria-hidden="true">
                <path
                  d="M1 0 C1 24 33 12 33 42"
                  stroke="currentColor"
                  fill="none"
                  strokeWidth="2"
                />
              </svg>
              <button type="button" onClick={() => onSelect(next.id)} disabled={next === sub}>
                {next.number} · {subOrderKind(order, next)}
                {next !== sub && <ArrowUpRight size={14} />}
              </button>
              <time className="ml-auto text-xs text-subtle" dateTime={next.createdAt}>
                {formatDateTime(next.createdAt)}
              </time>
            </div>
            {segment(index + 1)}
          </div>
        )}
        {!next && (
          <>
            {path.map((stage) => preview(sub, stage, 'plan-' + stage.id))}
            {options.length > 0 && (
              <RouteRow
                name={
                  options.length === 1 && options[0]?.id === null
                    ? 'Архив'
                    : 'Дальше · ' + options.map((option) => option.name).join(' или ')
                }
                kind="future"
              />
            )}
          </>
        )}
      </div>
    );
  }
  return (
    <Section
      title={several ? 'Маршрут ' + sub.number : 'Маршрут заказа'}
      aside={
        sub.state === 'active' ? (
          <div className="w-56 max-w-[60%]">
            <StatusField key={sub.id} order={order} sub={sub} />
          </div>
        ) : (
          <SubOrderStateBadge sub={sub} />
        )
      }
    >
      {sub.state !== 'draft' && segment(0)}
      <details
        className={cx('text-[13px]', sub.state !== 'draft' && 'mt-3 border-t border-line pt-3')}
        open={sub.state === 'draft' || expanded?.startsWith('scheme-')}
      >
        <summary className="w-fit cursor-pointer text-muted hover:text-accent-text">
          Вся схема · {order.template.name}
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          {order.stages.map((stage) => (
            <details
              key={stage.id}
              open={expanded === 'scheme-' + stage.id}
              className="rounded-lg bg-sunken px-3 py-2"
            >
              <summary className="cursor-pointer font-medium">{stage.name}</summary>
              <p className="mt-1 text-muted">{stageExecutorsText(order, stage)}</p>
              {stage.description && <p>{stage.description}</p>}
              {stage.fields.length > 0 && <StageValuesView sub={sub} stage={stage} users={users} />}
              <p className="mt-1 text-subtle">
                Дальше ·{' '}
                {nextOptions(order, stage)
                  .map((option) => option.name)
                  .join(' или ')}
              </p>
            </details>
          ))}
        </div>
      </details>
    </Section>
  );
}
