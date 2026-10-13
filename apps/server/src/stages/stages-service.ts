// Библиотека этапов (PLAN.md §3.4–3.5, REWORK.md §4.5): поля, исполнители, статус по умолчанию,
// архив. Правки действуют только на новые заказы — заказ хранит снимок этапов.
import type {
  createStageRequestSchema,
  Stage,
  StageExecutors,
  StageField,
  updateStageRequestSchema,
} from '@webmotiv/shared';
import { asc, count, eq, isNotNull } from 'drizzle-orm';
import type { z } from 'zod';
import type { AppDb, Tx } from '../db/db.ts';
import { orderStages, stages, statuses, templates, templateStages } from '../db/schema.ts';
import { recordEvent } from '../events/event-log.ts';
import { fieldError, HttpError, notFound } from '../http/errors.ts';
import { assertAssignableStatus, statusRefs } from '../statuses/statuses-service.ts';
import type { Actor } from '../users/users-service.ts';
import { assertExecutorsExist, executorsText, executorsView, loadRefs } from './executors.ts';

type CreateStageInput = z.output<typeof createStageRequestSchema>;
type UpdateStageInput = z.output<typeof updateStageRequestSchema>;
type StageRow = typeof stages.$inferSelect;

const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase('ru') === b.trim().toLocaleLowerCase('ru');

/** Действующий этап с таким названием (без учёта регистра; в коде — lower() в SQLite не знает кириллицу). */
function findActiveByName(tx: Tx | AppDb, name: string, exceptId?: number): StageRow | undefined {
  return tx
    .select()
    .from(stages)
    .all()
    .find(
      (stage) => stage.archivedAt === null && stage.id !== exceptId && sameName(stage.name, name),
    );
}

const sameExecutors = (a: StageExecutors, b: StageExecutors) =>
  a.responsible === b.responsible &&
  [...a.roleIds].sort().join() === [...b.roleIds].sort().join() &&
  [...a.userIds].sort().join() === [...b.userIds].sort().join();

const statusName = (tx: Tx, id: number | null) =>
  id === null
    ? null
    : (tx.select({ name: statuses.name }).from(statuses).where(eq(statuses.id, id)).get()?.name ??
      null);

/** Что поменялось в полях — для журнала: добавлены, удалены, изменены (по названиям). */
function fieldsDiff(before: StageField[], after: StageField[]) {
  const beforeById = new Map(before.map((field) => [field.id, field]));
  const afterIds = new Set(after.map((field) => field.id));
  const added = after.filter((field) => !beforeById.has(field.id)).map((field) => field.label);
  const removed = before.filter((field) => !afterIds.has(field.id)).map((field) => field.label);
  const changed = after
    .filter((field) => {
      const old = beforeById.get(field.id);
      return old && JSON.stringify(old) !== JSON.stringify(field);
    })
    .map((field) => field.label);
  const reordered =
    added.length === 0 &&
    removed.length === 0 &&
    before.map((field) => field.id).join() !== after.map((field) => field.id).join();
  return { added, removed, changed, reordered };
}

export class StagesService {
  private readonly db: AppDb;

  constructor(db: AppDb) {
    this.db = db;
  }

  /** Все этапы, активные и архивные, по алфавиту. */
  list(): Stage[] {
    const rows = this.db.select().from(stages).orderBy(asc(stages.name)).all();
    return this.toStages(this.db, rows);
  }

  get(id: number): Stage {
    const row = this.db.select().from(stages).where(eq(stages.id, id)).get();
    if (!row) throw notFound('Этап не найден');
    const [stage] = this.toStages(this.db, [row]);
    if (!stage) throw notFound('Этап не найден');
    return stage;
  }

