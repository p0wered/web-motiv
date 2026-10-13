// Шаблоны схем — этапы из библиотеки и переходы между ними (PLAN.md §3.5, REWORK.md §4.3).
import {
  type createTemplateRequestSchema,
  schemeProblem,
  type Template,
  type TemplateStageInput,
  type updateTemplateRequestSchema,
} from '@webmotiv/shared';
import { asc, count, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';
import type { AppDb, Tx } from '../db/db.ts';
import { orders, stages, templates, templateStages } from '../db/schema.ts';
import { recordEvent } from '../events/event-log.ts';
import { fieldError, HttpError, notFound } from '../http/errors.ts';
import { executorsView, loadRefs } from '../stages/executors.ts';
import type { Actor } from '../users/users-service.ts';

type CreateTemplateInput = z.output<typeof createTemplateRequestSchema>;
type UpdateTemplateInput = z.output<typeof updateTemplateRequestSchema>;
type TemplateRow = typeof templates.$inferSelect;

const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase('ru') === b.trim().toLocaleLowerCase('ru');

function findActiveByName(tx: Tx | AppDb, name: string, exceptId?: number) {
  return tx
    .select()
    .from(templates)
    .all()
    .find(
      (template) =>
        template.archivedAt === null && template.id !== exceptId && sameName(template.name, name),
    );
}

/**
 * Этапы схемы существуют и не в архиве, переходы складываются в схему (schemeProblem).
 * Возвращает названия по порядку — для журнала.
 */
function requireValidScheme(tx: Tx, input: TemplateStageInput[]): string[] {
  const ids = input.map((stage) => stage.stageId);
  const found = new Map(
    tx
      .select()
      .from(stages)
      .where(inArray(stages.id, ids))
      .all()
      .map((stage) => [stage.id, stage]),
  );
  const names = ids.map((id) => {
    const stage = found.get(id);
    if (!stage) throw fieldError('stages', 'Этап не найден — возможно, его удалили');
    if (stage.archivedAt !== null) throw fieldError('stages', `Этап «${stage.name}» в архиве`);
    return stage.name;
  });
  const problem = schemeProblem(
    input.map((stage) => ({ id: stage.stageId, next: stage.next, toArchive: stage.toArchive })),
    (id) => found.get(id)?.name ?? '',
  );
  if (problem) throw fieldError('stages', problem);
  return names;
}

function setStages(tx: Tx, templateId: number, input: TemplateStageInput[]): void {
  tx.delete(templateStages).where(eq(templateStages.templateId, templateId)).run();
  tx.insert(templateStages)
    .values(
      input.map((stage, position) => ({
        templateId,
        stageId: stage.stageId,
        position,
        next: stage.next,
        toArchive: stage.toArchive,
      })),
    )
    .run();
}

function stagesOf(db: Tx | AppDb, templateId: number): TemplateStageInput[] {
  return db
    .select()
    .from(templateStages)
    .where(eq(templateStages.templateId, templateId))
    .orderBy(asc(templateStages.position))
    .all()
    .map((row) => ({ stageId: row.stageId, next: row.next, toArchive: row.toArchive }));
}

/** Схема для журнала: «Счёт → Оплата; Оплата → Закупка | Отгрузка; Закрытие → архив». */
function schemeText(input: TemplateStageInput[], names: string[]): string[] {
  const nameOf = new Map(input.map((stage, index) => [stage.stageId, names[index] ?? '']));
  return input.map((stage) => {
    const targets = [
      ...stage.next.map((id) => nameOf.get(id) ?? ''),
      ...(stage.toArchive ? ['архив'] : []),
    ];
    return `${nameOf.get(stage.stageId) ?? ''} → ${targets.join(' | ')}`;
  });
}

const sameStages = (a: TemplateStageInput[], b: TemplateStageInput[]) =>
  JSON.stringify(a.map((s) => [s.stageId, [...s.next].sort(), s.toArchive])) ===
  JSON.stringify(b.map((s) => [s.stageId, [...s.next].sort(), s.toArchive]));

export class TemplatesService {
  private readonly db: AppDb;

  constructor(db: AppDb) {
    this.db = db;
  }

  list(): Template[] {
    const rows = this.db.select().from(templates).orderBy(asc(templates.name)).all();
    return this.toTemplates(rows);
  }

  get(id: number): Template {
    const row = this.db.select().from(templates).where(eq(templates.id, id)).get();
    const [template] = row ? this.toTemplates([row]) : [];
    if (!template) throw notFound('Схема не найдена');
    return template;
  }

  create(input: CreateTemplateInput, actor: Actor): Template {
    const id = this.db.transaction((tx) => {
      if (findActiveByName(tx, input.name)) throw fieldError('name', 'Такая схема уже есть');
      const names = requireValidScheme(tx, input.stages);
      const now = new Date();
      const template = tx
        .insert(templates)
        .values({
          name: input.name,
          description: input.description,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
      setStages(tx, template.id, input.stages);
      recordEvent(tx, {
        actorId: actor.id,
        action: 'template.created',
        entityType: 'template',
        entityId: template.id,
        ip: actor.ip,
        payload: { name: template.name, stages: names, scheme: schemeText(input.stages, names) },
      });
      return template.id;
    });
    return this.get(id);
  }

  update(id: number, input: UpdateTemplateInput, actor: Actor): Template {
    this.db.transaction((tx) => {
      const current = tx.select().from(templates).where(eq(templates.id, id)).get();
      if (!current) throw notFound('Схема не найдена');
      const { archived, ...edits } = input;
      const hasEdits = Object.values(edits).some((value) => value !== undefined);

      if (archived !== undefined && hasEdits) {
        throw new HttpError(422, 'Архивирование — отдельным запросом, без других правок.');
      }
      if (archived === true && current.archivedAt === null) {
        return this.setArchived(tx, current, true, actor);
      }
      if (archived === false && current.archivedAt !== null) {
        return this.setArchived(tx, current, false, actor);
      }
      if (!hasEdits) return;
      if (current.archivedAt !== null) {
        throw new HttpError(409, 'Схема в архиве — чтобы изменить её, сначала восстановите.');
      }

      const patch: Partial<typeof templates.$inferInsert> = {};
      const changes: Record<string, unknown> = {};
      if (edits.name !== undefined && edits.name !== current.name) {
        if (findActiveByName(tx, edits.name, id)) throw fieldError('name', 'Такая схема уже есть');
        patch.name = edits.name;
        changes.name = { from: current.name, to: edits.name };
      }
      if (edits.description !== undefined && edits.description !== current.description) {
        patch.description = edits.description;
        changes.description = true;
      }
      if (edits.stages !== undefined && !sameStages(stagesOf(tx, id), edits.stages)) {
        const names = requireValidScheme(tx, edits.stages);
        setStages(tx, id, edits.stages);
        changes.stages = { to: names, scheme: schemeText(edits.stages, names) };
      }
      if (Object.keys(patch).length === 0 && changes.stages === undefined) return;

      tx.update(templates)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(templates.id, id))
        .run();
      recordEvent(tx, {
        actorId: actor.id,
        action: 'template.updated',
        entityType: 'template',
        entityId: id,
        ip: actor.ip,
        payload: { name: patch.name ?? current.name, changes },
      });
    });
    return this.get(id);
  }

  /** Удалить можно только схему, по которой ещё нет заказов. */
  delete(id: number, actor: Actor): void {
    this.db.transaction((tx) => {
      const template = tx.select().from(templates).where(eq(templates.id, id)).get();
      if (!template) throw notFound('Схема не найдена');
      const used =
        tx.select({ count: count() }).from(orders).where(eq(orders.templateId, id)).get()?.count ??
        0;
      if (used > 0) {
        throw new HttpError(409, 'По схеме уже есть заказы — её можно только отправить в архив.');
      }
      // Этапы схемы удаляются каскадом; сами этапы остаются в библиотеке.
      tx.delete(templates).where(eq(templates.id, id)).run();
      recordEvent(tx, {
        actorId: actor.id,
        action: 'template.deleted',
        entityType: 'template',
        entityId: id,
        ip: actor.ip,
        payload: { name: template.name },
      });
    });
  }

  private setArchived(tx: Tx, template: TemplateRow, archived: boolean, actor: Actor): void {
    if (!archived) {
      if (findActiveByName(tx, template.name, template.id)) {
        throw new HttpError(
          409,
          `Уже есть действующая схема «${template.name}» — переименуйте одну из них.`,
        );
      }
      // Пока схема лежала в архиве, её этапы могли тоже уйти в архив.
      const archivedStages = tx
        .select({ name: stages.name, archivedAt: stages.archivedAt })
        .from(templateStages)
        .innerJoin(stages, eq(stages.id, templateStages.stageId))
        .where(eq(templateStages.templateId, template.id))
        .all()
        .filter((stage) => stage.archivedAt !== null);
      if (archivedStages.length > 0) {
        throw new HttpError(
          409,
          `В схеме есть архивные этапы: ${archivedStages.map((s) => `«${s.name}»`).join(', ')}. ` +
            'Сначала восстановите их.',
        );
      }
    }
    const now = new Date();
    tx.update(templates)
      .set({ archivedAt: archived ? now : null, updatedAt: now })
      .where(eq(templates.id, template.id))
      .run();
    recordEvent(tx, {
      actorId: actor.id,
      action: archived ? 'template.archived' : 'template.restored',
      entityType: 'template',
      entityId: template.id,
      ip: actor.ip,
      payload: { name: template.name },
    });
  }

  private toTemplates(rows: TemplateRow[]): Template[] {
    const refs = loadRefs(this.db);
    const stagesByTemplate = new Map<number, Template['stages']>();
    for (const row of this.db
      .select({ link: templateStages, stage: stages })
      .from(templateStages)
      .innerJoin(stages, eq(stages.id, templateStages.stageId))
      .orderBy(asc(templateStages.templateId), asc(templateStages.position))
      .all()) {
      const list = stagesByTemplate.get(row.link.templateId) ?? [];
      list.push({
        id: row.stage.id,
        name: row.stage.name,
        executors: executorsView(row.stage.executors, refs),
        fieldCount: row.stage.fields.length,
        archived: row.stage.archivedAt !== null,
        next: row.link.next,
        toArchive: row.link.toArchive,
      });
      stagesByTemplate.set(row.link.templateId, list);
    }
    const orderCounts = new Map(
      this.db
        .select({ templateId: orders.templateId, count: count() })
        .from(orders)
        .groupBy(orders.templateId)
        .all()
        .map((row) => [row.templateId, row.count]),
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      stages: stagesByTemplate.get(row.id) ?? [],
      archived: row.archivedAt !== null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      orderCount: orderCounts.get(row.id) ?? 0,
    }));
  }
}
