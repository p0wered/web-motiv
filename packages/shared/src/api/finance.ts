import { z } from 'zod';
import { amountSchema, FINANCE_KINDS, isoDateSchema } from '../domain/finance.ts';
import { userRefSchema } from './common.ts';

// ---- Валюты ----

export const currencyRefSchema = z.object({ id: z.number(), code: z.string(), name: z.string() });

export const currencySchema = currencyRefSchema.extend({
  archived: z.boolean(),
  /** Сколько финансовых записей в этой валюте — такую не удалить. */
  usage: z.number(),
});

export const currenciesResponseSchema = z.array(currencySchema);

const currencyNameSchema = z.string().trim().min(1, 'Укажите название').max(60);

export const createCurrencyRequestSchema = z.strictObject({
  code: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{3}$/, 'Три латинские буквы, например USD')),
  name: currencyNameSchema,
});

export const updateCurrencyRequestSchema = z.strictObject({
  name: currencyNameSchema.optional(),
  archived: z.boolean().optional(),
});

// ---- Финансовые записи ----

const financeInputShape = {
  kind: z.enum(FINANCE_KINDS),
  amount: amountSchema,
  currencyId: z.number().int().positive({ message: 'Выберите валюту' }),
  date: isoDateSchema,
  comment: z.string().trim().max(1000).default(''),
  /** Запись про один подзаказ; `null` — про заказ целиком. */
  subOrderId: z.number().int().positive().nullable().default(null),
};

export const createFinanceEntryRequestSchema = z.strictObject(financeInputShape);

export const updateFinanceEntryRequestSchema = z.strictObject({
  ...financeInputShape,
  version: z.number().int().nonnegative(),
});

// ---- Комментарии ----

export const createCommentRequestSchema = z.strictObject({
  text: z.string().trim().min(1, 'Напишите комментарий').max(4000),
  subOrderId: z.number().int().positive().nullable().default(null),
});

export const commentSchema = z.object({
  id: z.number(),
  subOrderId: z.number().nullable(),
  author: userRefSchema.nullable(),
  text: z.string(),
  createdAt: z.iso.datetime(),
});

export type CurrencyRef = z.infer<typeof currencyRefSchema>;
export type Currency = z.infer<typeof currencySchema>;
export type CreateCurrencyRequest = z.input<typeof createCurrencyRequestSchema>;
export type UpdateCurrencyRequest = z.input<typeof updateCurrencyRequestSchema>;
export type CreateFinanceEntryRequest = z.input<typeof createFinanceEntryRequestSchema>;
export type UpdateFinanceEntryRequest = z.input<typeof updateFinanceEntryRequestSchema>;
export type Comment = z.infer<typeof commentSchema>;
