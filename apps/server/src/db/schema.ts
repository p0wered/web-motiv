// Схема БД (PLAN.md §4, REWORK.md §4.9). Миграции генерирует drizzle-kit: `npm run db:generate`.
// До первого релиза схему можно менять как угодно и пересоздавать миграции заново.
import {
  FINANCE_KINDS,
  MOVE_KINDS,
  ORDER_STATES,
  type Permission,
  STATUS_COLORS,
  type StageExecutors,
  type StageField,
  type StageValues,
  SUB_ORDER_KINDS,
  SUB_ORDER_STATES,
} from '@webmotiv/shared';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/** Время – миллисекунды Unix в INTEGER, в коде – Date. */
const timestamp = (name: string) => integer(name, { mode: 'timestamp_ms' });

export const users = sqliteTable(
  'users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    login: text('login').notNull(),
    fullName: text('full_name').notNull(),
    passwordHash: text('password_hash').notNull(),
    /** Временный пароль от администратора: при входе сотрудник задаёт свой. */
    mustChangePassword: integer('must_change_password', { mode: 'boolean' })
      .notNull()
      .default(true),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdAt: timestamp('created_at').notNull(),
    lastLoginAt: timestamp('last_login_at'),
  },
  (t) => [uniqueIndex('users_login_unique').on(sql`lower(${t.login})`)],
);

export const roles = sqliteTable('roles', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull().unique(),
  permissions: text('permissions', { mode: 'json' }).$type<Permission[]>().notNull().default([]),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
});

export const userRoles = sqliteTable(
  'user_roles',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: integer('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] }), index('user_roles_role').on(t.roleId)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    /** SHA-256 от токена из cookie; сам токен не хранится. */
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').notNull(),
    lastSeenAt: timestamp('last_seen_at').notNull(),
    idleExpiresAt: timestamp('idle_expires_at').notNull(),
    absoluteExpiresAt: timestamp('absolute_expires_at').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
  },
  (t) => [index('sessions_user').on(t.userId), index('sessions_idle').on(t.idleExpiresAt)],
);

/** Статусы подзаказов: справочник с цветами (REWORK.md §4.6). */
export const statuses = sqliteTable('statuses', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  color: text('color', { enum: STATUS_COLORS }).notNull(),
  /** Встроенный статус (`cancelled` – «Отменён»); у обычных – пусто. */
  code: text('code').unique(),
  archivedAt: timestamp('archived_at'),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
});

/** Библиотека этапов. */
export const stages = sqliteTable('stages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  /** Ответственный по заказу, роли и сотрудники – кто работает на этапе. */
  executors: text('executors', { mode: 'json' }).$type<StageExecutors>().notNull(),
  defaultStatusId: integer('default_status_id').references(() => statuses.id),
  fields: text('fields', { mode: 'json' }).$type<StageField[]>().notNull().default([]),
  archivedAt: timestamp('archived_at'),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
});

/** Шаблоны схем: этапы из библиотеки и переходы между ними. */
export const templates = sqliteTable('templates', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  archivedAt: timestamp('archived_at'),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
});

export const templateStages = sqliteTable(
  'template_stages',
  {
    templateId: integer('template_id')
      .notNull()
      .references(() => templates.id, { onDelete: 'cascade' }),
    stageId: integer('stage_id')
      .notNull()
      .references(() => stages.id),
    /** Порядок показа; первый этап – вход в схему. */
    position: integer('position').notNull(),
    /** id этапов библиотеки, на которые можно перейти отсюда. */
    next: text('next', { mode: 'json' }).$type<number[]>().notNull().default([]),
    toArchive: integer('to_archive', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.templateId, t.position] }),
    uniqueIndex('template_stages_stage').on(t.templateId, t.stageId),
    index('template_stages_library').on(t.stageId),
  ],
);

