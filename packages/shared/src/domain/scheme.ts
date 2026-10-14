// Схема – этапы и переходы между ними (REWORK.md §4.3). Проверка общая для сервера и редактора.

export interface SchemeStage {
  id: number;
  /** Этапы, на которые можно перейти отсюда. */
  next: readonly number[];
  /** Отсюда можно отправить в архив. */
  toArchive: boolean;
}

/**
 * Почему схема не годится – или `null`. Первый этап – вход; из каждого этапа должен быть путь
 * в архив, и до каждого – путь от первого. Циклы допустимы.
 */
export function schemeProblem(
  stages: readonly SchemeStage[],
  nameOf: (id: number) => string = (id) => `#${id}`,
): string | null {
  const first = stages[0];
  if (!first) return 'Добавьте хотя бы один этап';
  const byId = new Map(stages.map((stage) => [stage.id, stage]));

  for (const stage of stages) {
    if (stage.next.includes(stage.id)) return `«${nameOf(stage.id)}» ведёт сам в себя`;
    const unknown = stage.next.find((id) => !byId.has(id));
    if (unknown !== undefined) return `«${nameOf(stage.id)}» ведёт на этап не из этой схемы`;
    if (stage.next.length === 0 && !stage.toArchive) {
      return `С этапа «${nameOf(stage.id)}» некуда перейти`;
    }
  }

  const reachable = new Set<number>([first.id]);
  const queue = [first.id];
  while (queue.length > 0) {
    const stage = byId.get(queue.shift() ?? 0);
    for (const id of stage?.next ?? []) {
      if (!reachable.has(id)) {
        reachable.add(id);
        queue.push(id);
      }
    }
  }
  const lost = stages.find((stage) => !reachable.has(stage.id));
  if (lost) return `До этапа «${nameOf(lost.id)}» не дойти от первого`;

  // Обратный обход от архива: какие этапы могут до него добраться.
  const finishes = new Set(stages.filter((stage) => stage.toArchive).map((stage) => stage.id));
  let grew = true;
  while (grew) {
    grew = false;
    for (const stage of stages) {
      if (!finishes.has(stage.id) && stage.next.some((id) => finishes.has(id))) {
        finishes.add(stage.id);
        grew = true;
      }
    }
  }
  const stuck = stages.find((stage) => !finishes.has(stage.id));
  if (stuck) return `С этапа «${nameOf(stuck.id)}» заказ не дойдёт до архива`;
  return null;
}

/** Линейная схема: каждый этап ведёт на следующий, последний – в архив. */
export function linearScheme(ids: readonly number[]): SchemeStage[] {
  return ids.map((id, index) => {
    const following = ids[index + 1];
    return {
      id,
      next: following === undefined ? [] : [following],
      toArchive: following === undefined,
    };
  });
}
