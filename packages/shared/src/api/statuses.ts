import { z } from 'zod';
import { STATUS_COLORS } from '../domain/statuses.ts';

const nameSchema = z.string().trim().min(1, 'Укажите название').max(60);

/** Статус кратко – в заказах, списках и этапах. */
export const statusRefSchema = z.object({
  id: z.number(),
  name: z.string(),
  color: z.enum(STATUS_COLORS),
});

export const statusSchema = statusRefSchema.extend({
  /** Встроенный «Отменён»: ставится при отмене, не удаляется и не уходит в архив. */
  system: z.boolean(),
  archived: z.boolean(),
  /** Где используется (подзаказы и этапы со статусом по умолчанию) – такой не удалить. */
  usage: z.number(),
});

export const statusesResponseSchema = z.array(statusSchema);

export const createStatusRequestSchema = z.strictObject({
  name: nameSchema,
  color: z.enum(STATUS_COLORS),
});

export const updateStatusRequestSchema = z.strictObject({
  name: nameSchema.optional(),
  color: z.enum(STATUS_COLORS).optional(),
  archived: z.boolean().optional(),
});

export type StatusRef = z.infer<typeof statusRefSchema>;
export type Status = z.infer<typeof statusSchema>;
export type CreateStatusRequest = z.input<typeof createStatusRequestSchema>;
export type UpdateStatusRequest = z.input<typeof updateStatusRequestSchema>;
