import {
  type AuditEvent,
  type Permission,
  PERMISSION_LABELS,
  plural,
  isPaletteColor,
  STATUS_COLOR_LABELS,
} from '@webmotiv/shared';

type Payload = Record<string, unknown>;

const str = (value: unknown) => (typeof value === 'string' ? value : '');
const list = (value: unknown) =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
const names = (value: unknown) => list(value).join(', ') || 'без ролей';
const permissionNames = (value: unknown) =>
  list(value)
    .map((permission) => PERMISSION_LABELS[permission as Permission] ?? permission)
    .join(', ');

const LOGIN_FAILURE: Record<string, string> = {
  wrong_password: 'неверный пароль',
  unknown_login: 'неизвестный логин',
  blocked: 'учётная запись заблокирована',
};

function userChanges(changes: Payload): string {
  const parts: string[] = [];
  const change = (key: string) => (changes[key] ?? {}) as { from?: unknown; to?: unknown };
  if (changes.fullName)
    parts.push(`ФИО «${str(change('fullName').from)}» → «${str(change('fullName').to)}»`);
  if (changes.login) parts.push(`логин ${str(change('login').from)} → ${str(change('login').to)}`);
  if (changes.roles)
    parts.push(`роли: ${names(change('roles').from)} → ${names(change('roles').to)}`);
  if (changes.isActive) parts.push(change('isActive').to ? 'разблокирован' : 'заблокирован');
  return parts.join('; ');
}

function roleChanges(changes: Payload): string {
  const parts: string[] = [];
  const name = (changes.name ?? null) as { from?: unknown; to?: unknown } | null;
  if (name) parts.push(`название «${str(name.from)}» → «${str(name.to)}»`);
  const permissions = (changes.permissions ?? null) as Payload | null;
  if (permissions) {
    const added = permissionNames(permissions.added);
    const removed = permissionNames(permissions.removed);
    if (added) parts.push(`добавлены права: ${added}`);
    if (removed) parts.push(`убраны права: ${removed}`);
  }
  return parts.join('; ');
}

function stageChanges(changes: Payload): string {
  const parts: string[] = [];
  const name = (changes.name ?? null) as { from?: unknown; to?: unknown } | null;
  if (name) parts.push(`название «${str(name.from)}» → «${str(name.to)}»`);
  if (changes.description) parts.push('описание');
  const executor = (changes.executor ?? null) as { from?: unknown; to?: unknown } | null;
  if (executor) parts.push(`исполнители: ${str(executor.from)} → ${str(executor.to)}`);
  const status = (changes.defaultStatus ?? null) as { from?: unknown; to?: unknown } | null;
  if (status) {
    parts.push(
      `статус при входе: ${str(status.from) || 'не менять'} → ${str(status.to) || 'не менять'}`,
    );
  }
  const fields = (changes.fields ?? null) as Payload | null;
  if (fields) {
    const added = list(fields.added).join(', ');
    const removed = list(fields.removed).join(', ');
    const changed = list(fields.changed).join(', ');
    if (added) parts.push(`добавлены поля: ${added}`);
    if (removed) parts.push(`удалены поля: ${removed}`);
    if (changed) parts.push(`изменены поля: ${changed}`);
    if (fields.reordered) parts.push('порядок полей');
  }
  return parts.join('; ');
}

function templateChanges(changes: Payload): string {
  const parts: string[] = [];
  const name = (changes.name ?? null) as { from?: unknown; to?: unknown } | null;
  if (name) parts.push(`название «${str(name.from)}» → «${str(name.to)}»`);
  if (changes.description) parts.push('описание');
  const stages = (changes.stages ?? null) as { scheme?: unknown } | null;
  if (stages) parts.push(`этапы: ${list(stages.scheme).join('; ')}`);
  return parts.join('; ');
}

function statusChanges(changes: Payload): string {
  const parts: string[] = [];
  const name = (changes.name ?? null) as { from?: unknown; to?: unknown } | null;
  if (name) parts.push(`название «${str(name.from)}» → «${str(name.to)}»`);
  const color = (changes.color ?? null) as { to?: unknown } | null;
  if (color) {
    const to = str(color.to);
    parts.push(`цвет: ${isPaletteColor(to) ? STATUS_COLOR_LABELS[to].toLowerCase() : to}`);
  }
  return parts.join('; ');
}

