// Статусы подзаказов (REWORK.md §4.6): справочник с цветами. Встроенный «Отменён» ставится при
// отмене – его можно переименовать и перекрасить, но не удалить и не убрать в архив.
import {
  CANCELLED_STATUS,
  type createStatusRequestSchema,
  type Status,
  type StatusRef,
  type updateStatusRequestSchema,
} from '@webmotiv/shared';
import { asc, count, eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { AppDb, Tx } from '../db/db.ts';
import { orderStages, stages, statuses, subOrders } from '../db/schema.ts';
import { recordEvent } from '../events/event-log.ts';
import { fieldError, HttpError, notFound } from '../http/errors.ts';
import type { Actor } from '../users/users-service.ts';

type CreateStatusInput = z.output<typeof createStatusRequestSchema>;
type UpdateStatusInput = z.output<typeof updateStatusRequestSchema>;
type StatusRow = typeof statuses.$inferSelect;

const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase('ru') === b.trim().toLocaleLowerCase('ru');

/** Действующий статус с таким названием (без учёта регистра – в коде, lower() не знает кириллицу). */
function findActiveByName(db: Tx | AppDb, name: string, exceptId?: number) {
  return db
    .select()
    .from(statuses)
    .all()
    .find((row) => row.archivedAt === null && row.id !== exceptId && sameName(row.name, name));
}

/** id статуса «Отменён»; если его нет (удалили из БД вручную) – создаётся заново. */
export function cancelledStatusId(db: Tx | AppDb): number {
  const existing = db
    .select({ id: statuses.id })
    .from(statuses)
    .where(eq(statuses.code, CANCELLED_STATUS.code))
    .get();
  if (existing) return existing.id;
  const now = new Date();
  return db
    .insert(statuses)
    .values({
      name: CANCELLED_STATUS.name,
      color: CANCELLED_STATUS.color,
      code: CANCELLED_STATUS.code,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get().id;
}

/** Встроенные статусы – при запуске сервера. */
export function ensureSystemStatuses(db: AppDb): void {
  cancelledStatusId(db);
}

export const statusRef = (row: Pick<StatusRow, 'id' | 'name' | 'color'>): StatusRef => ({
  id: row.id,
  name: row.name,
  color: row.color,
});

/** Статусы по id – для ответов о заказах и этапах. */
export function statusRefs(db: Tx | AppDb): Map<number, StatusRef> {
  return new Map(
    db
      .select()
      .from(statuses)
      .all()
      .map((row) => [row.id, statusRef(row)]),
  );
}

/** Статус для назначения: существует и не в архиве. */
export function assertAssignableStatus(db: Tx | AppDb, id: number, field: string): StatusRow {
  const row = db.select().from(statuses).where(eq(statuses.id, id)).get();
  if (!row) throw fieldError(field, 'Статус не найден');
  if (row.archivedAt !== null) throw fieldError(field, `Статус «${row.name}» в архиве`);
  return row;
}

export class StatusesService {
  private readonly db: AppDb;

  constructor(db: AppDb) {
    this.db = db;
  }

  list(): Status[] {
    const usage = new Map<number, number>();
    const add = (rows: { id: number | null; count: number }[]) => {
      for (const row of rows) {
        if (row.id !== null) usage.set(row.id, (usage.get(row.id) ?? 0) + row.count);
      }
    };
    add(
      this.db
        .select({ id: subOrders.statusId, count: count() })
        .from(subOrders)
        .groupBy(subOrders.statusId)
        .all(),
    );
    add(
      this.db
        .select({ id: stages.defaultStatusId, count: count() })
        .from(stages)
        .groupBy(stages.defaultStatusId)
        .all(),
    );
    add(
      this.db
        .select({ id: orderStages.defaultStatusId, count: count() })
        .from(orderStages)
        .groupBy(orderStages.defaultStatusId)
        .all(),
    );
    return this.db
      .select()
      .from(statuses)
      .orderBy(asc(statuses.id))
      .all()
      .map((row) => ({
        ...statusRef(row),
        system: row.code !== null,
        archived: row.archivedAt !== null,
        usage: usage.get(row.id) ?? 0,
      }));
  }

  get(id: number): Status {
    const status = this.list().find((item) => item.id === id);
    if (!status) throw notFound('Статус не найден');
    return status;
  }

  create(input: CreateStatusInput, actor: Actor): Status {
    const id = this.db.transaction((tx) => {
      if (findActiveByName(tx, input.name)) throw fieldError('name', 'Такой статус уже есть');
      const now = new Date();
      const row = tx
        .insert(statuses)
        .values({ name: input.name, color: input.color, createdAt: now, updatedAt: now })
        .returning()
        .get();
      recordEvent(tx, {
        actorId: actor.id,
        action: 'status.created',
        entityType: 'status',
        entityId: row.id,
        ip: actor.ip,
        payload: { name: row.name, color: row.color },
      });
      return row.id;
    });
    return this.get(id);
  }

  update(id: number, input: UpdateStatusInput, actor: Actor): Status {
    this.db.transaction((tx) => {
      const current = tx.select().from(statuses).where(eq(statuses.id, id)).get();
      if (!current) throw notFound('Статус не найден');
      const { archived, ...edits } = input;
      if (archived !== undefined && archived !== (current.archivedAt !== null)) {
        if (current.code !== null) {
          throw new HttpError(409, 'Встроенный статус нельзя убрать в архив.');
        }
        if (!archived && findActiveByName(tx, current.name, id)) {
          throw new HttpError(
            409,
            `Уже есть действующий статус «${current.name}» – переименуйте один из них.`,
          );
        }
        const now = new Date();
        tx.update(statuses)
          .set({ archivedAt: archived ? now : null, updatedAt: now })
          .where(eq(statuses.id, id))
          .run();
        recordEvent(tx, {
          actorId: actor.id,
          action: archived ? 'status.archived' : 'status.restored',
          entityType: 'status',
          entityId: id,
          ip: actor.ip,
          payload: { name: current.name },
        });
        return;
      }
      if (current.archivedAt !== null && (edits.name !== undefined || edits.color !== undefined)) {
        throw new HttpError(409, 'Статус в архиве – чтобы изменить его, сначала восстановите.');
      }

      const patch: Partial<typeof statuses.$inferInsert> = {};
      const changes: Record<string, unknown> = {};
      if (edits.name !== undefined && edits.name !== current.name) {
        if (findActiveByName(tx, edits.name, id)) throw fieldError('name', 'Такой статус уже есть');
        patch.name = edits.name;
        changes.name = { from: current.name, to: edits.name };
      }
      if (edits.color !== undefined && edits.color !== current.color) {
        patch.color = edits.color;
        changes.color = { from: current.color, to: edits.color };
      }
      if (Object.keys(patch).length === 0) return;
      tx.update(statuses)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(statuses.id, id))
        .run();
      recordEvent(tx, {
        actorId: actor.id,
        action: 'status.updated',
        entityType: 'status',
        entityId: id,
        ip: actor.ip,
        payload: { name: patch.name ?? current.name, changes },
      });
    });
    return this.get(id);
  }

  /** Удалить можно только статус, которого нет ни у подзаказов, ни у этапов. */
  delete(id: number, actor: Actor): void {
    const status = this.get(id);
    if (status.system) throw new HttpError(409, 'Встроенный статус удалить нельзя.');
    if (status.usage > 0) {
      throw new HttpError(
        409,
        'Статус уже используется в заказах или этапах – его можно только убрать в архив.',
      );
    }
    this.db.transaction((tx) => {
      tx.delete(statuses).where(eq(statuses.id, id)).run();
      recordEvent(tx, {
        actorId: actor.id,
        action: 'status.deleted',
        entityType: 'status',
        entityId: id,
        ip: actor.ip,
        payload: { name: status.name },
      });
    });
  }
}
