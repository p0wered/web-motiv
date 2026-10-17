// Подзаказ в карточке: где он, что пройдено, кто что сделал – из его истории переходов.
import type {
  Order,
  OrderFile,
  OrderStage,
  SubOrder,
  SubOrderSummary,
  UserRef,
} from '@webmotiv/shared';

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

/**
 * Статус, который показываем. У завершённого и отменённого подзаказа итог – в положении
 * («Завершён», «Отменён»), а последний рабочий статус ему противоречил бы – его не видно.
 */
export function shownStatus(
  sub: Pick<SubOrderSummary, 'state' | 'status'>,
): SubOrderSummary['status'] {
  return sub.state === 'archived' ? null : sub.status;
}

/** Этап, который показать по умолчанию: текущий, а в архиве – последний, где подзаказ был. */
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
    ...(stage.toArchive ? [{ id: null, name: 'Архив – заказ завершён' }] : []),
  ];
}

/** Документ: все версии одного файла, последняя – главная. */
export interface DocumentVersions {
  documentId: string;
  latest: OrderFile;
  /** От новых к старым; первая – `latest`. */
  versions: OrderFile[];
}

/** Версии файлов – в документы; порядок документов – по первой загрузке. */
export function documentsOf(files: readonly OrderFile[]): DocumentVersions[] {
  const byDocument = new Map<string, OrderFile[]>();
  for (const file of files) {
    byDocument.set(file.documentId, [...(byDocument.get(file.documentId) ?? []), file]);
  }
  return [...byDocument].map(([documentId, versions]) => {
    const sorted = [...versions].sort((a, b) => b.version - a.version);
    return { documentId, latest: sorted[0] as OrderFile, versions: sorted };
  });
}

/**
 * Этапы, которые родитель хвоста или выделения прошёл до того, как подзаказ появился, –
 * подзаказ «унаследовал» этот путь (REWORK.md §4.2).
 */
export function inheritedStages(order: Order, sub: SubOrder): Map<number, string> {
  const parent = order.subOrders.find((item) => item.id === sub.parentId);
  const inherited = new Map<number, string>();
  const start = sub.moves[0]?.toStageId;
  if (!parent) return inherited;
  // Путь родителя – до этапа, с которого начал подзаказ: дальше родитель шёл уже сам по себе.
  for (const move of parent.moves) {
    if (move.at > sub.createdAt || move.fromStageId === start) break;
    if (move.kind === 'forward' && move.fromStageId !== null) {
      inherited.set(move.fromStageId, parent.number);
    }
  }
  // Этапы, которые подзаказ прошёл сам, – уже его.
  for (const move of sub.moves) if (move.toStageId !== null) inherited.delete(move.toStageId);
  return inherited;
}