  create(input: CreateStageInput, actor: Actor): Stage {
    const id = this.db.transaction((tx) => {
      if (findActiveByName(tx, input.name)) throw fieldError('name', 'Такой этап уже есть');
      assertExecutorsExist(tx, input.executors);
      if (input.defaultStatusId !== null) {
        assertAssignableStatus(tx, input.defaultStatusId, 'defaultStatusId');
      }
      const now = new Date();
      const stage = tx
        .insert(stages)
        .values({
          name: input.name,
          description: input.description,
          executors: input.executors,
          defaultStatusId: input.defaultStatusId,
          fields: input.fields,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
      recordEvent(tx, {
        actorId: actor.id,
        action: 'stage.created',
        entityType: 'stage',
        entityId: stage.id,
        ip: actor.ip,
        payload: { name: stage.name, fields: stage.fields.map((field) => field.label) },
      });
      return stage.id;
    });
    return this.get(id);
  }

  update(id: number, input: UpdateStageInput, actor: Actor): Stage {
    this.db.transaction((tx) => {
      const current = tx.select().from(stages).where(eq(stages.id, id)).get();
      if (!current) throw notFound('Этап не найден');
      const { archived, ...edits } = input;
      const hasEdits = Object.values(edits).some((value) => value !== undefined);

      if (archived !== undefined && hasEdits) {
        throw new HttpError(422, 'Архивирование — отдельным запросом, без других правок.');
      }
      if (archived === true && current.archivedAt === null) return this.archive(tx, current, actor);
      if (archived === false && current.archivedAt !== null)
        return this.restore(tx, current, actor);
      if (!hasEdits) return;
      if (current.archivedAt !== null) {
        throw new HttpError(409, 'Этап в архиве — чтобы изменить его, сначала восстановите.');
      }

      const patch: Partial<typeof stages.$inferInsert> = {};
      const changes: Record<string, unknown> = {};
      if (edits.name !== undefined && edits.name !== current.name) {
        if (findActiveByName(tx, edits.name, id)) throw fieldError('name', 'Такой этап уже есть');
        patch.name = edits.name;
        changes.name = { from: current.name, to: edits.name };
      }
      if (edits.description !== undefined && edits.description !== current.description) {
        patch.description = edits.description;
        changes.description = true;
      }
      if (edits.executors !== undefined && !sameExecutors(edits.executors, current.executors)) {
        assertExecutorsExist(tx, edits.executors);
        const refs = loadRefs(tx);
        patch.executors = edits.executors;
        changes.executor = {
          from: executorsText(current.executors, refs),
          to: executorsText(edits.executors, refs),
        };
      }
      if (
        edits.defaultStatusId !== undefined &&
        edits.defaultStatusId !== current.defaultStatusId
      ) {
        if (edits.defaultStatusId !== null) {
          assertAssignableStatus(tx, edits.defaultStatusId, 'defaultStatusId');
        }
        patch.defaultStatusId = edits.defaultStatusId;
        changes.defaultStatus = {
          from: statusName(tx, current.defaultStatusId),
          to: statusName(tx, edits.defaultStatusId),
        };
      }
      if (edits.fields !== undefined) {
        const diff = fieldsDiff(current.fields, edits.fields);
        if (diff.added.length || diff.removed.length || diff.changed.length || diff.reordered) {
          patch.fields = edits.fields;
          changes.fields = diff;
        }
      }
      if (Object.keys(patch).length === 0) return;

      tx.update(stages)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(stages.id, id))
        .run();
      recordEvent(tx, {
        actorId: actor.id,
        action: 'stage.updated',
        entityType: 'stage',
        entityId: id,
        ip: actor.ip,
        payload: { name: patch.name ?? current.name, changes },
      });
    });
    return this.get(id);
  }

  /** Удалить можно только этап, которого нет ни в схемах, ни в заказах. */
  delete(id: number, actor: Actor): void {
    this.db.transaction((tx) => {
      const stage = tx.select().from(stages).where(eq(stages.id, id)).get();
      if (!stage) throw notFound('Этап не найден');
      const inTemplates = tx
        .select({ name: templates.name })
        .from(templateStages)
        .innerJoin(templates, eq(templates.id, templateStages.templateId))
        .where(eq(templateStages.stageId, id))
        .all();
      if (inTemplates.length > 0) {
        throw new HttpError(
          409,
          `Этап входит в схемы: ${inTemplates.map((t) => `«${t.name}»`).join(', ')}. ` +
            'Уберите его оттуда или отправьте этап в архив.',
        );
      }
      const inOrders =
        tx
          .select({ count: count() })
          .from(orderStages)
          .where(eq(orderStages.sourceStageId, id))
          .get()?.count ?? 0;
      if (inOrders > 0) {
        throw new HttpError(409, 'Этап уже есть в заказах — его можно только отправить в архив.');
      }
      tx.delete(stages).where(eq(stages.id, id)).run();
      recordEvent(tx, {
        actorId: actor.id,
        action: 'stage.deleted',
        entityType: 'stage',
        entityId: id,
        ip: actor.ip,
        payload: { name: stage.name },
      });
    });
  }

  /** В архив — только если этап не входит в действующие схемы: иначе схема сломается. */
  private archive(tx: Tx, stage: StageRow, actor: Actor): void {
    const activeTemplates = tx
      .select({ name: templates.name, archivedAt: templates.archivedAt })
      .from(templateStages)
      .innerJoin(templates, eq(templates.id, templateStages.templateId))
      .where(eq(templateStages.stageId, stage.id))
      .all()
      .filter((template) => template.archivedAt === null);
    if (activeTemplates.length > 0) {
      throw new HttpError(
        409,
        `Этап входит в схемы: ${activeTemplates.map((t) => `«${t.name}»`).join(', ')}. ` +
          'Сначала уберите его оттуда.',
      );
    }
    const now = new Date();
    tx.update(stages).set({ archivedAt: now, updatedAt: now }).where(eq(stages.id, stage.id)).run();
    recordEvent(tx, {
      actorId: actor.id,
      action: 'stage.archived',
      entityType: 'stage',
      entityId: stage.id,
      ip: actor.ip,
      payload: { name: stage.name },
    });
  }

  private restore(tx: Tx, stage: StageRow, actor: Actor): void {
    if (findActiveByName(tx, stage.name, stage.id)) {
      throw new HttpError(
        409,
        `Уже есть действующий этап «${stage.name}» — переименуйте один из них.`,
      );
    }
    tx.update(stages)
      .set({ archivedAt: null, updatedAt: new Date() })
      .where(eq(stages.id, stage.id))
      .run();
    recordEvent(tx, {
      actorId: actor.id,
      action: 'stage.restored',
      entityType: 'stage',
      entityId: stage.id,
      ip: actor.ip,
      payload: { name: stage.name },
    });
  }

  private toStages(db: AppDb | Tx, rows: StageRow[]): Stage[] {
    const refs = loadRefs(db);
    const statusesById = statusRefs(db);
    const usage = new Map<number, Stage['templates']>();
    for (const row of db
      .select({
        stageId: templateStages.stageId,
        id: templates.id,
        name: templates.name,
        archivedAt: templates.archivedAt,
      })
      .from(templateStages)
      .innerJoin(templates, eq(templates.id, templateStages.templateId))
      .orderBy(asc(templates.name))
      .all()) {
      const list = usage.get(row.stageId) ?? [];
      list.push({ id: row.id, name: row.name, archived: row.archivedAt !== null });
      usage.set(row.stageId, list);
    }
    const orderCounts = new Map(
      db
        .select({ stageId: orderStages.sourceStageId, count: count() })
        .from(orderStages)
        .where(isNotNull(orderStages.sourceStageId))
        .groupBy(orderStages.sourceStageId)
        .all()
        .map((row) => [row.stageId, row.count]),
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      executors: executorsView(row.executors, refs),
      defaultStatus:
        row.defaultStatusId === null ? null : (statusesById.get(row.defaultStatusId) ?? null),
      fields: row.fields,
      archived: row.archivedAt !== null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      templates: usage.get(row.id) ?? [],
      orderCount: orderCounts.get(row.id) ?? 0,
    }));
  }
}
