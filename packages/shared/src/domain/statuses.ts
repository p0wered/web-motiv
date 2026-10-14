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

export type StatusColor = (typeof STATUS_COLORS)[number];

export const STATUS_COLOR_LABELS: Record<StatusColor, string> = {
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
