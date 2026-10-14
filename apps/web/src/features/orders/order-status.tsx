import type { OrderState, SubOrderSummary } from '@webmotiv/shared';
import { Check } from 'lucide-react';
import { Badge } from '../../components/badge.tsx';
import { cx } from '../../components/ui.tsx';
import type { StageState } from './sub-order.ts';

/** Положение заказа: черновик или архив; «в работе» метки не требует. */
export function OrderStateBadge({ state }: { state: OrderState }) {
  if (state === 'draft') return <Badge tone="accent">Черновик</Badge>;
  if (state === 'archived') return <Badge>В архиве</Badge>;
  return null;
}

/** Подзаказ не в работе: отменён или в архиве. */
export function SubOrderStateBadge({ sub }: { sub: Pick<SubOrderSummary, 'state' | 'cancelled'> }) {
  if (sub.state === 'draft') return <Badge tone="accent">Черновик</Badge>;
  if (sub.cancelled) return <Badge tone="danger">Отменён</Badge>;
  if (sub.state === 'archived') return <Badge tone="success">Завершён</Badge>;
  return null;
}

/** Кружок этапа: пройден – галочка, текущий – акцентом, впереди – номер. */
export function StageMarker({ state, number }: { state: StageState; number: number }) {
  return (
    <span
      aria-hidden
      className={cx(
        'tabular grid size-6 shrink-0 place-items-center rounded-full text-xs font-medium',
        state === 'done' && 'bg-success-soft text-success',
        state === 'active' && 'bg-accent text-accent-fg',
        state === 'pending' && 'border border-line-strong text-subtle',
      )}
    >
      {state === 'done' ? <Check size={13} strokeWidth={2.5} /> : number}
    </span>
  );
}