function orderChanges(changes: Payload): string {
  const parts: string[] = [];
  const number = (changes.number ?? null) as { from?: unknown; to?: unknown } | null;
  if (number) parts.push(`номер ${str(number.from)} → ${str(number.to)}`);
  const customer = (changes.customer ?? null) as { from?: unknown; to?: unknown } | null;
  if (customer) parts.push(`покупатель «${str(customer.from)}» → «${str(customer.to)}»`);
  if (changes.comment) parts.push('комментарий');
  const responsible = (changes.responsible ?? null) as { from?: unknown; to?: unknown } | null;
  if (responsible) parts.push(`ответственный: ${str(responsible.from)} → ${str(responsible.to)}`);
  return parts.join('; ');
}

/** Что произошло – одной строкой для журнала. */
export function describeEvent(event: AuditEvent): string {
  const payload = event.payload ?? {};
  const login = str(payload.login);
  switch (event.action) {
    case 'auth.login_succeeded':
      return 'Вход в систему';
    case 'auth.login_failed':
      return `Неудачный вход: ${LOGIN_FAILURE[str(payload.reason)] ?? 'ошибка'}`;
    case 'auth.logout':
      return 'Выход из системы';
    case 'auth.password_changed':
      return 'Смена своего пароля';
    case 'auth.sessions_terminated': {
      const count = Number(payload.count ?? 0);
      return `Завершение своих сеансов: ${count}`;
    }
    case 'user.created':
      return `Создан сотрудник ${str(payload.fullName)} (${login}), роли: ${names(payload.roles)}`;
    case 'user.updated':
      return `Изменён сотрудник ${login}: ${userChanges((payload.changes ?? {}) as Payload)}`;
    case 'user.password_reset':
      return `Выдан временный пароль сотруднику ${login}`;
    case 'user.sessions_terminated': {
      const count = Number(payload.count ?? 0);
      return `Завершены сеансы сотрудника ${login}: ${count} ${plural(count, ['сеанс', 'сеанса', 'сеансов'])}`;
    }
    case 'role.created':
      return `Создана роль «${str(payload.name)}»`;
    case 'role.updated':
      return `Изменена роль «${str(payload.name)}»: ${roleChanges((payload.changes ?? {}) as Payload)}`;
    case 'role.deleted':
      return `Удалена роль «${str(payload.name)}»`;
    case 'stage.created':
      return `Создан этап «${str(payload.name)}»`;
    case 'stage.updated':
      return `Изменён этап «${str(payload.name)}»: ${stageChanges((payload.changes ?? {}) as Payload)}`;
    case 'stage.archived':
      return `Этап «${str(payload.name)}» отправлен в архив`;
    case 'stage.restored':
      return `Этап «${str(payload.name)}» восстановлен из архива`;
    case 'stage.deleted':
      return `Удалён этап «${str(payload.name)}»`;
    case 'template.created':
      return `Создана схема «${str(payload.name)}»: ${list(payload.stages).join(' → ')}`;
    case 'template.updated':
      return `Изменена схема «${str(payload.name)}»: ${templateChanges((payload.changes ?? {}) as Payload)}`;
    case 'template.archived':
      return `Схема «${str(payload.name)}» отправлена в архив`;
    case 'template.restored':
      return `Схема «${str(payload.name)}» восстановлена из архива`;
    case 'template.deleted':
      return `Удалена схема «${str(payload.name)}»`;
    case 'status.created':
      return `Создан статус «${str(payload.name)}»`;
    case 'status.updated':
      return `Изменён статус «${str(payload.name)}»: ${statusChanges((payload.changes ?? {}) as Payload)}`;
    case 'status.archived':
      return `Статус «${str(payload.name)}» отправлен в архив`;
    case 'status.restored':
      return `Статус «${str(payload.name)}» восстановлен из архива`;
    case 'status.deleted':
      return `Удалён статус «${str(payload.name)}»`;
    case 'order.created':
      return `Создан черновик заказа ${str(payload.number)} для «${str(payload.customer)}» по схеме «${str(payload.template)}»`;
    case 'order.started':
      return `Заказ ${str(payload.number)} запущен в работу (${str(payload.systemId)}), этап «${str(payload.stage)}»`;
    case 'order.draft_deleted':
      return `Удалён черновик заказа ${str(payload.number)}`;
    case 'order.updated':
      return `Изменён заказ ${str(payload.number)}: ${orderChanges((payload.changes ?? {}) as Payload)}`;
    case 'order.stage_saved':
      return `Заказ ${subOrderOf(payload)}, этап «${str(payload.stage)}»: сохранены поля ${list(payload.fields).join(', ')}`;
    case 'order.moved':
      return `Заказ ${moveText(payload)}`;
    case 'order.sub_order_created':
      return `Заказ ${str(payload.number)}: ${payload.kind === 'split' ? 'выделена часть' : 'создан хвост'} ${str(payload.subOrder)} на этапе «${str(payload.stage)}»`;
    case 'order.status_changed':
      return `Заказ ${subOrderOf(payload)}: статус ${statusName(payload.from)} → ${statusName(payload.to)}`;
    case 'order.cancelled': {
      const reason = str(payload.reason);
      return `Заказ ${str(payload.number)}: отменено – ${list(payload.subOrders).join(', ')}${reason ? `: ${reason}` : ''}`;
    }
    case 'order.file_uploaded': {
      const where = payload.finance
        ? 'финансы'
        : payload.stage
          ? `этап «${str(payload.stage)}»`
          : 'документы заказа';
      const version = Number(payload.version ?? 1) > 1 ? `, версия ${String(payload.version)}` : '';
      return `Заказ ${subOrderOf(payload)}, ${where}: прикреплён файл «${str(payload.name)}»${version}`;
    }
    case 'order.file_deleted': {
      const where = payload.finance
        ? 'финансы'
        : payload.stage
          ? `этап «${str(payload.stage)}»`
          : 'документы заказа';
      return `Заказ ${subOrderOf(payload)}, ${where}: удалён файл «${str(payload.name)}»`;
    }
    case 'order.file_downloaded':
      return `Заказ ${subOrderOf(payload)}: ${payload.inline ? 'просмотрен' : 'скачан'} файл «${str(payload.name)}»`;
    case 'order.finance_added':
      return `Заказ ${str(payload.number)}: ${financeText(payload).toLowerCase()}`;
    case 'order.finance_updated':
      return `Заказ ${str(payload.number)}: изменена запись – ${financeText(payload).toLowerCase()}`;
    case 'order.finance_deleted':
      return `Заказ ${str(payload.number)}: удалена запись – ${financeText(payload).toLowerCase()}`;
    case 'order.comment_added':
      return `Заказ ${subOrderOf(payload)}: комментарий`;
    case 'currency.created':
      return `Добавлена валюта ${str(payload.code)} – ${str(payload.name)}`;
    case 'currency.updated':
      return `Изменена валюта ${str(payload.code)}`;
    case 'currency.archived':
      return `Валюта ${str(payload.code)} отправлена в архив`;
    case 'currency.restored':
      return `Валюта ${str(payload.code)} восстановлена из архива`;
    case 'currency.deleted':
      return `Удалена валюта ${str(payload.code)}`;
  }
}

