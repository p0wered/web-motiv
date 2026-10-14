import { z } from 'zod';
import { FINANCE_KINDS } from '../domain/finance.ts';
import {
  MOVE_KINDS,
  ORDER_STATES,
  orderNumberSchema,
  SUB_ORDER_KINDS,
  SUB_ORDER_STATES,
  splitLetterSchema,
} from '../domain/orders.ts';
import { stageFieldsSchema, stageFieldValueSchema } from '../domain/stage-fields.ts';
import { executorsViewSchema, userRefSchema } from './common.ts';
import { eventSchema } from './events.ts';
import { commentSchema, currencyRefSchema } from './finance.ts';
import { statusRefSchema } from './statuses.ts';

export const customerSchema = z.string().trim().min(1, 'Укажите покупателя').max(200);
const orderCommentSchema = z.string().trim().max(2000);
const reasonSchema = z.string().trim().max(500).default('');
const idSchema = z.number().int().positive();
/** Версия, которую видел клиент: если заказ (подзаказ) успели изменить, правка отклоняется. */
const versionSchema = z.number().int().nonnegative();

/** Новый заказ — черновик: виден только автору, пока тот не запустит его в работу. */
export const createOrderRequestSchema = z.strictObject({
  templateId: z.number().int().positive({ message: 'Выберите схему' }),
  number: orderNumberSchema,
  customer: customerSchema,
  comment: orderCommentSchema.default(''),
});

/** Шапка заказа: номер, покупатель и комментарий — ответственному, ответственный — по праву. */
export const updateOrderRequestSchema = z.strictObject({
  version: versionSchema,
  number: orderNumberSchema.optional(),
  customer: customerSchema.optional(),
  comment: orderCommentSchema.optional(),
  responsibleId: idSchema.optional(),
});

/** Версия заказа — для запуска и удаления черновика. */
export const orderVersionRequestSchema = z.strictObject({ version: versionSchema });

/** Отмена: один подзаказ или (без `subOrderId`) все, что ещё не в архиве. */
export const cancelOrderRequestSchema = z.strictObject({
  version: versionSchema,
  reason: reasonSchema,
  subOrderId: idSchema.optional(),
});

/** Выделение (другое юрлицо, с буквой) или хвост (досылка, номер — по порядку). */
export const createSubOrderRequestSchema = z
  .strictObject({
    parentId: idSchema,
    kind: z.enum(['split', 'tail']),
    letter: splitLetterSchema.optional(),
    startStageId: idSchema,
  })
  .refine((input) => input.kind !== 'split' || input.letter !== undefined, {
    path: ['letter'],
    message: 'Укажите букву',
  });

/** Черновик этапа подзаказа: значения полей, кроме файлов (файлы прикрепляются отдельно). */
export const saveStageRequestSchema = z.strictObject({
  version: versionSchema,
  values: z.record(z.string(), stageFieldValueSchema),
});

/** «Готово»: на какой этап дальше; `null` — в архив. */
export const forwardRequestSchema = z.strictObject({
  version: versionSchema,
  toStageId: idSchema.nullable(),
});

export const returnRequestSchema = z.strictObject({
  version: versionSchema,
  comment: reasonSchema,
});

export const subOrderVersionRequestSchema = z.strictObject({ version: versionSchema });

export const setStatusRequestSchema = z.strictObject({
  version: versionSchema,
  statusId: idSchema.nullable(),
});

export const subOrderStageParamsSchema = z.strictObject({
  id: z.coerce.number().int().positive(),
  stageId: z.coerce.number().int().positive(),
});

/** Списки: в работе, мои черновики, архив, все (кроме черновиков). */
export const ORDER_LIST_VIEWS = ['active', 'drafts', 'archive', 'all'] as const;
export type OrderListView = (typeof ORDER_LIST_VIEWS)[number];

/** Сортировка списка: по этапу и статусу — строка на подзаказ (плоский список). */
export const ORDER_SORTS = ['number', 'customer', 'stage', 'status', 'created', 'updated'] as const;
export type OrderSort = (typeof ORDER_SORTS)[number];

