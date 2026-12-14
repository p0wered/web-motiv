// Подзаказ в карточке: где он, что пройдено, кто что сделал – из его истории переходов.
import type { Order, OrderFile, OrderStage, SubOrder, SubOrderSummary } from '@webmotiv/shared';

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
