// Заказы и подзаказы (REWORK.md §4): черновик, снимок схемы с переходами, движение подзаказов по
// схеме – вперёд с выбором ветки, возврат, архив и возврат из него, отмена; статусы; видимость.
// Правки сверяются с version (у шапки заказа – своя, у подзаказа – своя): чужие изменения не
// перезаписываются.
import {
  type AuditEvent,
  type cancelOrderRequestSchema,
  type Comment,
  type createCommentRequestSchema,
  type createOrderRequestSchema,
  type createSubOrderRequestSchema,
  type FinanceTotal,
  type forwardRequestSchema,
  fromMinor,
  isStageExecutor,
  missingRequiredFields,
  type MoveKind,
  type Order,
  type OrderFile,
  type OrderState,
  type OrderSummary,
  type ordersQuerySchema,
  type Permission,
  previousStage,
  type returnRequestSchema,
  type saveStageRequestSchema,
  type setStatusRequestSchema,
  type StageValues,
  stageValueProblem,
  type SubOrder,
  TAIL_LIMIT,
  tailSuffix,
  type updateOrderRequestSchema,
  type UserRef,
} from '@webmotiv/shared';
import { and, asc, desc, eq, exists, inArray, isNull, ne, or, type SQL, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { AppDb, Tx } from '../db/db.ts';
import {
  comments,
  currencies,
  financeEntries,
  files,
  orders,
  orderStages,
  stages,
  subOrderMoves,
  subOrders,
  subOrderStages,
  templates,
  templateStages,
  users,
} from '../db/schema.ts';
import { queryEvents, recordEvent } from '../events/event-log.ts';
import { fieldError, HttpError, notFound } from '../http/errors.ts';
import { executorsMention, executorsView, loadRefs, type Refs } from '../stages/executors.ts';
import {
  assertAssignableStatus,
  cancelledStatusId,
  statusRefs,
} from '../statuses/statuses-service.ts';

type OrderRow = typeof orders.$inferSelect;
type StageRow = typeof orderStages.$inferSelect;
type SubRow = typeof subOrders.$inferSelect;
type MoveRow = typeof subOrderMoves.$inferSelect;

/** Кто смотрит или меняет заказ: права и роли – для видимости и исполнителя этапа. */
export interface Viewer {
  id: number;
  ip: string | null;
  permissions: ReadonlySet<Permission>;
  roleIds: readonly number[];
}

export const VERSION_CONFLICT = 'version_conflict';

const conflict = () =>
  new HttpError(409, 'Заказ уже изменил другой сотрудник – обновите страницу.', {
    code: VERSION_CONFLICT,
  });

/** Не видит заказ – тот же ответ, что «нет такого»: не выдаём, что заказ существует. */
const orderNotFound = () => notFound('Заказ не найден');

const sameNumber = (a: string, b: string) =>
  a.toLocaleLowerCase('ru') === b.toLocaleLowerCase('ru');

const subNumber = (order: Pick<OrderRow, 'number'>, sub: Pick<SubRow, 'suffix'>) =>
  `${order.number}${sub.suffix}`;

/** Сотрудник назван среди исполнителей этапа – сам или через роль. */
function mentioned(viewer: Viewer, stage: StageRow): boolean {
  return (
    stage.executors.userIds.includes(viewer.id) ||
    stage.executors.roleIds.some((roleId) => viewer.roleIds.includes(roleId))
  );
}

export function canViewOrder(viewer: Viewer, order: OrderRow, stageRows: StageRow[]): boolean {
  if (order.deletedAt !== null) return false;
  if (order.state === 'draft') return order.createdBy === viewer.id;
  return (
    viewer.permissions.has('orders.view_all') ||
    order.responsibleId === viewer.id ||
    stageRows.some((stage) => mentioned(viewer, stage))
  );
}

const isExecutorOf = (viewer: Viewer, order: OrderRow, stage: StageRow | undefined) =>
  stage !== undefined && isStageExecutor(stage.executors, viewer, order.responsibleId);

/** Может работать на текущем этапе подзаказа: его исполнитель или ответственный по заказу. */
export function canAct(
  viewer: Viewer,
  order: OrderRow,
  sub: SubRow,
  stage: StageRow | undefined,
): boolean {
  return (
    sub.state === 'active' &&
    stage !== undefined &&
    sub.currentStageId === stage.id &&
    (order.responsibleId === viewer.id || isExecutorOf(viewer, order, stage))
  );
}

/** Почему на этапе подзаказа сейчас нельзя работать – текст для ответа 403/409. */
export function assertCanAct(viewer: Viewer, order: OrderRow, sub: SubRow, stage: StageRow): void {
  if (sub.state === 'draft') throw new HttpError(409, 'Заказ – черновик: сначала запустите его.');
  if (sub.state === 'archived') throw new HttpError(409, 'Подзаказ в архиве.');
  if (sub.currentStageId !== stage.id) {
    throw new HttpError(409, 'Подзаказ сейчас на другом этапе.');
  }
  if (!canAct(viewer, order, sub, stage)) {
    throw new HttpError(403, 'Этот этап ведёт другой сотрудник.');
  }
}

/** Заказ без черновика – черновик, есть подзаказ в работе – в работе, иначе – архив. */
function orderState(subs: Pick<SubRow, 'state'>[]): OrderState {
  if (subs.some((sub) => sub.state === 'draft')) return 'draft';
  return subs.some((sub) => sub.state === 'active') ? 'active' : 'archived';
}

type CreateOrderInput = z.output<typeof createOrderRequestSchema>;
type UpdateOrderInput = z.output<typeof updateOrderRequestSchema>;
type CancelOrderInput = z.output<typeof cancelOrderRequestSchema>;
type CreateSubOrderInput = z.output<typeof createSubOrderRequestSchema>;
type SaveStageInput = z.output<typeof saveStageRequestSchema>;
type ForwardInput = z.output<typeof forwardRequestSchema>;
type ReturnInput = z.output<typeof returnRequestSchema>;
type SetStatusInput = z.output<typeof setStatusRequestSchema>;
type OrdersQuery = z.output<typeof ordersQuerySchema>;
type CreateCommentInput = z.output<typeof createCommentRequestSchema>;
type FileRow = typeof files.$inferSelect;

/** Версия документа для ответа. */
export function fileOf(file: FileRow, users: Map<number, UserRef>): OrderFile {
  return {
    id: file.id,
    documentId: file.documentId,
    version: file.version,
    name: file.originalName,
    mime: file.mime,
    size: file.size,
    uploadedAt: file.uploadedAt.toISOString(),
    uploadedBy: users.get(file.uploadedBy) ?? null,
  };
}

const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

/** Статус, видный в списке: у завершённого и отменённого подзаказа итог – в положении. */
const shownStatus = (sub: OrderSummary['subOrders'][number] | undefined) =>
  sub?.state === 'archived' ? undefined : (sub?.status ?? undefined);

interface Loaded {
  order: OrderRow;
  stages: StageRow[];
}

interface LoadedSub extends Loaded {
  sub: SubRow;
}

export class OrdersService {
  private readonly db: AppDb;

  constructor(db: AppDb) {
    this.db = db;
  }

  // ---- Заказ ----

  /** Новый заказ – черновик: снимок схемы и основной подзаказ ещё без этапа. */
  create(input: CreateOrderInput, viewer: Viewer): Order {
    const id = this.db.transaction((tx) => {
      const template = tx.select().from(templates).where(eq(templates.id, input.templateId)).get();
      if (!template || template.archivedAt !== null) {
        throw fieldError('templateId', 'Схема не найдена или в архиве');
      }
      this.assertNumberFree(tx, input.number);
      const now = new Date();
      const order = tx
        .insert(orders)
        .values({
          number: input.number,
          customer: input.customer,
          comment: input.comment,
          searchText: '',
          templateId: template.id,
          responsibleId: viewer.id,
          state: 'draft',
          version: 0,
          createdBy: viewer.id,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
      this.snapshotScheme(tx, order.id, template.id);
      tx.insert(subOrders)
        .values({
          orderId: order.id,
          kind: 'main',
          suffix: '',
          state: 'draft',
          createdBy: viewer.id,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      this.refreshSearch(tx, order.id);
      recordEvent(tx, {
        actorId: viewer.id,
        action: 'order.created',
        entityType: 'order',
        entityId: order.id,
        orderId: order.id,
        ip: viewer.ip,
        payload: { number: order.number, customer: order.customer, template: template.name },
      });
      return order.id;
    });
    return this.get(id, viewer);
  }

  /**
   * Список: фильтры – в SQL, сортировка и страницы – в коде (заказов у офиса сотни, не миллионы).
   * Сортировка или фильтр по этапу и статусу, «мои этапы» – плоский список: строка на подзаказ.
   */
  list(
    query: OrdersQuery,
    viewer: Viewer,
  ): { items: OrderSummary[]; total: number; flat: boolean } {
    const byView: Record<OrdersQuery['view'], SQL> = {
      active: eq(orders.state, 'active'),
      drafts: eq(orders.state, 'draft'),
      archive: eq(orders.state, 'archived'),
      all: ne(orders.state, 'draft'),
    };
    const subCondition = (condition: SQL) =>
      exists(
        this.db
          .select({ one: sql`1` })
          .from(subOrders)
          .leftJoin(orderStages, eq(orderStages.id, subOrders.currentStageId))
          .where(and(eq(subOrders.orderId, orders.id), condition)),
      );
    const conditions: (SQL | undefined)[] = [
      byView[query.view],
      query.templateId ? eq(orders.templateId, query.templateId) : undefined,
      query.responsibleId ? eq(orders.responsibleId, query.responsibleId) : undefined,
      query.search
        ? sql`${orders.searchText} LIKE ${`%${escapeLike(query.search.toLocaleLowerCase('ru'))}%`} ESCAPE '\\'`
        : undefined,
      query.stageId ? subCondition(eq(orderStages.sourceStageId, query.stageId)) : undefined,
      query.statusId ? subCondition(eq(subOrders.statusId, query.statusId)) : undefined,
      this.visibility(viewer),
      query.tasks ? this.waitingFor(viewer) : undefined,
    ];
    const rows = this.db
      .select()
      .from(orders)
      .where(and(...conditions))
      .orderBy(desc(orders.id))
      .all();
    const summaries = this.summaries(rows, viewer);

    const flat =
      query.sort === 'stage' ||
      query.sort === 'status' ||
      query.stageId !== undefined ||
      query.statusId !== undefined ||
      query.tasks;
    const subState = { active: 'active', drafts: 'draft', archive: 'archived', all: null }[
      query.view
    ];
    const items = flat
      ? summaries.flatMap((order) =>
          order.subOrders
            .filter(
              (sub) =>
                (subState === null ? sub.state !== 'draft' : sub.state === subState) &&
                (!query.stageId || sub.stage?.libraryId === query.stageId) &&
                (!query.statusId || sub.status?.id === query.statusId) &&
                (!query.tasks || sub.waitingForMe),
            )
            .map((sub) => ({ ...order, subOrders: [sub] })),
        )
      : summaries;

    const direction = query.dir === 'asc' ? 1 : -1;
    const first = (order: OrderSummary) => order.subOrders[0];
    // Пустые значения (нет этапа, нет статуса) – всегда в конце.
    const compareMaybe = <T>(a: T | undefined, b: T | undefined, by: (x: T, y: T) => number) =>
      a === undefined ? (b === undefined ? 0 : 1) : b === undefined ? -1 : by(a, b) * direction;
    const byKey: Record<OrdersQuery['sort'], (a: OrderSummary, b: OrderSummary) => number> = {
      number: (a, b) =>
        collator.compare(first(a)?.number ?? a.number, first(b)?.number ?? b.number) * direction,
      customer: (a, b) => collator.compare(a.customer, b.customer) * direction,
      // По ходу процесса – по месту этапа в схеме, при равенстве – по названию.
      stage: (a, b) =>
        compareMaybe(
          first(a)?.stage ?? undefined,
          first(b)?.stage ?? undefined,
          (x, y) => x.position - y.position || collator.compare(x.name, y.name),
        ),
      // Статус завершённого и отменённого подзаказа в списке не показан – и сортируется как пустой.
      status: (a, b) =>
        compareMaybe(shownStatus(first(a)), shownStatus(first(b)), (x, y) =>
          x.id === y.id ? 0 : x.id - y.id,
        ),
      created: (a, b) =>
        ((flat ? (first(a)?.createdAt ?? a.createdAt) : a.createdAt) <
        (flat ? (first(b)?.createdAt ?? b.createdAt) : b.createdAt)
          ? -1
          : 1) * direction,
      updated: (a, b) =>
        (a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : 0) * direction,
    };
    // Устойчивая сортировка: при равенстве – по номеру.
    const sorted = [...items].sort(
      (a, b) =>
        byKey[query.sort](a, b) ||
        collator.compare(first(a)?.number ?? a.number, first(b)?.number ?? b.number),
    );
    const offset = (query.page - 1) * query.limit;
    return { items: sorted.slice(offset, offset + query.limit), total: sorted.length, flat };
  }

  /** Этапы библиотеки (id, название) – для фильтра списка; архивные – в конце. */
  stageOptions(): { id: number; name: string; archived: boolean }[] {
    return this.db
      .select({ id: stages.id, name: stages.name, archivedAt: stages.archivedAt })
      .from(stages)
      .all()
      .map((row) => ({ id: row.id, name: row.name, archived: row.archivedAt !== null }))
      .sort((a, b) => Number(a.archived) - Number(b.archived) || collator.compare(a.name, b.name));
  }

  /** Сколько подзаказов ждут вошедшего сотрудника – для счётчика в меню. */
  taskCount(viewer: Viewer): number {
    return (
      this.db
        .select({ count: sql<number>`count(*)` })
        .from(subOrders)
        .innerJoin(orderStages, eq(orderStages.id, subOrders.currentStageId))
        .innerJoin(orders, eq(orders.id, subOrders.orderId))
        .where(
          and(
            eq(subOrders.state, 'active'),
            isNull(orders.deletedAt),
            this.executorOfCurrent(viewer),
          ),
        )
        .get()?.count ?? 0
    );
  }

  private canEditDocuments(viewer: Viewer, order: OrderRow, stages: StageRow[], subs: SubRow[]) {
    return (
      order.state !== 'archived' &&
      (order.responsibleId === viewer.id ||
        subs.some((sub) =>
          canAct(
            viewer,
            order,
            sub,
            stages.find((stage) => stage.id === sub.currentStageId),
          ),
        ))
    );
  }

  assertCanEditDocuments(db: AppDb | Tx, id: number, viewer: Viewer): OrderRow {
    const { order, stages } = this.load(db, id, viewer);
    if (!this.canEditDocuments(viewer, order, stages, this.subsOf(db, [id]))) {
      throw new HttpError(
        403,
        'Документы может менять ответственный или исполнитель активного этапа заказа.',
      );
    }
    return order;
  }

  get(id: number, viewer: Viewer): Order {
    const { order, stages: stageRows } = this.load(this.db, id, viewer);
    const refs = loadRefs(this.db);
    const statusesById = statusRefs(this.db);
    const subs = this.subsOf(this.db, [id]);
    const subIds = subs.map((sub) => sub.id);
    const valueRows =
      subIds.length > 0
        ? this.db
            .select()
            .from(subOrderStages)
            .where(inArray(subOrderStages.subOrderId, subIds))
            .all()
        : [];
    const moveRows = this.movesOf(this.db, subIds);
    const fileRows = this.db
      .select()
      .from(files)
      .where(eq(files.orderId, id))
      .orderBy(asc(files.uploadedAt), asc(files.version))
      .all();
    // IP – данные журнала (право «Журнал»); в карточке заказа их видят только с этим правом.
    const audit = viewer.permissions.has('audit.view');
    const history: AuditEvent[] = queryEvents(this.db, { orderId: id, limit: 200 }).items.map(
      (event) => (audit ? event : { ...event, ip: null }),
    );
    const stageById = new Map(stageRows.map((stage) => [stage.id, stage]));
    const manage = viewer.permissions.has('orders.manage');
    const responsible = order.responsibleId === viewer.id;

    const subOrderList = subs.map((sub): SubOrder => {
      const current = sub.currentStageId === null ? undefined : stageById.get(sub.currentStageId);
      const moves = moveRows.filter((move) => move.subOrderId === sub.id);
      const lastMove = moves.at(-1);
      const executor = sub.state === 'active' && isExecutorOf(viewer, order, current);
      return {
        id: sub.id,
        kind: sub.kind,
        number: subNumber(order, sub),
        parentId: sub.parentId,
        state: sub.state,
        currentStageId: sub.currentStageId,
        status: sub.statusId === null ? null : (statusesById.get(sub.statusId) ?? null),
        version: sub.version,
        createdAt: sub.createdAt.toISOString(),
        values: Object.fromEntries(
          valueRows
            .filter((row) => row.subOrderId === sub.id)
            .map((row) => [String(row.orderStageId), row.values]),
        ),
        moves: moves.map((move) => ({
          id: move.id,
          kind: move.kind,
          fromStageId: move.fromStageId,
          toStageId: move.toStageId,
          stageValues: move.stageValues,
          comment: move.comment,
          actor: move.actorId === null ? null : (refs.users.get(move.actorId) ?? null),
          at: move.at.toISOString(),
        })),
        returnToStageId: sub.state === 'draft' ? null : previousStage(moves),
        cancelled: sub.state === 'archived' && lastMove?.kind === 'cancel',
        canAct: canAct(viewer, order, sub, current),
        waitingForMe: executor,
        canUnarchive:
          sub.state === 'archived' &&
          viewer.permissions.has('orders.unarchive') &&
          previousStage(moves) !== null,
        canCreateChild:
          order.state !== 'draft' && sub.kind !== 'tail' && (responsible || manage || executor),
      };
    });

    return {
      ...this.summaryBase(order, refs),
      comment: order.comment,
      version: order.version,
      createdBy: refOf(refs.users, order.createdBy),
      stages: stageRows.map((stage) => ({
        id: stage.id,
        position: stage.position,
        name: stage.name,
        description: stage.description,
        executors: executorsView(stage.executors, refs),
        defaultStatus:
          stage.defaultStatusId === null ? null : (statusesById.get(stage.defaultStatusId) ?? null),
        fields: stage.fields,
        next: stage.next,
        toArchive: stage.toArchive,
      })),
      subOrders: subOrderList,
      files: fileRows
        .filter((file) => file.financeEntryId === null)
        .map((file) => fileOf(file, refs.users)),
      canEditDocuments: this.canEditDocuments(viewer, order, stageRows, subs),
      history,
      comments: this.commentsOf(id, refs),
      finance: {
        ...this.financeOf(id, fileRows, refs),
        canEdit: viewer.permissions.has('finance.edit'),
      },
      canEditHeader: order.state !== 'archived' && (responsible || manage),
      canManage: order.state === 'active' && manage,
      canStart: order.state === 'draft' && order.createdBy === viewer.id,
    };
  }

  /** Шапка заказа: номер, покупатель и комментарий, ответственный. */
  update(id: number, input: UpdateOrderInput, viewer: Viewer): Order {
    this.db.transaction((tx) => {
      const { order } = this.loadForChange(tx, id, viewer, input.version);
      if (order.state === 'archived') throw new HttpError(409, 'Заказ в архиве.');
      const manage = viewer.permissions.has('orders.manage');
      const patch: Partial<typeof orders.$inferInsert> = {};
      const changes: Record<string, unknown> = {};

      const header = [input.number, input.customer, input.comment].some((v) => v !== undefined);
      if (header && order.responsibleId !== viewer.id && !manage) {
        throw new HttpError(403, 'Шапку заказа меняет ответственный.');
      }
      if (input.number !== undefined && input.number !== order.number) {
        this.assertNumberFree(tx, input.number, order.id);
        patch.number = input.number;
        changes.number = { from: order.number, to: input.number };
      }
      if (input.customer !== undefined && input.customer !== order.customer) {
        patch.customer = input.customer;
        changes.customer = { from: order.customer, to: input.customer };
      }
      if (input.comment !== undefined && input.comment !== order.comment) {
        patch.comment = input.comment;
        changes.comment = true;
      }
      if (input.responsibleId !== undefined && input.responsibleId !== order.responsibleId) {
        if (!manage) throw new HttpError(403, 'Недостаточно прав, чтобы сменить ответственного.');
        const user = tx.select().from(users).where(eq(users.id, input.responsibleId)).get();
        if (!user || !user.isActive) {
          throw fieldError('responsibleId', 'Сотрудник не найден или заблокирован');
        }
        patch.responsibleId = user.id;
        const before = tx.select().from(users).where(eq(users.id, order.responsibleId)).get();
        changes.responsible = { from: before?.fullName ?? '', to: user.fullName };
      }
      if (Object.keys(patch).length === 0) return;

      this.touch(tx, order, patch, { version: true });
      this.refreshSearch(tx, id);
      recordEvent(tx, {
        actorId: viewer.id,
        action: 'order.updated',
        entityType: 'order',
        entityId: id,
        orderId: id,
        ip: viewer.ip,
        payload: { number: patch.number ?? order.number, changes },
      });
    });
    return this.get(id, viewer);
  }

  /** Запуск черновика: системный ID, основной подзаказ – на первый этап схемы. */
  start(id: number, version: number, viewer: Viewer): Order {
    this.db.transaction((tx) => {
      const { order, stages: stageRows } = this.loadForChange(tx, id, viewer, version);
      if (order.state !== 'draft') throw new HttpError(409, 'Заказ уже в работе.');
      const first = stageRows[0];
      if (!first) throw new HttpError(409, 'В схеме заказа нет этапов.');
      const main = this.subsOf(tx, [id]).find((sub) => sub.kind === 'main');
      if (!main) throw new HttpError(409, 'У заказа нет основного подзаказа.');
      const systemId = this.nextSystemId(tx, new Date());
      this.moveSub(tx, { order, stages: stageRows, sub: main }, 'start', first, '', viewer);
      this.touch(tx, order, { systemId }, { version: true });
      this.refreshState(tx, id);
      this.refreshSearch(tx, id);
      recordEvent(tx, {
        actorId: viewer.id,
        action: 'order.started',
        entityType: 'order',
        entityId: id,
        orderId: id,
        ip: viewer.ip,
        payload: { number: order.number, systemId, stage: first.name },
      });
    });
    return this.get(id, viewer);
  }

  /** Удалить можно только черновик – он скрывается, а журнал о нём остаётся. */
  deleteDraft(id: number, version: number, viewer: Viewer): void {
    this.db.transaction((tx) => {
      const { order } = this.loadForChange(tx, id, viewer, version);
      if (order.state !== 'draft') {
        throw new HttpError(409, 'Удалить можно только черновик – заказ в работе можно отменить.');
      }
      this.touch(tx, order, { deletedAt: new Date() }, { version: true });
      recordEvent(tx, {
        actorId: viewer.id,
        action: 'order.draft_deleted',
        entityType: 'order',
        entityId: id,
        orderId: id,
        ip: viewer.ip,
        payload: { number: order.number, customer: order.customer },
      });
    });
  }

  /** Отмена: подзаказ (или все, что ещё не в архиве) – в архив со статусом «Отменён». */
  cancel(id: number, input: CancelOrderInput, viewer: Viewer): Order {
    this.db.transaction((tx) => {
      const loaded = this.loadForChange(tx, id, viewer, input.version);
      const { order } = loaded;
      if (order.state === 'draft') {
        throw new HttpError(409, 'Черновик не отменяют – его можно удалить.');
      }
      const subs = this.subsOf(tx, [id]);
      let targets = subs.filter((sub) => sub.state === 'active');
      if (input.subOrderId !== undefined) {
        const one = subs.find((sub) => sub.id === input.subOrderId);
        if (!one) throw notFound('Подзаказ не найден');
        if (one.state !== 'active') throw new HttpError(409, 'Подзаказ уже в архиве.');
        targets = [one];
      }
      if (targets.length === 0) {
        throw new HttpError(409, 'Отменять нечего: все подзаказы уже в архиве.');
      }
      for (const sub of targets) {
        this.moveSub(tx, { ...loaded, sub }, 'cancel', null, input.reason, viewer);
      }
      this.touch(tx, order, {}, { version: true });
      this.refreshState(tx, id);
      recordEvent(tx, {
        actorId: viewer.id,
        action: 'order.cancelled',
        entityType: 'order',
        entityId: id,
        orderId: id,
        ip: viewer.ip,
        payload: {
          number: order.number,
          subOrders: targets.map((sub) => subNumber(order, sub)),
          reason: input.reason,
        },
      });
    });
    return this.get(id, viewer);
  }

  // ---- Подзаказы ----

  /** Выделение (буква, из основного) или хвост (номер по порядку, от основного или выделения). */
  createSubOrder(orderId: number, input: CreateSubOrderInput, viewer: Viewer): Order {
    this.db.transaction((tx) => {
      const loaded = this.load(tx, orderId, viewer);
      const { order, stages: stageRows } = loaded;
      if (order.state === 'draft') throw new HttpError(409, 'Сначала запустите заказ.');
      const subs = this.subsOf(tx, [orderId]);
      const parent = subs.find((sub) => sub.id === input.parentId);
      if (!parent) throw notFound('Подзаказ не найден');
      const current = stageRows.find((stage) => stage.id === parent.currentStageId);
      const allowed =
        order.responsibleId === viewer.id ||
        viewer.permissions.has('orders.manage') ||
        (parent.state === 'active' && isExecutorOf(viewer, order, current));
      if (!allowed) {
        throw new HttpError(
          403,
          'Выделять части и создавать хвосты может ответственный по заказу или исполнитель текущего этапа.',
        );
      }

      let suffix: string;
      if (input.kind === 'split') {
        if (parent.kind !== 'main') {
          throw new HttpError(422, 'Выделить часть можно только из основного подзаказа.');
        }
        suffix = input.letter ?? '';
        if (subs.some((sub) => sub.kind === 'split' && sub.suffix === suffix)) {
          throw fieldError('letter', 'Такая буква в заказе уже есть');
        }
      } else {
        if (parent.kind === 'tail') {
          throw new HttpError(422, 'Хвост создаётся от основного подзаказа или выделенной части.');
        }
        const tails = subs.filter((sub) => sub.kind === 'tail' && sub.parentId === parent.id);
        const index =
          Math.max(0, ...tails.map((sub) => Number(sub.suffix.slice(parent.suffix.length + 1)))) +
          1;
        if (index > TAIL_LIMIT) throw new HttpError(409, `Не больше ${TAIL_LIMIT} хвостов.`);
        suffix = tailSuffix(parent.suffix, index);
      }
      const start = stageRows.find((stage) => stage.id === input.startStageId);
      if (!start) throw fieldError('startStageId', 'Этап не из схемы заказа');

      const now = new Date();
      const sub = tx
        .insert(subOrders)
        .values({
          orderId,
          parentId: parent.id,
          kind: input.kind,
          suffix,
          state: 'draft',
          createdBy: viewer.id,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
      this.moveSub(tx, { ...loaded, sub }, 'start', start, '', viewer);
      this.touch(tx, order, {});
      this.refreshState(tx, orderId);
      this.refreshSearch(tx, orderId);
      recordEvent(tx, {
        actorId: viewer.id,
        action: 'order.sub_order_created',
        entityType: 'sub_order',
        entityId: sub.id,
        orderId,
        ip: viewer.ip,
        payload: {
          number: order.number,
          subOrder: subNumber(order, sub),
          parent: subNumber(order, parent),
          kind: input.kind,
          stage: start.name,
        },
      });
    });
    return this.get(orderId, viewer);
  }

  /** Черновик этапа: значения полей, кроме файлов. Пустые значения убираются. */
  saveStage(subId: number, stageId: number, input: SaveStageInput, viewer: Viewer): Order {
    const orderId = this.db.transaction((tx) => {
      const loaded = this.loadSubForChange(tx, subId, viewer, input.version);
      const { order, sub } = loaded;
      const stage = loaded.stages.find((row) => row.id === stageId);
      if (!stage) throw notFound('Этап не найден');
      assertCanAct(viewer, order, sub, stage);

      const fieldsById = new Map(stage.fields.map((field) => [field.id, field]));
      const errors: Record<string, string> = {};
      const values: StageValues = {};
      for (const [fieldId, value] of Object.entries(input.values)) {
        const field = fieldsById.get(fieldId);
        if (!field) {
          errors[fieldId] = 'Такого поля в этапе нет';
          continue;
        }
        const problem = stageValueProblem(field, value);
        if (problem) {
          errors[fieldId] = problem;
          continue;
        }
        if (value === null || value === '') continue;
        if (field.type === 'user' && typeof value === 'number') {
          const user = tx.select({ id: users.id }).from(users).where(eq(users.id, value)).get();
          if (!user) {
            errors[fieldId] = 'Сотрудник не найден';
            continue;
          }
        }
        values[fieldId] = typeof value === 'string' ? value.trim() : value;
      }
      if (Object.keys(errors).length > 0) {
        throw new HttpError(422, 'Проверьте выделенные поля.', { fields: errors });
      }

      const before = this.valuesOf(tx, sub.id, stage.id);
      const changed = stage.fields
        .filter((field) => JSON.stringify(before[field.id]) !== JSON.stringify(values[field.id]))
        .map((field) => field.label);
      if (changed.length === 0) return order.id;

      const now = new Date();
      tx.insert(subOrderStages)
        .values({ subOrderId: sub.id, orderStageId: stage.id, values, updatedAt: now })
        .onConflictDoUpdate({
          target: [subOrderStages.subOrderId, subOrderStages.orderStageId],
          set: { values, updatedAt: now },
        })
        .run();
      // Время переходов может совпадать. Меняем только последнее посещение подзаказа.
      const visit = tx
        .select({ id: subOrderMoves.id })
        .from(subOrderMoves)
        .where(eq(subOrderMoves.subOrderId, sub.id))
        .orderBy(desc(subOrderMoves.id))
        .limit(1);
      const updated = tx
        .update(subOrderMoves)
        .set({ stageValues: values })
        .where(and(inArray(subOrderMoves.id, visit), eq(subOrderMoves.toStageId, stage.id)))
        .run();
      if (!updated.changes) throw new HttpError(409, 'Не найдено текущее прохождение этапа.');
      this.touchSub(tx, sub, {});
      this.touch(tx, order, {});
      recordEvent(tx, {
        actorId: viewer.id,
        action: 'order.stage_saved',
        entityType: 'sub_order',
        entityId: sub.id,
        orderId: order.id,
        ip: viewer.ip,
        payload: {
          number: order.number,
          subOrder: subNumber(order, sub),
          stage: stage.name,
          fields: changed,
        },
      });
      return order.id;
    });
    return this.get(orderId, viewer);
  }

  /** «Готово»: обязательные поля заполнены – подзаказ переходит дальше по схеме (или в архив). */
  forward(subId: number, input: ForwardInput, viewer: Viewer): Order {
    const orderId = this.db.transaction((tx) => {
      const loaded = this.loadSubForChange(tx, subId, viewer, input.version);
      const { order, sub } = loaded;
      const stage = loaded.stages.find((row) => row.id === sub.currentStageId);
      if (!stage) throw new HttpError(409, 'Подзаказ не на этапе.');
      assertCanAct(viewer, order, sub, stage);

      const missing = missingRequiredFields(stage.fields, this.valuesOf(tx, sub.id, stage.id));
      if (missing.length > 0) {
        throw new HttpError(
          422,
          `Заполните обязательные поля: ${missing.map((field) => `«${field.label}»`).join(', ')}.`,
          { fields: Object.fromEntries(missing.map((field) => [field.id, 'Обязательное поле'])) },
        );
      }

      let target: StageRow | null = null;
      if (input.toStageId === null) {
        if (!stage.toArchive) throw fieldError('toStageId', 'Отсюда в архив не отправить');
      } else {
        target = loaded.stages.find((row) => row.id === input.toStageId) ?? null;
        if (!target || !stage.next.includes(target.id)) {
          throw fieldError('toStageId', 'Такого перехода в схеме нет');
        }
      }
      const status = this.moveSub(tx, loaded, 'forward', target, '', viewer);
      this.touch(tx, order, {});
      this.refreshState(tx, order.id);
      this.recordMove(tx, loaded, 'forward', stage, target, '', status, viewer);
      return order.id;
    });
    return this.get(orderId, viewer);
  }

  /** «Вернуть»: на этап, с которого подзаказ пришёл. */
  returnBack(subId: number, input: ReturnInput, viewer: Viewer): Order {
    const orderId = this.db.transaction((tx) => {
      const loaded = this.loadSubForChange(tx, subId, viewer, input.version);
      const { order, sub } = loaded;
      const stage = loaded.stages.find((row) => row.id === sub.currentStageId);
      if (!stage) throw new HttpError(409, 'Подзаказ не на этапе.');
      assertCanAct(viewer, order, sub, stage);
      const targetId = previousStage(this.movesOf(tx, [sub.id]));
      const target = loaded.stages.find((row) => row.id === targetId);
      if (!target) {
        throw new HttpError(409, 'Возвращать некуда: подзаказ начал путь с этого этапа.');
      }
      const status = this.moveSub(tx, loaded, 'return', target, input.comment, viewer);
      this.touch(tx, order, {});
      this.recordMove(tx, loaded, 'return', stage, target, input.comment, status, viewer);
      return order.id;
    });
    return this.get(orderId, viewer);
  }

  /** Из архива – на этап, с которого подзаказ туда ушёл (право – на маршруте). */
  unarchive(subId: number, version: number, viewer: Viewer): Order {
    const orderId = this.db.transaction((tx) => {
      const loaded = this.loadSubForChange(tx, subId, viewer, version);
      const { order, sub } = loaded;
      if (sub.state !== 'archived') throw new HttpError(409, 'Подзаказ не в архиве.');
      const targetId = previousStage(this.movesOf(tx, [sub.id]));
      const target = loaded.stages.find((row) => row.id === targetId);
      if (!target) throw new HttpError(409, 'Неизвестно, с какого этапа подзаказ ушёл в архив.');
      const status = this.moveSub(tx, loaded, 'unarchive', target, '', viewer);
      this.touch(tx, order, {});
      this.refreshState(tx, order.id);
      this.recordMove(tx, loaded, 'unarchive', null, target, '', status, viewer);
      return order.id;
    });
    return this.get(orderId, viewer);
  }

  /** Статус подзаказа – исполнитель текущего этапа, ответственный или с правом управлять. */
  setStatus(subId: number, input: SetStatusInput, viewer: Viewer): Order {
    const orderId = this.db.transaction((tx) => {
      const loaded = this.loadSubForChange(tx, subId, viewer, input.version);
      const { order, sub } = loaded;
      if (sub.state !== 'active') {
        throw new HttpError(409, 'Статус меняют, пока подзаказ в работе.');
      }
      const stage = loaded.stages.find((row) => row.id === sub.currentStageId);
      if (!canAct(viewer, order, sub, stage) && !viewer.permissions.has('orders.manage')) {
        throw new HttpError(403, 'Статус меняет исполнитель текущего этапа или ответственный.');
      }
      if (input.statusId === sub.statusId) return order.id;
      if (input.statusId !== null) {
        const status = assertAssignableStatus(tx, input.statusId, 'statusId');
        if (status.code !== null) {
          throw fieldError('statusId', `Статус «${status.name}» ставится отменой`);
        }
      }
      const names = statusRefs(tx);
      this.touchSub(tx, sub, { statusId: input.statusId });
      this.touch(tx, order, {});
      recordEvent(tx, {
        actorId: viewer.id,
        action: 'order.status_changed',
        entityType: 'sub_order',
        entityId: sub.id,
        orderId: order.id,
        ip: viewer.ip,
        payload: {
          number: order.number,
          subOrder: subNumber(order, sub),
          from: sub.statusId === null ? null : (names.get(sub.statusId)?.name ?? null),
          to: input.statusId === null ? null : (names.get(input.statusId)?.name ?? null),
        },
      });
      return order.id;
    });
    return this.get(orderId, viewer);
  }

  /** Комментарий к заказу – любой, кто видит заказ; можно отметить подзаказ. */
  addComment(orderId: number, input: CreateCommentInput, viewer: Viewer): Order {
    this.db.transaction((tx) => {
      const { order } = this.load(tx, orderId, viewer);
      let subLabel: string | null = null;
      if (input.subOrderId !== null) {
        const sub = this.subsOf(tx, [orderId]).find((item) => item.id === input.subOrderId);
        if (!sub) throw fieldError('subOrderId', 'Подзаказ не из этого заказа');
        subLabel = subNumber(order, sub);
      }
      const now = new Date();
      const comment = tx
        .insert(comments)
        .values({
          orderId,
          subOrderId: input.subOrderId,
          authorId: viewer.id,
          text: input.text,
          createdAt: now,
        })
        .returning()
        .get();
      this.touch(tx, order, {});
      recordEvent(tx, {
        actorId: viewer.id,
        action: 'order.comment_added',
        entityType: 'comment',
        entityId: comment.id,
        orderId,
        ip: viewer.ip,
        payload: { number: order.number, ...(subLabel ? { subOrder: subLabel } : {}) },
      });
    });
    return this.get(orderId, viewer);
  }

  /** Изменение заказа извне (финансы, файлы): время «изменён» в списке. */
  touchOrder(tx: Tx, order: OrderRow): void {
    this.touch(tx, order, {});
  }

  // ---- Загрузка и проверки ----

  /** Заказ, его схема – если сотрудник его видит; иначе 404. */
  load(db: AppDb | Tx, id: number, viewer: Viewer): Loaded {
    const order = db.select().from(orders).where(eq(orders.id, id)).get();
    if (!order) throw orderNotFound();
    const stageRows = this.stagesOf(db, id);
    if (!canViewOrder(viewer, order, stageRows)) throw orderNotFound();
    return { order, stages: stageRows };
  }

  /** Подзаказ с его заказом и схемой – если сотрудник видит заказ; иначе 404. */
  loadSub(db: AppDb | Tx, subId: number, viewer: Viewer): LoadedSub {
    // Один ответ и для «нет такого», и для «не видит заказ» – не выдаём, что подзаказ есть.
    const subNotFound = () => notFound('Подзаказ не найден');
    const sub = db.select().from(subOrders).where(eq(subOrders.id, subId)).get();
    if (!sub) throw subNotFound();
    const order = db.select().from(orders).where(eq(orders.id, sub.orderId)).get();
    const stageRows = this.stagesOf(db, sub.orderId);
    if (!order || !canViewOrder(viewer, order, stageRows)) throw subNotFound();
    return { order, stages: stageRows, sub };
  }

  private loadForChange(tx: Tx, id: number, viewer: Viewer, version: number): Loaded {
    const loaded = this.load(tx, id, viewer);
    if (loaded.order.version !== version) throw conflict();
    return loaded;
  }

  private loadSubForChange(tx: Tx, subId: number, viewer: Viewer, version: number): LoadedSub {
    const loaded = this.loadSub(tx, subId, viewer);
    if (loaded.sub.version !== version) throw conflict();
    return loaded;
  }

  private assertNumberFree(tx: Tx, number: string, exceptId?: number): void {
    const taken = tx
      .select({ id: orders.id, number: orders.number })
      .from(orders)
      .where(isNull(orders.deletedAt))
      .all()
      .some((row) => row.id !== exceptId && sameNumber(row.number, number));
    if (taken) throw fieldError('number', 'Заказ с таким номером уже есть');
  }

  // ---- Изменения ----

  /** Снимок схемы шаблона: этапы с полями и исполнителями, переходы – на id этапов заказа. */
  private snapshotScheme(tx: Tx, orderId: number, templateId: number): void {
    const rows = tx
      .select({ link: templateStages, stage: stages })
      .from(templateStages)
      .innerJoin(stages, eq(stages.id, templateStages.stageId))
      .where(eq(templateStages.templateId, templateId))
      .orderBy(asc(templateStages.position))
      .all();
    if (rows.length === 0) throw new HttpError(409, 'В схеме нет этапов.');
    const idByLibrary = new Map<number, number>();
    for (const [position, { link, stage }] of rows.entries()) {
      const inserted = tx
        .insert(orderStages)
        .values({
          orderId,
          position,
          sourceStageId: stage.id,
          name: stage.name,
          description: stage.description,
          executors: stage.executors,
          defaultStatusId: stage.defaultStatusId,
          fields: stage.fields,
          next: [],
          toArchive: link.toArchive,
        })
        .returning()
        .get();
      idByLibrary.set(stage.id, inserted.id);
    }
    for (const { link } of rows) {
      const id = idByLibrary.get(link.stageId);
      if (id === undefined) continue;
      tx.update(orderStages)
        .set({ next: link.next.flatMap((stageId) => idByLibrary.get(stageId) ?? []) })
        .where(eq(orderStages.id, id))
        .run();
    }
  }

  /**
   * Переход подзаказа: строка в истории, новое положение, статус. При входе на этап – его статус
   * по умолчанию; при отмене – «Отменён»; из архива после отмены – снова по этапу.
   * Возвращает смену статуса (для журнала), если она была.
   */
  private moveSub(
    tx: Tx,
    { sub }: LoadedSub,
    kind: MoveKind,
    to: StageRow | null,
    comment: string,
    viewer: Viewer,
  ): { from: number | null; to: number | null } | null {
    const now = new Date();
    tx.insert(subOrderMoves)
      .values({
        subOrderId: sub.id,
        kind,
        fromStageId: sub.currentStageId,
        toStageId: to?.id ?? null,
        stageValues: to ? this.valuesOf(tx, sub.id, to.id) : null,
        comment,
        actorId: viewer.id,
        at: now,
      })
      .run();
    let statusId = sub.statusId;
    if (kind === 'cancel') statusId = cancelledStatusId(tx);
    else if (to?.defaultStatusId != null) statusId = to.defaultStatusId;
    else if (kind === 'unarchive' && statusId === cancelledStatusId(tx)) statusId = null;
    this.touchSub(tx, sub, {
      currentStageId: to?.id ?? null,
      state: to ? 'active' : 'archived',
      statusId,
    });
    return statusId === sub.statusId ? null : { from: sub.statusId, to: statusId };
  }

  private recordMove(
    tx: Tx,
    { order, sub }: LoadedSub,
    kind: MoveKind,
    from: StageRow | null,
    to: StageRow | null,
    comment: string,
    status: { from: number | null; to: number | null } | null,
    viewer: Viewer,
  ): void {
    const names = status ? statusRefs(tx) : null;
    recordEvent(tx, {
      actorId: viewer.id,
      action: 'order.moved',
      entityType: 'sub_order',
      entityId: sub.id,
      orderId: order.id,
      ip: viewer.ip,
      payload: {
        number: order.number,
        subOrder: subNumber(order, sub),
        kind,
        from: from?.name ?? null,
        to: to?.name ?? null,
        ...(comment ? { comment } : {}),
        ...(status && names
          ? { status: status.to === null ? null : (names.get(status.to)?.name ?? null) }
          : {}),
      },
    });
  }

  /** Изменение заказа: время всегда, версия – при правке шапки и общих действиях. */
  private touch(
    tx: Tx,
    order: OrderRow,
    patch: Partial<typeof orders.$inferInsert>,
    { version = false } = {},
  ): void {
    tx.update(orders)
      .set({ ...patch, ...(version ? { version: order.version + 1 } : {}), updatedAt: new Date() })
      .where(eq(orders.id, order.id))
      .run();
  }

  /** Любое изменение подзаказа увеличивает его version. */
  private touchSub(tx: Tx, sub: SubRow, patch: Partial<typeof subOrders.$inferInsert>): void {
    tx.update(subOrders)
      .set({ ...patch, version: sub.version + 1, updatedAt: new Date() })
      .where(eq(subOrders.id, sub.id))
      .run();
  }

  private refreshState(tx: Tx, orderId: number): void {
    tx.update(orders)
      .set({ state: orderState(this.subsOf(tx, [orderId])) })
      .where(eq(orders.id, orderId))
      .run();
  }

  /** Для поиска: номер, номера подзаказов, системный ID и покупатель в нижнем регистре. */
  private refreshSearch(tx: Tx, orderId: number): void {
    const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) return;
    const numbers = this.subsOf(tx, [orderId]).map((sub) => subNumber(order, sub));
    tx.update(orders)
      .set({
        searchText: [...numbers, order.systemId ?? '', order.customer]
          .join(' ')
          .toLocaleLowerCase('ru'),
      })
      .where(eq(orders.id, orderId))
      .run();
  }

  /** Системный ID вида `265-2026`: сквозной номер в пределах года. */
  private nextSystemId(tx: Tx, now: Date): string {
    const suffix = `-${now.getFullYear()}`;
    const last = tx
      .select({ systemId: orders.systemId })
      .from(orders)
      .all()
      .filter((row) => row.systemId?.endsWith(suffix))
      .reduce((max, row) => Math.max(max, Number(row.systemId?.slice(0, -suffix.length))), 0);
    return `${last + 1}${suffix}`;
  }

  // ---- Чтение ----

  private commentsOf(orderId: number, refs: Refs): Comment[] {
    return this.db
      .select()
      .from(comments)
      .where(eq(comments.orderId, orderId))
      .orderBy(asc(comments.id))
      .all()
      .map((row) => ({
        id: row.id,
        subOrderId: row.subOrderId,
        author: refs.users.get(row.authorId) ?? null,
        text: row.text,
        createdAt: row.createdAt.toISOString(),
      }));
  }

  /** Записи финансов (новые сверху) и итоги по валютам. */
  private financeOf(
    orderId: number,
    fileRows: FileRow[],
    refs: Refs,
  ): Omit<Order['finance'], 'canEdit'> {
    const currencyById = new Map(
      this.db
        .select()
        .from(currencies)
        .all()
        .map((row) => [row.id, { id: row.id, code: row.code, name: row.name }]),
    );
    const rows = this.db
      .select()
      .from(financeEntries)
      .where(eq(financeEntries.orderId, orderId))
      .orderBy(desc(financeEntries.date), desc(financeEntries.id))
      .all();
    const totals = new Map<number, FinanceTotal>();
    for (const row of rows) {
      const currency = currencyById.get(row.currencyId);
      if (!currency) continue;
      const total = totals.get(row.currencyId) ?? { currency, paid: 0, shipped: 0, balance: 0 };
      if (row.kind === 'payment') total.paid += row.amount;
      else total.shipped += row.amount;
      totals.set(row.currencyId, total);
    }
    return {
      entries: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        amount: fromMinor(row.amount),
        currency: currencyById.get(row.currencyId) ?? { id: row.currencyId, code: '', name: '' },
        date: row.date,
        comment: row.comment,
        subOrderId: row.subOrderId,
        version: row.version,
        createdBy: refs.users.get(row.createdBy) ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        files: fileRows
          .filter((file) => file.financeEntryId === row.id)
          .map((file) => fileOf(file, refs.users)),
      })),
      totals: [...totals.values()].map((total) => ({
        ...total,
        paid: fromMinor(total.paid),
        shipped: fromMinor(total.shipped),
        balance: fromMinor(total.paid - total.shipped),
      })),
    };
  }

  private stagesOf(db: AppDb | Tx, orderId: number): StageRow[] {
    return db
      .select()
      .from(orderStages)
      .where(eq(orderStages.orderId, orderId))
      .orderBy(asc(orderStages.position))
      .all();
  }

  private subsOf(db: AppDb | Tx, orderIds: number[]): SubRow[] {
    return chunks(orderIds)
      .flatMap((part) => db.select().from(subOrders).where(inArray(subOrders.orderId, part)).all())
      .sort((a, b) => a.id - b.id);
  }

  private movesOf(db: AppDb | Tx, subIds: number[]): MoveRow[] {
    return chunks(subIds)
      .flatMap((part) =>
        db.select().from(subOrderMoves).where(inArray(subOrderMoves.subOrderId, part)).all(),
      )
      .sort((a, b) => a.id - b.id);
  }

  private valuesOf(db: AppDb | Tx, subId: number, stageId: number): StageValues {
    return (
      db
        .select({ values: subOrderStages.values })
        .from(subOrderStages)
        .where(and(eq(subOrderStages.subOrderId, subId), eq(subOrderStages.orderStageId, stageId)))
        .get()?.values ?? {}
    );
  }

  /**
   * Видимость: черновик – только автору; остальное без права «видеть все» – ответственному и
   * тем, кто назван исполнителем хотя бы одного этапа схемы. Удалённые черновики – никому.
   */
  private visibility(viewer: Viewer): SQL | undefined {
    const own = viewer.permissions.has('orders.view_all')
      ? undefined
      : or(
          eq(orders.responsibleId, viewer.id),
          exists(
            this.db
              .select({ one: sql`1` })
              .from(orderStages)
              .where(
                and(
                  eq(orderStages.orderId, orders.id),
                  executorsMention(orderStages.executors, viewer),
                ),
              ),
          ),
        );
    return and(
      isNull(orders.deletedAt),
      or(
        and(eq(orders.state, 'draft'), eq(orders.createdBy, viewer.id)),
        and(ne(orders.state, 'draft'), own),
      ),
    );
  }

  /** Текущий этап подзаказа – этого сотрудника (запрос с join sub_orders, order_stages, orders). */
  private executorOfCurrent(viewer: Viewer): SQL | undefined {
    return or(
      and(
        sql`json_extract(${orderStages.executors}, '$.responsible') = 1`,
        eq(orders.responsibleId, viewer.id),
      ),
      executorsMention(orderStages.executors, viewer),
    );
  }

  /** В заказе есть подзаказ в работе, текущий этап которого – этого сотрудника. */
  private waitingFor(viewer: Viewer): SQL {
    return exists(
      this.db
        .select({ one: sql`1` })
        .from(subOrders)
        .innerJoin(orderStages, eq(orderStages.id, subOrders.currentStageId))
        .where(
          and(
            eq(subOrders.orderId, orders.id),
            eq(subOrders.state, 'active'),
            this.executorOfCurrent(viewer),
          ),
        ),
    );
  }

  private summaryBase(
    order: OrderRow,
    refs: Refs,
    templateNames?: Map<number, string>,
  ): Omit<OrderSummary, 'subOrders'> {
    const templateName =
      templateNames?.get(order.templateId) ??
      this.db
        .select({ name: templates.name })
        .from(templates)
        .where(eq(templates.id, order.templateId))
        .get()?.name ??
      '';
    return {
      id: order.id,
      number: order.number,
      systemId: order.systemId,
      customer: order.customer,
      state: order.state,
      template: { id: order.templateId, name: templateName },
      responsible: refOf(refs.users, order.responsibleId),
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
    };
  }

  private summaries(rows: OrderRow[], viewer: Viewer): OrderSummary[] {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const refs = loadRefs(this.db);
    const statusesById = statusRefs(this.db);
    const stageById = new Map(
      chunks(ids)
        .flatMap((part) =>
          this.db.select().from(orderStages).where(inArray(orderStages.orderId, part)).all(),
        )
        .map((stage) => [stage.id, stage]),
    );
    const subs = this.subsOf(this.db, ids);
    const subsByOrder = new Map<number, SubRow[]>();
    for (const sub of subs) {
      const list = subsByOrder.get(sub.orderId);
      if (list) list.push(sub);
      else subsByOrder.set(sub.orderId, [sub]);
    }
    const templateNames = new Map(
      this.db
        .select({ id: templates.id, name: templates.name })
        .from(templates)
        .all()
        .map((row) => [row.id, row.name]),
    );
    const lastMoveKind = new Map<number, MoveKind>();
    for (const move of this.movesOf(
      this.db,
      subs.filter((sub) => sub.state === 'archived').map((sub) => sub.id),
    )) {
      lastMoveKind.set(move.subOrderId, move.kind);
    }

    return rows.map((order) => ({
      ...this.summaryBase(order, refs, templateNames),
      subOrders: (subsByOrder.get(order.id) ?? []).map((sub) => {
        const stage = sub.currentStageId === null ? undefined : stageById.get(sub.currentStageId);
        return {
          id: sub.id,
          kind: sub.kind,
          number: subNumber(order, sub),
          state: sub.state,
          createdAt: sub.createdAt.toISOString(),
          stage: stage
            ? {
                id: stage.id,
                libraryId: stage.sourceStageId,
                name: stage.name,
                position: stage.position,
                executors: executorsView(stage.executors, refs),
              }
            : null,
          status: sub.statusId === null ? null : (statusesById.get(sub.statusId) ?? null),
          cancelled: sub.state === 'archived' && lastMoveKind.get(sub.id) === 'cancel',
          waitingForMe: sub.state === 'active' && isExecutorOf(viewer, order, stage),
        };
      }),
    }));
  }
}

/**
 * Списки id – порциями: SQLite не принимает в одном запросе больше 32 766 параметров, и без
 * порций список заказов ломался бы, как только видимых заказов станет больше.
 */
const ID_CHUNK = 500;

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += ID_CHUNK) out.push(items.slice(i, i + ID_CHUNK));
  return out;
}

function refOf(refs: Map<number, UserRef>, id: number): UserRef {
  return refs.get(id) ?? { id, login: '', fullName: 'Удалённый сотрудник' };
}

/** % и _ в поиске – обычные символы, а не шаблон LIKE. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
