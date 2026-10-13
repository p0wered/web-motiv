// Подзаказ в карточке: где он, что пройдено, кто что сделал — из его истории переходов.
import type { Order, OrderStage, SubOrder, UserRef } from '@webmotiv/shared';

export type StageState = 'done' | 'active' | 'pending';

/** Этап текущий, пройденный (с него уходили вперёд) или ещё не пройденный. */
export function stageState(sub: SubOrder, stageId: number): StageState {
  if (sub.state === 'active' && sub.currentStageId === stageId) return 'active';
  const left = sub.moves.some(
    (move) => move.fromStageId === stageId && (move.kind === 'forward' || move.kind === 'cancel'),
  );
  return left ? 'done' : 'pending';
}

/** Кто и когда последним отметил этап «Готово». */
export function completedBy(
  sub: SubOrder,
  stageId: number,
): { user: UserRef | null; at: string } | null {
  const move = sub.moves.findLast(
    (item) => item.kind === 'forward' && item.fromStageId === stageId,
  );
  return move ? { user: move.actor, at: move.at } : null;
}

/** Этап, который показать по умолчанию: текущий, а в архиве — последний, где подзаказ был. */
export function defaultStageId(order: Order, sub: SubOrder): number | null {
  if (sub.currentStageId !== null) return sub.currentStageId;
  const last = sub.moves.findLast((move) => move.fromStageId !== null)?.fromStageId;
  return last ?? order.stages[0]?.id ?? null;
}

/** «Основной», «Выделение R», «Хвост 01». */
export function subOrderKind(order: Order, sub: SubOrder): string {
  if (sub.kind === 'main') return 'Основной';
  const suffix = sub.number.slice(order.number.length);
  return sub.kind === 'split' ? `Выделение ${suffix}` : `Хвост ${suffix.replace(/^.*-/, '')}`;
}

/** Куда можно перейти с этапа: этапы схемы и (если можно) архив. */
export function nextOptions(
  order: Order,
  stage: OrderStage,
): { id: number | null; name: string }[] {
  return [
    ...stage.next.flatMap((id) => {
      const target = order.stages.find((item) => item.id === id);
      return target ? [{ id, name: target.name }] : [];
    }),
    ...(stage.toArchive ? [{ id: null, name: 'Архив — заказ завершён' }] : []),
  ];
}
