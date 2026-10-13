import { z } from 'zod';
import { stageExecutorsSchema } from '../domain/orders.ts';
import { stageFieldsSchema } from '../domain/stage-fields.ts';
import { executorsViewSchema } from './common.ts';
import { statusRefSchema } from './statuses.ts';

export const stageNameSchema = z.string().trim().min(1, 'Укажите название').max(120);
const descriptionSchema = z.string().trim().max(1000);
/** Статус, который подзаказ получает при входе на этап; `null` — не меняется. */
const defaultStatusIdSchema = z.number().int().positive().nullable();

export const createStageRequestSchema = z.strictObject({
  name: stageNameSchema,
  description: descriptionSchema.default(''),
  executors: stageExecutorsSchema,
  defaultStatusId: defaultStatusIdSchema.default(null),
  fields: stageFieldsSchema,
});

/** Правка: любые поля по отдельности. */
export const updateStageRequestSchema = z.strictObject({
  name: stageNameSchema.optional(),
  description: descriptionSchema.optional(),
  executors: stageExecutorsSchema.optional(),
  defaultStatusId: defaultStatusIdSchema.optional(),
  fields: stageFieldsSchema.optional(),
  archived: z.boolean().optional(),
});

export const templateRefSchema = z.object({
  id: z.number(),
  name: z.string(),
  archived: z.boolean(),
});

export const stageSchema = z.object({
  id: z.number(),
  name: z.string(),
  description: z.string(),
  executors: executorsViewSchema,
  defaultStatus: statusRefSchema.nullable(),
  fields: stageFieldsSchema,
  archived: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** Схемы, в которые входит этап. */
  templates: z.array(templateRefSchema),
  /** Сколько заказов уже взяли этот этап в свой снимок — такой этап нельзя удалить. */
  orderCount: z.number(),
});

export const stagesResponseSchema = z.array(stageSchema);

export type Stage = z.infer<typeof stageSchema>;
export type CreateStageRequest = z.input<typeof createStageRequestSchema>;
export type UpdateStageRequest = z.input<typeof updateStageRequestSchema>;
