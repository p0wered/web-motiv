// Валюты финансовых записей (REWORK.md §4.8). На чистой установке – только рубль.
import {
  type createCurrencyRequestSchema,
  type Currency,
  type CurrencyRef,
  DEFAULT_CURRENCY,
  type updateCurrencyRequestSchema,
} from '@webmotiv/shared';
import { asc, count, eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { AppDb, Tx } from '../db/db.ts';
import { currencies, financeEntries } from '../db/schema.ts';
import { recordEvent } from '../events/event-log.ts';
import { fieldError, HttpError, notFound } from '../http/errors.ts';
import type { Actor } from '../users/users-service.ts';

type CreateCurrencyInput = z.output<typeof createCurrencyRequestSchema>;
type UpdateCurrencyInput = z.output<typeof updateCurrencyRequestSchema>;

/** Рубль – если валют ещё нет совсем (при запуске сервера). */
export function ensureDefaultCurrency(db: AppDb): void {
  if ((db.select({ count: count() }).from(currencies).get()?.count ?? 0) > 0) return;
  const now = new Date();
  db.insert(currencies)
    .values({ ...DEFAULT_CURRENCY, createdAt: now, updatedAt: now })
    .run();
}

export function currencyRefs(db: Tx | AppDb): Map<number, CurrencyRef> {
  return new Map(
    db
      .select()
      .from(currencies)
      .all()
      .map((row) => [row.id, { id: row.id, code: row.code, name: row.name }]),
  );
}

export class CurrenciesService {
  private readonly db: AppDb;

  constructor(db: AppDb) {
    this.db = db;
  }

  list(): Currency[] {
    const usage = new Map(
      this.db
        .select({ id: financeEntries.currencyId, count: count() })
        .from(financeEntries)
        .groupBy(financeEntries.currencyId)
        .all()
        .map((row) => [row.id, row.count]),
    );
    return this.db
      .select()
      .from(currencies)
      .orderBy(asc(currencies.id))
      .all()
      .map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        archived: row.archivedAt !== null,
        usage: usage.get(row.id) ?? 0,
      }));
  }

  get(id: number): Currency {
    const currency = this.list().find((item) => item.id === id);
    if (!currency) throw notFound('Валюта не найдена');
    return currency;
  }

  create(input: CreateCurrencyInput, actor: Actor): Currency {
    const id = this.db.transaction((tx) => {
      const taken = tx.select().from(currencies).where(eq(currencies.code, input.code)).get();
      if (taken) throw fieldError('code', 'Такая валюта уже есть');
      const now = new Date();
      const row = tx
        .insert(currencies)
        .values({ code: input.code, name: input.name, createdAt: now, updatedAt: now })
        .returning()
        .get();
      recordEvent(tx, {
        actorId: actor.id,
        action: 'currency.created',
        entityType: 'currency',
        entityId: row.id,
        ip: actor.ip,
        payload: { code: row.code, name: row.name },
      });
      return row.id;
    });
    return this.get(id);
  }

  update(id: number, input: UpdateCurrencyInput, actor: Actor): Currency {
    this.db.transaction((tx) => {
      const current = tx.select().from(currencies).where(eq(currencies.id, id)).get();
      if (!current) throw notFound('Валюта не найдена');
      const now = new Date();
      if (input.archived !== undefined && input.archived !== (current.archivedAt !== null)) {
        if (input.archived) {
          const active = tx
            .select({ id: currencies.id, archivedAt: currencies.archivedAt })
            .from(currencies)
            .all()
            .filter((row) => row.archivedAt === null);
          if (active.length <= 1) {
            throw new HttpError(409, 'Нужна хотя бы одна действующая валюта.');
          }
        }
        tx.update(currencies)
          .set({ archivedAt: input.archived ? now : null, updatedAt: now })
          .where(eq(currencies.id, id))
          .run();
        recordEvent(tx, {
          actorId: actor.id,
          action: input.archived ? 'currency.archived' : 'currency.restored',
          entityType: 'currency',
          entityId: id,
          ip: actor.ip,
          payload: { code: current.code },
        });
        return;
      }
      if (input.name === undefined || input.name === current.name) return;
      if (current.archivedAt !== null) {
        throw new HttpError(409, 'Валюта в архиве – чтобы изменить её, сначала восстановите.');
      }
      tx.update(currencies)
        .set({ name: input.name, updatedAt: now })
        .where(eq(currencies.id, id))
        .run();
      recordEvent(tx, {
        actorId: actor.id,
        action: 'currency.updated',
        entityType: 'currency',
        entityId: id,
        ip: actor.ip,
        payload: { code: current.code, changes: { name: { from: current.name, to: input.name } } },
      });
    });
    return this.get(id);
  }

  /** Удалить можно только валюту без финансовых записей и не последнюю действующую. */
  delete(id: number, actor: Actor): void {
    const currency = this.get(id);
    if (currency.usage > 0) {
      throw new HttpError(409, 'В этой валюте уже есть записи – её можно только убрать в архив.');
    }
    if (!currency.archived && this.list().filter((item) => !item.archived).length <= 1) {
      throw new HttpError(409, 'Нужна хотя бы одна действующая валюта.');
    }
    this.db.transaction((tx) => {
      tx.delete(currencies).where(eq(currencies.id, id)).run();
      recordEvent(tx, {
        actorId: actor.id,
        action: 'currency.deleted',
        entityType: 'currency',
        entityId: id,
        ip: actor.ip,
        payload: { code: currency.code },
      });
    });
  }
}
