// Финансы заказа (REWORK.md §4.8): оплаты и отгрузки, суммы – в копейках (центах).
import { z } from 'zod';

export const FINANCE_KINDS = ['payment', 'shipment'] as const;
export type FinanceKind = (typeof FINANCE_KINDS)[number];

export const FINANCE_KIND_LABELS: Record<FinanceKind, string> = {
  payment: 'Оплата',
  shipment: 'Отгрузка',
};

/** Валюта на чистой установке; остальные заводят в «Валютах». */
export const DEFAULT_CURRENCY = { code: 'RUB', name: 'Российский рубль' } as const;

/** Самая большая сумма записи – с запасом для любых заказов офиса. */
export const AMOUNT_LIMIT = 10_000_000_000;

/** Сумма в рублях (до копеек) – положительная, не больше лимита. */
export const amountSchema = z
  .number({ message: 'Укажите сумму' })
  .positive('Сумма больше нуля')
  .max(AMOUNT_LIMIT, 'Слишком большая сумма')
  .refine(
    (value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6,
    'Не больше двух знаков после запятой',
  );

/** 12 345,67 → 1234567 и обратно. */
export const toMinor = (amount: number) => Math.round(amount * 100);
export const fromMinor = (minor: number) => minor / 100;

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Укажите дату')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, 'Укажите дату');
