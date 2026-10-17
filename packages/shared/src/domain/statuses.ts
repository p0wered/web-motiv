// Статусы подзаказов (REWORK.md §4.6): справочник с цветами, независимый от этапа.

/** Палитра приглушённых меток – цвет статуса выбирается из неё. */
export const STATUS_COLORS = [
  'gray',
  'blue',
  'green',
  'yellow',
  'orange',
  'red',
  'purple',
  'teal',
] as const;

export type PaletteColor = (typeof STATUS_COLORS)[number];
/** Свой цвет – `#rrggbb` строчными. */
export type CustomColor = `#${string}`;
/** Цвет статуса: из палитры или свой. */
export type StatusColor = PaletteColor | CustomColor;

export const CUSTOM_COLOR_PATTERN = /^#[0-9a-f]{6}$/;

export const isPaletteColor = (color: string): color is PaletteColor =>
  (STATUS_COLORS as readonly string[]).includes(color);

export const STATUS_COLOR_LABELS: Record<PaletteColor, string> = {
  gray: 'Серый',
  blue: 'Синий',
  green: 'Зелёный',
  yellow: 'Жёлтый',
  orange: 'Оранжевый',
  red: 'Красный',
  purple: 'Фиолетовый',
  teal: 'Бирюзовый',
};

/** Встроенный статус отменённого подзаказа: его можно переименовать, но не удалить. */
export const CANCELLED_STATUS = { code: 'cancelled', name: 'Отменён', color: 'gray' } as const;