/** Заказ – общее для всех подзаказов: номер, покупатель, ответственный, схема. */
export const orders = sqliteTable(
  'orders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** Номер офиса (`33201`): вводится вручную; к нему приписываются суффиксы подзаказов. */
    number: text('number').notNull(),
    /** Системный ID вида `265-2026` – присваивается при запуске черновика. */
    systemId: text('system_id').unique(),
    customer: text('customer').notNull(),
    comment: text('comment').notNull().default(''),
    /** Номера, ID и покупатель в нижнем регистре – для поиска: LIKE в SQLite не знает кириллицу. */
    searchText: text('search_text').notNull().default(''),
    templateId: integer('template_id')
      .notNull()
      .references(() => templates.id),
    responsibleId: integer('responsible_id')
      .notNull()
      .references(() => users.id),
    /** Сводка по подзаказам: черновик, есть подзаказ в работе, все в архиве. */
    state: text('state', { enum: ORDER_STATES }).notNull().default('draft'),
    /** Растёт при правке шапки: защита от тихой перезаписи чужих правок. */
    version: integer('version').notNull().default(0),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
    /** Удалённый черновик: скрыт отовсюду, журнал о нём остаётся. */
    deletedAt: timestamp('deleted_at'),
  },
  (t) => [
    index('orders_state').on(t.state),
    index('orders_responsible').on(t.responsibleId),
    index('orders_template').on(t.templateId),
  ],
);

/** Этапы заказа – снимок схемы шаблона на момент создания заказа (с переходами). */
export const orderStages = sqliteTable(
  'order_stages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id),
    position: integer('position').notNull(),
    sourceStageId: integer('source_stage_id').references(() => stages.id, {
      onDelete: 'set null',
    }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    executors: text('executors', { mode: 'json' }).$type<StageExecutors>().notNull(),
    defaultStatusId: integer('default_status_id').references(() => statuses.id),
    fields: text('fields', { mode: 'json' }).$type<StageField[]>().notNull(),
    /** id этапов этого заказа, на которые можно перейти отсюда. */
    next: text('next', { mode: 'json' }).$type<number[]>().notNull().default([]),
    toArchive: integer('to_archive', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [uniqueIndex('order_stages_position').on(t.orderId, t.position)],
);

/** Подзаказ – то, что идёт по схеме: основной, выделение или хвост. */
export const subOrders = sqliteTable(
  'sub_orders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id),
    parentId: integer('parent_id').references((): AnySQLiteColumn => subOrders.id),
    kind: text('kind', { enum: SUB_ORDER_KINDS }).notNull(),
    /** К номеру заказа: пусто у основного, `R` у выделения, `-01` / `R-02` у хвоста. */
    suffix: text('suffix').notNull(),
    state: text('state', { enum: SUB_ORDER_STATES }).notNull(),
    /** Где подзаказ сейчас; пусто – черновик или архив. */
    currentStageId: integer('current_stage_id').references(() => orderStages.id),
    statusId: integer('status_id').references(() => statuses.id),
    /** Растёт при каждом изменении подзаказа. */
    version: integer('version').notNull().default(0),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('sub_orders_suffix').on(t.orderId, t.suffix),
    index('sub_orders_current').on(t.state, t.currentStageId),
  ],
);

/** Значения полей этапа у подзаказа. */
export const subOrderStages = sqliteTable(
  'sub_order_stages',
  {
    subOrderId: integer('sub_order_id')
      .notNull()
      .references(() => subOrders.id),
    orderStageId: integer('order_stage_id')
      .notNull()
      .references(() => orderStages.id),
    values: text('values', { mode: 'json' }).$type<StageValues>().notNull().default({}),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.subOrderId, t.orderStageId] })],
);

