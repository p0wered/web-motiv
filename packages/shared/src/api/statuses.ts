import { z } from 'zod';
import { CUSTOM_COLOR_PATTERN, type CustomColor, STATUS_COLORS } from '../domain/statuses.ts';

const nameSchema = z.string().trim().min(1, 'Укажите название').max(60);

/** Цвет из палитры или свой `#rrggbb` (регистр не важен – храним строчными). */
const colorSchema = z.union([
  z.enum(STATUS_COLORS),
  z
    .string()
    .trim()
    .toLowerCase()
    .regex(CUSTOM_COLOR_PATTERN, 'Цвет – из палитры или в виде #rrggbb')
    .transform((value) => value as CustomColor),
]);

/** Статус кратко – в заказах, списках и этапах. */
export const statusRefSchema = z.object({
  id: z.number(),
  name: z.string(),
  color: colorSchema,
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
  color: colorSchema,
});

export const updateStatusRequestSchema = z.strictObject({
  name: nameSchema.optional(),
  color: colorSchema.optional(),
  archived: z.boolean().optional(),
});

export type StatusRef = z.infer<typeof statusRefSchema>;
export type Status = z.infer<typeof statusSchema>;
export type CreateStatusRequest = z.input<typeof createStatusRequestSchema>;
export type UpdateStatusRequest = z.input<typeof updateStatusRequestSchema>;
