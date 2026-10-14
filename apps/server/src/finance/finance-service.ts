// Финансы заказа (REWORK.md §4.8): оплаты и отгрузки. С этапами не связаны — правятся при любом
// положении заказа, по праву `finance.edit` (оно проверяется на маршрутах).
import {
  type createFinanceEntryRequestSchema,
  FINANCE_KIND_LABELS,
  toMinor,
  type updateFinanceEntryRequestSchema,
} from '@webmotiv/shared';
import { eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { AppDb, Tx } from '../db/db.ts';
import { currencies, files, financeEntries, subOrders } from '../db/schema.ts';
import { recordEvent } from '../events/event-log.ts';
import { fieldError, HttpError, notFound } from '../http/errors.ts';
import type { FilesService } from '../orders/files-service.ts';
import { type OrdersService, VERSION_CONFLICT, type Viewer } from '../orders/orders-service.ts';

type CreateInput = z.output<typeof createFinanceEntryRequestSchema>;
type UpdateInput = z.output<typeof updateFinanceEntryRequestSchema>;
type EntryRow = typeof financeEntries.$inferSelect;

/** «Оплата 12 500,00 RUB от 2026-10-13» — для журнала. */
function describe(row: Pick<EntryRow, 'kind' | 'amount' | 'date'>, code: string) {
  return {
    kind: FINANCE_KIND_LABELS[row.kind],
    amount: row.amount / 100,
    currency: code,
    date: row.date,
  };
}

export class FinanceService {
  private readonly db: AppDb;
  private readonly orders: OrdersService;
  private readonly files: FilesService;

  constructor(db: AppDb, orders: OrdersService, files: FilesService) {
    this.db = db;
    this.orders = orders;
    this.files = files;
  }

  /** Возвращает id заказа — чтобы ответить свежим заказом. */
  create(orderId: number, input: CreateInput, viewer: Viewer): number {
    this.db.transaction((tx) => {
      const { order } = this.orders.load(tx, orderId, viewer);
      const code = this.currencyCode(tx, input.currencyId, null);
      this.assertSubOrder(tx, orderId, input.subOrderId);
      const now = new Date();
      const row = tx
        .insert(financeEntries)
        .values({
          orderId,
          subOrderId: input.subOrderId,
          kind: input.kind,
          amount: toMinor(input.amount),
          currencyId: input.currencyId,
          date: input.date,
          comment: input.comment,
          createdBy: viewer.id,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
      this.orders.touchOrder(tx, order);
      recordEvent(tx, {
        actorId: viewer.id,
        action: 'order.finance_added',
        entityType: 'finance_entry',
        entityId: row.id,
        orderId,
        ip: viewer.ip,
        payload: { number: order.number, ...describe(row, code) },
      });
    });
    return orderId;
  }

  update(entryId: number, input: UpdateInput, viewer: Viewer): number {
    return this.db.transaction((tx) => {
      const { entry, order } = this.load(tx, entryId, viewer);
      if (entry.version !== input.version) {
        throw new HttpError(409, 'Запись уже изменил другой сотрудник — обновите страницу.', {
          code: VERSION_CONFLICT,
        });
      }
      const code = this.currencyCode(tx, input.currencyId, entry.currencyId);
      this.assertSubOrder(tx, order.id, input.subOrderId);
      const patch = {
        kind: input.kind,
        amount: toMinor(input.amount),
        currencyId: input.currencyId,
        date: input.date,
        comment: input.comment,
        subOrderId: input.subOrderId,
      };
      const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter(
        (key) => patch[key] !== entry[key],
      );
      if (changed.length === 0) return order.id;
      tx.update(financeEntries)
        .set({ ...patch, version: entry.version + 1, updatedAt: new Date() })
        .where(eq(financeEntries.id, entry.id))
        .run();
      this.orders.touchOrder(tx, order);
      const before = this.currencyCode(tx, entry.currencyId, entry.currencyId);
      recordEvent(tx, {
        actorId: viewer.id,
        action: 'order.finance_updated',
        entityType: 'finance_entry',
        entityId: entry.id,
        orderId: order.id,
        ip: viewer.ip,
        payload: {
          number: order.number,
          from: describe(entry, before),
          ...describe({ ...entry, ...patch }, code),
          changes: changed,
        },
      });
      return order.id;
    });
  }

  /** Удаление записи — вместе с её документами. */
  async delete(entryId: number, viewer: Viewer): Promise<number> {
    const fileIds = this.files.filesOfEntry(entryId);
    const orderId = this.db.transaction((tx) => {
      const { entry, order } = this.load(tx, entryId, viewer);
      const code = this.currencyCode(tx, entry.currencyId, entry.currencyId);
      tx.delete(files).where(eq(files.financeEntryId, entry.id)).run();
      tx.delete(financeEntries).where(eq(financeEntries.id, entry.id)).run();
      this.orders.touchOrder(tx, order);
      recordEvent(tx, {
        actorId: viewer.id,
        action: 'order.finance_deleted',
        entityType: 'finance_entry',
        entityId: entry.id,
        orderId: order.id,
        ip: viewer.ip,
        payload: { number: order.number, ...describe(entry, code), files: fileIds.length },
      });
      return order.id;
    });
    await this.files.removeFromDisk(fileIds);
    return orderId;
  }

  /** Запись и её заказ — если сотрудник видит заказ; иначе 404. */
  private load(tx: Tx, entryId: number, viewer: Viewer) {
    const entry = tx.select().from(financeEntries).where(eq(financeEntries.id, entryId)).get();
    if (!entry) throw notFound('Запись не найдена');
    try {
      return { entry, order: this.orders.load(tx, entry.orderId, viewer).order };
    } catch {
      throw notFound('Запись не найдена');
    }
  }

  /** Код валюты; архивную можно оставить у записи, но не выбрать заново. */
  private currencyCode(tx: Tx, currencyId: number, keep: number | null): string {
    const currency = tx.select().from(currencies).where(eq(currencies.id, currencyId)).get();
    if (!currency) throw fieldError('currencyId', 'Валюта не найдена');
    if (currency.archivedAt !== null && currencyId !== keep) {
      throw fieldError('currencyId', `Валюта ${currency.code} в архиве`);
    }
    return currency.code;
  }

  private assertSubOrder(tx: Tx, orderId: number, subOrderId: number | null): void {
    if (subOrderId === null) return;
    const sub = tx.select().from(subOrders).where(eq(subOrders.id, subOrderId)).get();
    if (!sub || sub.orderId !== orderId)
      throw fieldError('subOrderId', 'Подзаказ не из этого заказа');
  }
}
