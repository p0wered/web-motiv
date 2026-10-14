import { z } from 'zod';
import { executorsViewSchema } from './common.ts';

export const TEMPLATE_STAGE_LIMIT = 50;

const nameSchema = z.string().trim().min(1, 'Укажите название').max(120);
const descriptionSchema = z.string().trim().max(1000);
const idSchema = z.number().int().positive();

/** Этап в схеме: куда с него можно перейти. Связность схемы проверяет сервер (schemeProblem). */
export const templateStageInputSchema = z.strictObject({
  stageId: idSchema,
  next: z
    .array(idSchema)
    .max(TEMPLATE_STAGE_LIMIT)
    .refine((ids) => new Set(ids).size === ids.length, 'Переход указан дважды'),
  toArchive: z.boolean(),
});

const stagesSchema = z
  .array(templateStageInputSchema)
  .min(1, 'Добавьте хотя бы один этап')
  .max(TEMPLATE_STAGE_LIMIT, `Не больше ${TEMPLATE_STAGE_LIMIT} этапов`)
  .refine(
    (stages) => new Set(stages.map((stage) => stage.stageId)).size === stages.length,
    'Этап встречается в схеме дважды',
  );

export const createTemplateRequestSchema = z.strictObject({
  name: nameSchema,
  description: descriptionSchema.default(''),
  stages: stagesSchema,
});

export const updateTemplateRequestSchema = z.strictObject({
  name: nameSchema.optional(),
  description: descriptionSchema.optional(),
  stages: stagesSchema.optional(),
  archived: z.boolean().optional(),
});

/** Этап в схеме – кратко, с переходами. */
export const templateStageSchema = z.object({
  id: z.number(),
  name: z.string(),
  executors: executorsViewSchema,
  fieldCount: z.number(),
  archived: z.boolean(),
  next: z.array(z.number()),
  toArchive: z.boolean(),
});

export const templateSchema = z.object({
  id: z.number(),
  name: z.string(),
  description: z.string(),
  stages: z.array(templateStageSchema),
  archived: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** Заказов по схеме – такую нельзя удалить, только архивировать. */
  orderCount: z.number(),
});

export const templatesResponseSchema = z.array(templateSchema);

export type TemplateStageInput = z.infer<typeof templateStageInputSchema>;
export type TemplateStage = z.infer<typeof templateStageSchema>;
export type Template = z.infer<typeof templateSchema>;
export type CreateTemplateRequest = z.input<typeof createTemplateRequestSchema>;
export type UpdateTemplateRequest = z.input<typeof updateTemplateRequestSchema>;
