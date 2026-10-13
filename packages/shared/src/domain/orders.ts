// Заказы и подзаказы (REWORK.md §4): кто работает на этапе, виды подзаказов, переходы.
import { z } from 'zod';

const idSchema = z.number().int().positive();
const uniqueIds = (ids: number[]) => new Set(ids).size === ids.length;

/**
 * Кто работает на этапе: ответственный по заказу, сотрудники с ролями, конкретные сотрудники.
 * Хотя бы кто-то один.
 */
export const stageExecutorsSchema = z
  .strictObject({
    responsible: z.boolean(),
    roleIds: z.array(idSchema).max(20).refine(uniqueIds, 'Роль выбрана дважды'),
    userIds: z.array(idSchema).max(50).refine(uniqueIds, 'Сотрудник выбран дважды'),
  })
  .refine((value) => value.responsible || value.roleIds.length > 0 || value.userIds.length > 0, {
    message: 'Выберите, кто работает на этапе',
  });

export type StageExecutors = z.output<typeof stageExecutorsSchema>;

/** Сотрудник — исполнитель этапа (без обхода ответственного). */
export function isStageExecutor(
  executors: StageExecutors,
  viewer: { id: number; roleIds: readonly number[] },
  responsibleId: number,
): boolean {
  return (
    (executors.responsible && responsibleId === viewer.id) ||
    executors.userIds.includes(viewer.id) ||
    executors.roleIds.some((roleId) => viewer.roleIds.includes(roleId))
  );
}

/** Заказ: черновик виден только автору; в работе — пока есть подзаказ не в архиве. */
export const ORDER_STATES = ['draft', 'active', 'archived'] as const;
export type OrderState = (typeof ORDER_STATES)[number];

/** Основной (номер заказа), выделение (`33201R`, другое юрлицо), хвост (`33201-01`, досылка). */
export const SUB_ORDER_KINDS = ['main', 'split', 'tail'] as const;
export type SubOrderKind = (typeof SUB_ORDER_KINDS)[number];

export const SUB_ORDER_STATES = ['draft', 'active', 'archived'] as const;
export type SubOrderState = (typeof SUB_ORDER_STATES)[number];

/**
 * Переходы подзаказа: начало пути (из черновика или при создании подзаказа), вперёд по схеме
 * (в том числе в архив), возврат, отмена (в архив), возврат из архива.
 */
export const MOVE_KINDS = ['start', 'forward', 'return', 'cancel', 'unarchive'] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];

/** Номер заказа: буквы и цифры — к нему приписываются буква выделения и номер хвоста. */
export const orderNumberSchema = z
  .string()
  .trim()
  .min(1, 'Укажите номер')
  .max(20, 'Не длиннее 20 символов')
  .regex(/^[0-9A-Za-zА-Яа-яЁё]+$/, 'Только буквы и цифры');

/** Буква выделения: латинская заглавная, своя у каждого выделения в заказе. */
export const splitLetterSchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(z.string().regex(/^[A-Z]$/, 'Одна латинская буква'));

export const TAIL_LIMIT = 99;

/** Суффикс хвоста: к суффиксу родителя — дефис и две цифры (`-01`, `R-02`). */
export const tailSuffix = (parentSuffix: string, index: number) =>
  `${parentSuffix}-${String(index).padStart(2, '0')}`;

/** Переход в истории подзаказа; `to = null` — архив, `from = null` — начало пути или из архива. */
export interface RouteMove {
  kind: MoveKind;
  fromStageId: number | null;
  toStageId: number | null;
}

/**
 * Путь подзаказа «стопкой»: вперёд — кладём этап, возврат и возврат из архива — снимаем.
 * Последний — где подзаказ сейчас (`null` — в архиве), предпоследний — куда «Вернуть».
 */
export function routeStack(moves: readonly RouteMove[]): (number | null)[] {
  const stack: (number | null)[] = [];
  for (const move of moves) {
    if (move.kind === 'return' || move.kind === 'unarchive') stack.pop();
    else stack.push(move.toStageId);
  }
  return stack;
}

/** Куда вернёт «Вернуть» (или откуда пришёл в архив) — этап перед текущим положением. */
export function previousStage(moves: readonly RouteMove[]): number | null {
  const stack = routeStack(moves);
  return stack.length >= 2 ? (stack[stack.length - 2] ?? null) : null;
}