/** «Оплата 12 500,00 RUB от 13.10.2026». */
export function financeText(payload: Payload): string {
  const amount = Number(payload.amount ?? 0).toLocaleString('ru-RU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const [year, month, day] = str(payload.date).split('-');
  return `${str(payload.kind)} ${amount} ${str(payload.currency)} от ${day}.${month}.${year}`;
}

/** Номер подзаказа (`33201R`), а если его нет в записи – номер заказа. */
const subOrderOf = (payload: Payload) => str(payload.subOrder) || str(payload.number);

const statusName = (value: unknown) => (typeof value === 'string' ? `«${value}»` : 'нет');

/** Переход подзаказа: «33201: «Счёт» → «Оплата»», «… возвращён на «Счёт»: причина». */
export function moveText(payload: Payload): string {
  const where = (value: unknown) => (typeof value === 'string' ? `«${value}»` : 'архив');
  const comment = str(payload.comment);
  const status = 'status' in payload ? `, статус ${statusName(payload.status)}` : '';
  const sub = subOrderOf(payload);
  switch (payload.kind) {
    case 'return':
      return `${sub}: возвращён с ${where(payload.from)} на ${where(payload.to)}${comment ? ` – ${comment}` : ''}`;
    case 'unarchive':
      return `${sub}: возвращён из архива на ${where(payload.to)}${status}`;
    default:
      return `${sub}: ${where(payload.from)} → ${where(payload.to)}${status}`;
  }
}

/** Кто: сотрудник, «Неизвестный» при неудачном входе или сервер (настройка, командная строка). */
export function describeActor(event: AuditEvent): string {
  if (event.actor) return event.actor.fullName;
  if (event.action === 'auth.login_failed') return 'Неизвестный';
  return 'Сервер';
}

/** Важное для безопасности – выделяется в списке. */
export const isWarning = (event: AuditEvent) => event.action === 'auth.login_failed';
