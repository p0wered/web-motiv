import type { Move, OrderStage, SubOrder } from '@webmotiv/shared';

type Part = Pick<SubOrder, 'id' | 'parentId' | 'moves'>;

export interface RouteSegment<T extends Part> {
  part: T;
  visits: Move[];
}

/**
 * В SQLite id перехода общий для всех частей заказа. Первый ход дочерней части
 * записывается в транзакции её создания. Последний ход родителя перед ним –
 * точное посещение, даже если время совпало или дочерняя часть начала с другого этапа.
 */
export function orderRoute<T extends Part>(parts: readonly T[], selected: T) {
  const byId = new Map(parts.map((part) => [part.id, part]));
  const origins = new Map<number, Move>();
  const children = new Map<number, T[]>();
  for (const part of parts) {
    const start = part.moves[0];
    if (!start || part.parentId === null) continue;
    const origin = byId.get(part.parentId)?.moves.findLast((move) => move.id < start.id);
    if (!origin) continue;
    origins.set(part.id, origin);
    const siblings = children.get(origin.id) ?? [];
    siblings.push(part);
    children.set(origin.id, siblings);
  }
  const segments: RouteSegment<T>[] = [{ part: selected, visits: selected.moves }];
  let child = selected;
  while (child.parentId !== null) {
    const parent = byId.get(child.parentId);
    const origin = origins.get(child.id);
    if (!origin || !parent) break;
    segments.unshift({
      part: parent,
      visits: parent.moves.slice(0, parent.moves.indexOf(origin) + 1),
    });
    child = parent;
  }
  return { segments, children };
}

// У развилки нет единственного «следующего по списку». Показываем однозначный
// участок до первой развилки/цикла, остальные варианты остаются в схеме.
export function routePlan<T extends Pick<OrderStage, 'id' | 'next' | 'toArchive'>>(
  stages: readonly T[],
  current: T | undefined,
) {
  const byId = new Map(stages.map((stage) => [stage.id, stage]));
  const path: T[] = [];
  const seen = new Set<number>();
  let step = current;
  while (step) {
    seen.add(step.id);
    const next = step.next[0];
    if (step.toArchive || step.next.length !== 1 || next === undefined || seen.has(next)) break;
    step = byId.get(next);
    if (step) path.push(step);
  }
  return { path, exit: step };
}