export const ordersQuerySchema = z.strictObject({
  view: z.enum(ORDER_LIST_VIEWS).default('active'),
  /** Только подзаказы, которые ждут вошедшего сотрудника («Мои задачи», «Только мои этапы»). */
  tasks: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .default(false),
  /** Заказы, в схеме которых есть этап вошедшего сотрудника (пройденный, текущий или впереди). */
  mine: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .default(false),
  search: z.string().trim().max(100).optional(),
  templateId: z.coerce.number().int().positive().optional(),
  responsibleId: z.coerce.number().int().positive().optional(),
  /** Этап библиотеки, на котором подзаказ сейчас. */
  stageId: z.coerce.number().int().positive().optional(),
  statusId: z.coerce.number().int().positive().optional(),
  sort: z.enum(ORDER_SORTS).default('updated'),
  dir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** Версия документа: файл поля этапа подзаказа или вложение финансовой записи. */
export const orderFileSchema = z.object({
  id: z.string(),
  /** Общий для всех версий документа. */
  documentId: z.string(),
  version: z.number(),
  stageId: z.number().nullable(),
  fieldId: z.string().nullable(),
  name: z.string(),
  mime: z.string(),
  size: z.number(),
  uploadedAt: z.iso.datetime(),
  uploadedBy: userRefSchema.nullable(),
});

/** Этап схемы заказа — снимок этапа шаблона. */
export const orderStageSchema = z.object({
  id: z.number(),
  position: z.number(),
  name: z.string(),
  description: z.string(),
  executors: executorsViewSchema,
  defaultStatus: statusRefSchema.nullable(),
  fields: stageFieldsSchema,
  next: z.array(z.number()),
  toArchive: z.boolean(),
});

/** Переход в истории подзаказа; `toStageId = null` — архив. */
export const moveSchema = z.object({
  id: z.number(),
  kind: z.enum(MOVE_KINDS),
  fromStageId: z.number().nullable(),
  toStageId: z.number().nullable(),
  comment: z.string(),
  actor: userRefSchema.nullable(),
  at: z.iso.datetime(),
});

export const subOrderSchema = z.object({
  id: z.number(),
  kind: z.enum(SUB_ORDER_KINDS),
  number: z.string(),
  parentId: z.number().nullable(),
  state: z.enum(SUB_ORDER_STATES),
  currentStageId: z.number().nullable(),
  status: statusRefSchema.nullable(),
  version: z.number(),
  createdAt: z.iso.datetime(),
  /** Значения полей по этапам (ключ — id этапа заказа). */
  values: z.record(z.string(), z.record(z.string(), stageFieldValueSchema)),
  /** Все версии документов подзаказа, от старых к новым. */
  files: z.array(orderFileSchema),
  moves: z.array(moveSchema),
  /** Куда отправит «Вернуть» (или на какой этап вернёт из архива). */
  returnToStageId: z.number().nullable(),
  /** Отменён: в архиве после отмены. */
  cancelled: z.boolean(),
  /** Может работать на текущем этапе: исполнитель или ответственный по заказу. */
  canAct: z.boolean(),
  /** Текущий этап — вошедшего сотрудника (без обхода ответственного). */
  waitingForMe: z.boolean(),
  canUnarchive: z.boolean(),
  /** Может выделить из него часть или создать хвост. */
  canCreateChild: z.boolean(),
  /** Может загружать новые версии документов: подзаказ на его этапе (или он ответственный). */
  canEditDocuments: z.boolean(),
});

/** Подзаказ в строке списка. */
export const subOrderSummarySchema = z.object({
  id: z.number(),
  kind: z.enum(SUB_ORDER_KINDS),
  number: z.string(),
  state: z.enum(SUB_ORDER_STATES),
  createdAt: z.iso.datetime(),
  stage: z
    .object({
      id: z.number(),
      /** Этап библиотеки — для фильтра по этапу. */
      libraryId: z.number().nullable(),
      name: z.string(),
      position: z.number(),
      executors: executorsViewSchema,
    })
    .nullable(),
  status: statusRefSchema.nullable(),
  cancelled: z.boolean(),
  waitingForMe: z.boolean(),
});

/** Строка списка заказов. */
export const orderSummarySchema = z.object({
  id: z.number(),
  number: z.string(),
  /** Присваивается при запуске черновика. */
  systemId: z.string().nullable(),
  customer: z.string(),
  state: z.enum(ORDER_STATES),
  template: z.object({ id: z.number(), name: z.string() }),
  responsible: userRefSchema,
  subOrders: z.array(subOrderSummarySchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const ordersResponseSchema = z.object({
  items: z.array(orderSummarySchema),
  /** Сколько всего строк по фильтру. */
  total: z.number(),
  /** Плоский список: у каждой строки один подзаказ (сортировка или фильтр по этапу, статусу). */
  flat: z.boolean(),
});

export const financeEntrySchema = z.object({
  id: z.number(),
  kind: z.enum(FINANCE_KINDS),
  /** В рублях (единицах валюты), до копеек. */
  amount: z.number(),
  currency: currencyRefSchema,
  date: z.string(),
  comment: z.string(),
  subOrderId: z.number().nullable(),
  version: z.number(),
  createdBy: userRefSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  files: z.array(orderFileSchema),
});

/** Итог по валюте: оплачено, отгружено, баланс = оплачено − отгружено. */
export const financeTotalSchema = z.object({
  currency: currencyRefSchema,
  paid: z.number(),
  shipped: z.number(),
  balance: z.number(),
});

export const orderSchema = orderSummarySchema.omit({ subOrders: true }).extend({
  comment: z.string(),
  version: z.number(),
  createdBy: userRefSchema,
  stages: z.array(orderStageSchema),
  subOrders: z.array(subOrderSchema),
  history: z.array(eventSchema),
  comments: z.array(commentSchema),
  finance: z.object({
    entries: z.array(financeEntrySchema),
    totals: z.array(financeTotalSchema),
    /** Право вносить оплаты и отгрузки — при любом этапе. */
    canEdit: z.boolean(),
  }),
  /** Может менять номер, покупателя и комментарий (ответственный или с правом). */
  canEditHeader: z.boolean(),
  /** Может отменить заказ и сменить ответственного. */
  canManage: z.boolean(),
  /** Черновик и вошедший — его автор: может запустить или удалить. */
  canStart: z.boolean(),
});

/** Сотрудники для выбора (поле «Сотрудник», ответственный, исполнители этапа). */
export const directoryUserSchema = z.object({
  id: z.number(),
  fullName: z.string(),
  isActive: z.boolean(),
});
export const directoryResponseSchema = z.array(directoryUserSchema);

export const myTasksCountSchema = z.object({ count: z.number() });

export const stageOptionsSchema = z.array(
  z.object({ id: z.number(), name: z.string(), archived: z.boolean() }),
);

export type OrderListQuery = z.input<typeof ordersQuerySchema>;
export type OrderSummary = z.infer<typeof orderSummarySchema>;
export type SubOrderSummary = z.infer<typeof subOrderSummarySchema>;
export type Order = z.infer<typeof orderSchema>;
export type OrderStage = z.infer<typeof orderStageSchema>;
export type SubOrder = z.infer<typeof subOrderSchema>;
export type Move = z.infer<typeof moveSchema>;
export type OrderFile = z.infer<typeof orderFileSchema>;
export type FinanceEntry = z.infer<typeof financeEntrySchema>;
export type FinanceTotal = z.infer<typeof financeTotalSchema>;
export type DirectoryUser = z.infer<typeof directoryUserSchema>;
export type CreateOrderRequest = z.input<typeof createOrderRequestSchema>;
export type UpdateOrderRequest = z.input<typeof updateOrderRequestSchema>;
export type CreateSubOrderRequest = z.input<typeof createSubOrderRequestSchema>;
