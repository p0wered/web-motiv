import { z } from 'zod';
import { userRefSchema } from './common.ts';

/** Действия в журнале. Новые добавляются в конец; старые не переименовываются. */
export const EVENT_ACTIONS = [
  'auth.login_succeeded',
  'auth.login_failed',
  'auth.logout',
  'auth.password_changed',
  'auth.sessions_terminated',
  'user.created',
  'user.updated',
  'user.password_reset',
  'user.sessions_terminated',
  'role.created',
  'role.updated',
  'role.deleted',
  'stage.created',
  'stage.updated',
  'stage.archived',
  'stage.restored',
  'stage.deleted',
  'template.created',
  'template.updated',
  'template.archived',
  'template.restored',
  'template.deleted',
  'order.created',
  'order.updated',
  'order.stage_saved',
  'order.cancelled',
  'order.file_uploaded',
  'order.file_deleted',
  'order.file_downloaded',
  'order.started',
  'order.draft_deleted',
  'order.moved',
  'order.sub_order_created',
  'order.status_changed',
  'status.created',
  'status.updated',
  'status.archived',
  'status.restored',
  'status.deleted',
  'order.finance_added',
  'order.finance_updated',
  'order.finance_deleted',
  'order.comment_added',
  'currency.created',
  'currency.updated',
  'currency.archived',
  'currency.restored',
  'currency.deleted',
] as const;

export type EventAction = (typeof EVENT_ACTIONS)[number];

/** Группы для фильтра журнала: по первой части действия. */
export const EVENT_GROUPS = [
  'auth',
  'user',
  'role',
  'stage',
  'template',
  'status',
  'currency',
  'order',
] as const;
export type EventGroup = (typeof EVENT_GROUPS)[number];

export const eventSchema = z.object({
  id: z.number(),
  at: z.iso.datetime(),
  actor: userRefSchema.nullable(),
  action: z.enum(EVENT_ACTIONS),
  entityType: z.string(),
  entityId: z.string().nullable(),
  ip: z.string().nullable(),
  payload: z.record(z.string(), z.unknown()).nullable(),
});

export const eventsQuerySchema = z.strictObject({
  /** Номер страницы, с 1. */
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  group: z.enum(EVENT_GROUPS).optional(),
  actorId: z.coerce.number().int().positive().optional(),
});

export const eventsResponseSchema = z.object({
  items: z.array(eventSchema),
  /** Сколько всего событий по фильтру – для номеров страниц. */
  total: z.number(),
});

export type AuditEvent = z.infer<typeof eventSchema>;
export type EventsQuery = z.input<typeof eventsQuerySchema>;