/** Путь подзаказа: каждый переход – строка; основа для «Вернуть» и истории. */
export const subOrderMoves = sqliteTable(
  'sub_order_moves',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    subOrderId: integer('sub_order_id')
      .notNull()
      .references(() => subOrders.id),
    kind: text('kind', { enum: MOVE_KINDS }).notNull(),
    fromStageId: integer('from_stage_id').references(() => orderStages.id),
    /** Пусто – архив. */
    toStageId: integer('to_stage_id').references(() => orderStages.id),
    comment: text('comment').notNull().default(''),
    actorId: integer('actor_id').references(() => users.id),
    at: timestamp('at').notNull(),
  },
  (t) => [index('sub_order_moves_sub').on(t.subOrderId)],
);

/** Валюты финансовых записей. */
export const currencies = sqliteTable('currencies', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** Код ISO 4217: RUB, USD, CNY. */
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  archivedAt: timestamp('archived_at'),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
});

/**
 * Финансы заказа (REWORK.md §4.8): оплаты и отгрузки. Общие для всех подзаказов, с этапами не
 * связаны – правятся при любом положении заказа.
 */
export const financeEntries = sqliteTable(
  'finance_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id),
    /** Если запись относится к одному подзаказу (например, к выделению на другое юрлицо). */
    subOrderId: integer('sub_order_id').references(() => subOrders.id),
    kind: text('kind', { enum: FINANCE_KINDS }).notNull(),
    /** В копейках (центах): без ошибок округления. */
    amount: integer('amount').notNull(),
    currencyId: integer('currency_id')
      .notNull()
      .references(() => currencies.id),
    /** Дата операции `ГГГГ-ММ-ДД`. */
    date: text('date').notNull(),
    comment: text('comment').notNull().default(''),
    version: integer('version').notNull().default(0),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [index('finance_entries_order').on(t.orderId)],
);

/** Комментарии к заказу; можно отметить подзаказ. */
export const comments = sqliteTable(
  'comments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id),
    subOrderId: integer('sub_order_id').references(() => subOrders.id),
    authorId: integer('author_id')
      .notNull()
      .references(() => users.id),
    text: text('text').notNull(),
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [index('comments_order').on(t.orderId)],
);

/**
 * Файлы – версии документов. Документ (`document_id`) – либо файл поля этапа подзаказа, либо
 * вложение финансовой записи. Старые версии остаются только для чтения.
 */
export const files = sqliteTable(
  'files',
  {
    /** UUID – он же имя файла в data/files. */
    id: text('id').primaryKey(),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id),
    /** Общий id всех версий документа – id его первой версии. */
    documentId: text('document_id').notNull(),
    version: integer('version').notNull(),
    subOrderId: integer('sub_order_id').references(() => subOrders.id),
    orderStageId: integer('order_stage_id').references(() => orderStages.id),
    fieldId: text('field_id'),
    financeEntryId: integer('finance_entry_id').references(() => financeEntries.id),
    originalName: text('original_name').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    uploadedBy: integer('uploaded_by')
      .notNull()
      .references(() => users.id),
    uploadedAt: timestamp('uploaded_at').notNull(),
  },
  (t) => [
    index('files_order').on(t.orderId),
    index('files_document').on(t.documentId),
    index('files_sub_order_stage').on(t.subOrderId, t.orderStageId),
    index('files_finance').on(t.financeEntryId),
    uniqueIndex('files_document_version').on(t.documentId, t.version),
    check(
      'files_owner',
      sql`(${t.financeEntryId} IS NOT NULL) <> (${t.subOrderId} IS NOT NULL AND ${t.orderStageId} IS NOT NULL AND ${t.fieldId} IS NOT NULL)`,
    ),
  ],
);

/** Журнал событий: только добавление. История заказа – выборка по order_id. */
export const events = sqliteTable(
  'events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    at: timestamp('at').notNull(),
    /** Пусто – система или неизвестный пользователь (например, неудачный вход). */
    actorId: integer('actor_id').references(() => users.id),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    orderId: integer('order_id').references(() => orders.id),
    ip: text('ip'),
    payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>(),
  },
  (t) => [
    index('events_at').on(t.at),
    index('events_order').on(t.orderId),
    index('events_actor').on(t.actorId),
  ],
);
