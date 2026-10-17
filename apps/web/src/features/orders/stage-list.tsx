import type { Order, OrderStage, SubOrder } from '@webmotiv/shared';
import { Archive, Ban } from 'lucide-react';
import { Badge } from '../../components/badge.tsx';
import { CARD, cx } from '../../components/ui.tsx';
import { formatDateTime, shortName } from '../../lib/format.ts';
import { executorsLabel } from '../stages/executor-picker.tsx';
import { StageMarker } from './order-status.tsx';
import {
  completedBy,
  inheritedStages,
  nextOptions,
  type StageState,
  stageState,
} from './sub-order.ts';

const STATE_TEXT: Record<StageState, string> = {
  done: 'пройден',
  active: 'сейчас здесь',
  pending: 'не пройден',
};

/**
 * Подпись этапа в пути подзаказа: кто его прошёл (или «у 33188» – прошёл родитель до появления
 * подзаказа), а впереди – кто его исполнители.
 */
export function stageCaption(
  order: Order,
  sub: SubOrder,
  stage: OrderStage,
  inherited: Map<number, string>,
): string {
  const own = stageState(sub, stage.id);
  const from = own === 'pending' ? inherited.get(stage.id) : undefined;
  if (from) return `у ${from}`;
  const done = own === 'done' ? completedBy(sub, stage.id) : null;
  if (done?.user) return shortName(done.user.fullName);
  const { executors } = stage;
  if (executors.responsible && executors.roles.length === 0 && executors.users.length === 0) {
    return shortName(order.responsible.fullName);
  }
  return executorsLabel(executors);
}

/** Этапы схемы заказа и путь выбранного подзаказа по ним; выбранный этап – справа. */
export function StageList({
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
  const lastMove = sub.moves.at(-1);
  const inherited = inheritedStages(order, sub);
  const current = order.stages.find((stage) => stage.id === sub.currentStageId);
  const nextNames =
    current && sub.state === 'active'
      ? nextOptions(order, current).map((option) => (option.id === null ? 'архив' : option.name))
      : [];
  return (
    <nav aria-label="Этапы заказа" className={cx(CARD, 'p-1.5')}>
      <ol className="flex flex-col gap-0.5">
        {order.stages.map((stage, index) => {
          const selected = stage.id === selectedId;
          const own = stageState(sub, stage.id);
          // Этап, пройденный родителем до появления подзаказа, – тоже пройден.
          const from = own === 'pending' ? inherited.get(stage.id) : undefined;
          const state = from ? 'done' : own;
          const last = index === order.stages.length - 1;
          return (
            <li key={stage.id} className="relative">
              {/* Линия между кружками – путь заказа. */}
              {(!last || sub.state === 'archived') && (
                <span
                  aria-hidden
                  className={cx(
                    'absolute top-9 bottom-[-6px] left-[22px] w-px',
                    state === 'done' ? 'bg-success/40' : 'bg-line',
                  )}
                />
              )}
              <button
                type="button"
                aria-current={selected ? 'step' : undefined}
                onClick={() => onSelect(stage.id)}
                className={cx(
                  'relative flex w-full cursor-pointer items-start gap-3 rounded-xl px-2.5 py-2 text-left transition-colors duration-100',
                  selected ? 'bg-row-hover' : 'hover:bg-row-hover',
                )}
              >
                <StageMarker state={state} number={index + 1} />
                <span className="min-w-0 flex-1">
                  <span
                    className={cx(
                      'block truncate text-sm',
                      state === 'pending' ? 'text-muted' : 'text-fg',
                      selected && 'font-medium',
                    )}
                  >
                    {stage.name}
                    <span className="sr-only">, {STATE_TEXT[state]}</span>
                  </span>
                  <span className="block truncate text-xs text-subtle">
                    {stageCaption(order, sub, stage, inherited)}
                  </span>
                </span>
                {state === 'active' && sub.waitingForMe && <Badge tone="accent">Ваш</Badge>}
              </button>
              {state === 'active' && nextNames.length > 1 && (
                <p className="mt-0.5 mb-1 ml-11 text-xs text-subtle">
                  Дальше: {nextNames.join(' или ')}
                </p>
              )}
            </li>
          );
        })}
        {sub.state === 'archived' && (
          <li className="flex items-start gap-3 px-2.5 py-2">
            <span
              aria-hidden
              className={cx(
                'grid size-6 shrink-0 place-items-center rounded-full',
                sub.cancelled ? 'bg-danger-soft text-danger' : 'bg-success-soft text-success',
              )}
            >
              {sub.cancelled ? (
                <Ban size={13} strokeWidth={2} />
              ) : (
                <Archive size={13} strokeWidth={2} />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-fg">{sub.cancelled ? 'Отменён' : 'Архив'}</span>
              {lastMove && (
                <span className="block truncate text-xs text-subtle">
                  {lastMove.actor ? `${shortName(lastMove.actor.fullName)}, ` : ''}
                  {formatDateTime(lastMove.at)}
                </span>
              )}
            </span>
          </li>
        )}
      </ol>
    </nav>
  );
}
