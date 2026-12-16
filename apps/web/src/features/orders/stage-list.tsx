import type { DirectoryUser, Move, Order, OrderStage, SubOrder } from '@webmotiv/shared';
import { ChevronDown, GitBranch, Archive, Ban, Check, ArrowUpRight } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { Badge } from '../../components/badge.tsx';
import { Section } from '../../components/section.tsx';
import { cx } from '../../components/ui.tsx';
import { formatDateTime } from '../../lib/format.ts';
import { statusColorProps } from '../statuses/status-color.ts';
import { orderRoute, routePlan } from './order-route.ts';
import { SubOrderStateBadge } from './order-status.tsx';
import { StagePanel, StageValuesView, stageExecutorsText, type EditState } from './stage-panel.tsx';
import { StatusField } from './sub-order-dialogs.tsx';
import { nextOptions, shownStatus, subOrderKind } from './sub-order.ts';
import './order-route.css';

function branchProps(part: SubOrder) {
  const status = shownStatus(part);
  const props = status && statusColorProps(status.color);
  return {
    ...props,
    style: {
      ...props?.style,
      '--branch': status ? 'var(--st-dot)' : 'var(--line-strong)',
    } as CSSProperties,
  };
}

interface Props {
  order: Order;
  sub: SubOrder;
  users: DirectoryUser[];
  onSelect: (id: number) => void;
  expanded: string;
  onExpand: (key: string, stageId: number | null) => void;
  edit: EditState | undefined;
  onEdit: (edit: EditState | undefined) => void;
}

function Transition({ move }: { move: Move }) {
  if (!move.comment) return null;
  return (
    <>
      <p className="whitespace-pre-wrap wrap-anywhere">
        {move.kind === 'return' && (
          <span className="block font-medium">Комментарий к возврату</span>
        )}
        {move.comment}
      </p>
      <hr className="my-1 border-line" />
    </>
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
      {kind === 'current' && move?.kind === 'return' && (
        <span className="inline-flex translate-y-px">
          <Badge tone="accent">Возврат</Badge>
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
        <ChevronDown
          size={15}
          className={cx('inline-arrow shrink-0 text-subtle', open && 'rotate-180')}
        />
      )}
    </>
  );
  return (
    <div className={'route-row ' + kind}>
      {onToggle ? (
        <button
          type="button"
          className="route-heading"
          aria-current={kind === 'current' ? 'step' : undefined}
          aria-expanded={open}
          onClick={onToggle}
        >
          {content}
        </button>
      ) : (
        <div className="route-heading">{content}</div>
      )}
      {branches}
      {children && (
        <div className="route-body" hidden={open === false}>
          {children}
        </div>
      )}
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
  if (sub.state === 'draft') return null;
  const { segments, children } = orderRoute(order.subOrders, sub);
  const stages = new Map(order.stages.map((stage) => [stage.id, stage]));
  const current = stages.get(sub.currentStageId ?? -1);
  const { path, exit } = routePlan(order.stages, current);
  const options = exit ? nextOptions(order, exit) : [];
  const several = order.subOrders.length > 1;
  const selected = sub.moves.at(-1);
  function toggle(key: string, stageId: number | null = null) {
    if (expanded === key) onExpand('closed', null);
    else onExpand(key, stageId);
  }
  function preview(stage: OrderStage, key: string, move?: Move, branches?: ReactNode) {
    const open = expanded === key;
    return (
      <RouteRow
        key={key}
        name={stage.name}
        move={move}
        kind={move ? 'past' : 'future'}
        branches={branches}
        open={open}
        onToggle={() => toggle(key, stage.id)}
      >
        {open && (
          <div className="mb-3 flex flex-col gap-2 rounded-lg bg-sunken p-4 text-[13px] text-muted">
            {move && <Transition move={move} />}
            {move?.actor && <p>На этап перевёл: {move.actor.fullName}</p>}
            <p>Исполнитель: {stageExecutorsText(order, stage)}</p>
            {stage.description && <p>{stage.description}</p>}
            {stage.fields.length > 0 && (
              <>
                <hr className="my-1 border-line" />
                {move?.stageValues === null ? (
                  <p>Данные этого прохождения не сохранились.</p>
                ) : (
                  <StageValuesView values={move?.stageValues ?? {}} stage={stage} users={users} />
                )}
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
      <div {...branchProps(part)} className="route-segment">
        {visits.map((move) => {
          const stage = move.toStageId === null ? undefined : stages.get(move.toStageId);
          const live = move === selected && part === sub && sub.state === 'active';
          const links = part === sub ? children.get(move.id) : undefined;
          const branches = links && (
            <div className="route-links">
              <svg aria-hidden="true" width="16" height="25">
                <path
                  d="M1 0 V14 A9 9 0 0 0 10 23 H16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                />
              </svg>
              {links.map((child) => (
                <button
                  type="button"
                  key={child.id}
                  {...branchProps(child)}
                  onClick={() => onSelect(child.id)}
                  title={formatDateTime(child.createdAt)}
                >
                  <GitBranch size={13} />
                  {child.number} · {subOrderKind(order, child)}{' '}
                  <ArrowUpRight size={13} className="inline-arrow" />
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
                  {move.comment && (
                    <p className="mb-3 rounded-lg bg-sunken px-3 py-2 text-[13px] whitespace-pre-wrap wrap-anywhere text-muted">
                      {move.comment}
                    </p>
                  )}
                </RouteRow>
              ) : live ? (
                <RouteRow
                  name={stage.name}
                  kind="current"
                  open={expanded === 'current'}
                  onToggle={() => toggle('current')}
                  move={move}
                  branches={branches}
                  extra={
                    sub.waitingForMe ? (
                      <span className="inline-flex translate-y-px">
                        <Badge tone="accent">Ваш этап</Badge>
                      </span>
                    ) : (
                      <Badge tone="accent">Сейчас</Badge>
                    )
                  }
                >
                  <StagePanel
                    transition={<Transition move={move} />}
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
                preview(stage, 'visit-' + move.id, move, branches)
              )}
            </div>
          );
        })}
        {next && (
          <div className="route-child" {...branchProps(next)}>
            <svg className="route-fork" width="36" height="20" aria-hidden="true">
              <path
                d="M1 0 A10 10 0 0 0 11 10 H23 A10 10 0 0 1 33 20"
                stroke="currentColor"
                fill="none"
                strokeWidth="2"
              />
            </svg>
            {segment(index + 1)}
          </div>
        )}
        {!next && (
          <>
            {path.map((stage) => preview(stage, 'plan-' + stage.id))}
            {options.length > 0 && (
              <RouteRow
                name={
                  options.length === 1 && options[0]?.id === null
                    ? 'Архив'
                    : 'Дальше: ' + options.map((option) => option.name).join(' или ')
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
          <div className="flex max-w-[60%] justify-end">
            <StatusField key={sub.id} order={order} sub={sub} />
          </div>
        ) : (
          <SubOrderStateBadge sub={sub} />
        )
      }
    >
      <div className="pl-2">{segment(0)}</div>
    </Section>
  );
}
