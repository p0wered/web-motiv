import type { OrderState, SubOrderSummary } from '@webmotiv/shared';
import { Badge } from '../../components/badge.tsx';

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
