// Права – фиксированный список; роли – наборы прав, настраиваются в интерфейсе (PLAN.md §5).

export const PERMISSIONS = [
  'orders.create',
  'orders.view_all',
  'orders.manage',
  'orders.unarchive',
  'finance.edit',
  'templates.manage',
  'users.manage',
  'roles.manage',
  'audit.view',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<Permission, string> = {
  'orders.create': 'Создавать заказы',
  'orders.view_all': 'Видеть все заказы',
  'orders.manage': 'Отменять заказы и менять ответственного',
  'orders.unarchive': 'Возвращать заказы из архива',
  'finance.edit': 'Вносить оплаты и отгрузки',
  'templates.manage': 'Настраивать этапы, схемы и справочники',
  'users.manage': 'Управлять сотрудниками',
  'roles.manage': 'Управлять ролями и правами',
  'audit.view': 'Смотреть журнал событий',
};
