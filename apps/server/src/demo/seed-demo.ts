// Демо-данные для показа офису (PLAN.md §9): сотрудники, статусы, две схемы и заказы на разных
// этапах – с развилкой, возвратом, выделением, хвостом и отменой.
// Всё создаётся через сервисы приложения – с теми же проверками и записями в журнал, что и из
// интерфейса; затем время событий «разносится» по последним неделям, чтобы история выглядела живой.
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { count, eq, max } from 'drizzle-orm';
import {
  type Order,
  type Permission,
  passwordProblem,
  type StageField,
  type StageValues,
  type StatusColor,
  DEFAULT_CURRENCY,
  type FinanceKind,
} from '@webmotiv/shared';
import type { PasswordHasher } from '../auth/passwords.ts';
import { loadAccess } from '../auth/session-store.ts';
import { generateTemporaryPassword } from '../auth/temporary-password.ts';
import { ADMIN_ROLE, ensureAdminRole } from '../bootstrap.ts';
import type { AppDb } from '../db/db.ts';
import {
  currencies,
  financeEntries,
  orders,
  roles,
  stages,
  templates,
  userRoles,
  users,
} from '../db/schema.ts';
import { recordEvent } from '../events/event-log.ts';
import { FilesService } from '../orders/files-service.ts';
import { OrdersService, type Viewer } from '../orders/orders-service.ts';
import type { DataPaths } from '../paths.ts';
import { StagesService } from '../stages/stages-service.ts';
import { StatusesService } from '../statuses/statuses-service.ts';
import { ensureDefaultCurrency } from '../finance/currencies-service.ts';
import { FinanceService } from '../finance/finance-service.ts';
import { TemplatesService } from '../templates/templates-service.ts';
import { type Actor, findUserByLogin } from '../users/users-service.ts';

export const DEMO_FILES_DIR = path.resolve(import.meta.dirname, '../../demo');

export class SeedError extends Error {}

/** Должности офиса для демо; «Видеть все заказы» есть у всех. На чистой установке только «Администратор». */
export const DEMO_ROLES: { name: string; permissions: readonly Permission[] }[] = [
  {
    name: 'Руководитель',
    permissions: [
      'orders.create',
      'orders.view_all',
      'orders.manage',
      'orders.unarchive',
      'finance.edit',
      'templates.manage',
      'audit.view',
    ],
  },
  { name: 'Менеджер', permissions: ['orders.create', 'orders.view_all'] },
  { name: 'Бухгалтер', permissions: ['orders.view_all', 'finance.edit'] },
  { name: 'Закупщик', permissions: ['orders.view_all'] },
  { name: 'Склад', permissions: ['orders.view_all'] },
];

/** Роль «Администратор» и демо-роли, которых ещё нет; существующие роли не трогает. */
export function ensureDemoRoles(db: AppDb): void {
  ensureAdminRole(db);
  const existing = new Set(
    db
      .select({ name: roles.name })
      .from(roles)
      .all()
      .map((role) => role.name),
  );
  const missing = DEMO_ROLES.filter((role) => !existing.has(role.name));
  if (missing.length === 0) return;
  const now = new Date();
  db.insert(roles)
    .values(
      missing.map((role) => ({
        name: role.name,
        permissions: [...role.permissions],
        createdAt: now,
        updatedAt: now,
      })),
    )
    .run();
}

const DEMO_USERS = [
  { key: 'admin', login: 'admin', fullName: 'Белова Ольга Николаевна', role: ADMIN_ROLE },
  { key: 'manager', login: 'manager', fullName: 'Смирнов Алексей Викторович', role: 'Менеджер' },
  { key: 'manager2', login: 'manager2', fullName: 'Кравцова Елена Павловна', role: 'Менеджер' },
  { key: 'buh', login: 'buh', fullName: 'Петрова Анна Сергеевна', role: 'Бухгалтер' },
  { key: 'zakup', login: 'zakup', fullName: 'Соколов Дмитрий Андреевич', role: 'Закупщик' },
  { key: 'sklad', login: 'sklad', fullName: 'Кузнецов Павел Валерьевич', role: 'Склад' },
] as const;

type UserKey = (typeof DEMO_USERS)[number]['key'];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// ---- Поля этапов (§9) ----

const field = <T extends StageField['type']>(
  type: T,
  label: string,
  required: boolean,
  extra: Record<string, unknown> = {},
) => ({ id: randomUUID(), type, label, required, hint: '', ...extra }) as StageField;

const SHIPPING = {
  pickup: { id: randomUUID(), label: 'Самовывоз' },
  carrier: { id: randomUUID(), label: 'Транспортная компания' },
  courier: { id: randomUUID(), label: 'Курьер' },
};

const F = {
  contact: field('text', 'Контакт покупателя', false),
  items: field('textarea', 'Перечень позиций', true),
  request: field('file', 'Заявка покупателя', false, { multiple: true }),
  invoiceNumber: field('text', 'Номер счёта', true),
  amount: field('number', 'Сумма', true, { hint: 'С НДС, ₽' }),
  invoice: field('file', 'Счёт', true, { multiple: false }),
  supplier: field('text', 'Поставщик', true),
  expectedOn: field('date', 'Ожидаемая дата поступления', true),
  supplierOrder: field('file', 'Заказ поставщику', false, { multiple: false }),
  arrivedOn: field('date', 'Дата поступления', true),
  allArrived: field('checkbox', 'Всё пришло', true),
  shipping: field('select', 'Способ отправки', true, { options: Object.values(SHIPPING) }),
  track: field('text', 'Трек-номер', false),
  upd: field('file', 'УПД', true, { multiple: false }),
};

// ---- Статусы ----

const STATUSES = {
  awaitingPayment: { name: 'Ждём оплату', color: 'yellow' },
  awaitingSupply: { name: 'Ждём поставку', color: 'purple' },
  readyToShip: { name: 'Готов к отгрузке', color: 'teal' },
  urgent: { name: 'Срочно', color: 'red' },
  clarifying: { name: 'Уточняем', color: 'orange' },
} as const satisfies Record<string, { name: string; color: StatusColor }>;

type StatusKey = keyof typeof STATUSES;

// ---- Этапы и схемы ----

type StageKey = 'intake' | 'invoice' | 'purchase' | 'arrival' | 'shipment' | 'closing';

/** Кто работает на этапе: ответственный по заказу, роль или конкретный демо-сотрудник. */
type DemoExecutor = { responsible: true } | { role: string } | { user: UserKey };

const STAGES: Record<
  StageKey,
  {
    name: string;
    description: string;
    executor: DemoExecutor;
    status: StatusKey | null;
    fields: StageField[];
  }
> = {
  intake: {
    name: 'Приём заказа',
    description: 'Что и кому нужно: позиции, контакт, заявка покупателя.',
    executor: { responsible: true },
    status: null,
    fields: [F.contact, F.items, F.request],
  },
  invoice: {
    name: 'Счёт',
    description: 'Выставить счёт по перечню позиций.',
    executor: { role: 'Бухгалтер' },
    status: 'awaitingPayment',
    fields: [F.invoiceNumber, F.amount, F.invoice],
  },
  purchase: {
    name: 'Закупка у поставщика',
    description: 'Заказать недостающие позиции у поставщика.',
    executor: { role: 'Закупщик' },
    status: 'awaitingSupply',
    fields: [F.supplier, F.expectedOn, F.supplierOrder],
  },
  arrival: {
    name: 'Поступление на склад',
    description: 'Принять товар от поставщика и сверить с заказом.',
    // Этап назначен сотруднику лично, а не роли.
    executor: { user: 'sklad' },
    status: null,
    fields: [F.arrivedOn, F.allArrived],
  },
  shipment: {
    name: 'Отгрузка',
    description: 'Собрать и отправить заказ покупателю.',
    executor: { role: 'Склад' },
    status: 'readyToShip',
    fields: [F.shipping, F.track, F.upd],
  },
  closing: {
    name: 'Закрытие',
    description: 'Убедиться, что покупатель получил заказ, и закрыть его.',
    executor: { responsible: true },
    status: null,
    fields: [],
  },
};

/** Схема: этапы по порядку и переходы; не указан – на следующий, у последнего – в архив. */
const TEMPLATES: Record<
  'supply' | 'stock',
  {
    name: string;
    description: string;
    stages: StageKey[];
    next?: Partial<Record<StageKey, StageKey[]>>;
  }
> = {
  supply: {
    name: 'Заказ под поставку',
    description:
      'Счёт, закупка у поставщика и отгрузка. Если всё есть на складе – после счёта сразу отгрузка.',
    stages: ['intake', 'invoice', 'purchase', 'arrival', 'shipment', 'closing'],
    next: { invoice: ['purchase', 'shipment'] },
  },
  stock: {
    name: 'Заказ со склада',
    description: 'Всё есть на складе: счёт и сразу отгрузка.',
    stages: ['intake', 'invoice', 'shipment', 'closing'],
  },
};

// ---- Заказы ----

const ITEMS = [
  'STM32F103C8T6 – 200 шт\nРезистор 0805 10 кОм 1% – 5000 шт\nКонденсатор 0805 100 нФ X7R – 5000 шт\nLM1117-3.3 SOT-223 – 200 шт\nUSB Type-C 16 pin – 200 шт',
  'ATmega328P-AU – 50 шт\nКварц 16 МГц HC-49S – 50 шт\nСветодиод 0603 зелёный – 500 шт',
  'Реле HF46F-G/12-HS1 – 120 шт\nОптопара PC817 – 300 шт\nДиод 1N4007 – 1000 шт',
  'ESP32-WROOM-32E – 30 шт\nAMS1117-3.3 – 30 шт\nРазъём PLS-40 – 60 шт',
  'Транзистор IRLZ44N – 400 шт\nДрайвер IR2104 – 100 шт\nКонденсатор 1000 мкФ 35 В – 200 шт',
  'Микросхема MAX485 – 150 шт\nTVS-диод SMBJ6.5CA – 300 шт',
];

/**
 * Шаг пути подзаказа: этап – заполнить текущий и перейти на него; `archive` – заполнить и
 * отправить в архив; `{ back }` – исполнитель текущего этапа возвращает с этой причиной.
 */
type Step = StageKey | 'archive' | { back: string };

interface DemoSubOrder {
  kind: 'split' | 'tail';
  letter?: string;
  /** От какого подзаказа: основной или выделение с этой буквой. */
  parent: 'main' | string;
  /** Создаётся после стольких шагов основного подзаказа. */
  after: number;
  /** Первый – этап, с которого подзаказ начинает. */
  path: [StageKey, ...Step[]];
  partial?: boolean;
}

interface DemoOrder {
  number: string;
  template: keyof typeof TEMPLATES;
  responsible: 'manager' | 'manager2';
  customer: string;
  contact: string;
  comment?: string;
  /** Когда заказ создан – дней назад. */
  daysAgo: number;
  /** Остаётся черновиком. */
  draft?: boolean;
  /** Путь основного подзаказа после запуска; последний этап – текущий. */
  path: Step[];
  /** Текущий этап частично заполнен (черновик этапа). */
  partial?: boolean;
  /** Отменён руководителем с этой причиной. */
  cancel?: string;
  /** Статус, который ответственный поставил вручную. */
  status?: StatusKey;
  subOrders?: DemoSubOrder[];
  /**
   * Финансы – бухгалтер, после стольких шагов основного подзаказа (0 – сразу после запуска:
   * аванс). Сумма – доля от суммы счёта.
   */
  finance?: { after: number; kind: FinanceKind; share: number; comment?: string; doc?: boolean }[];
  comments?: { after: number; by: UserKey; text: string }[];
}

const FULL: Step[] = ['invoice', 'purchase', 'arrival', 'shipment', 'closing', 'archive'];

const ORDERS: DemoOrder[] = [
  {
    number: '33180',
    template: 'supply',
    responsible: 'manager',
    customer: 'ООО «Альфа-Прибор»',
    contact: 'Николаев Сергей, +7 812 000-00-00',
    daysAgo: 24,
    path: FULL,
    finance: [
      { after: 1, kind: 'payment', share: 1, doc: true },
      { after: 5, kind: 'shipment', share: 1 },
    ],
  },
  {
    number: '33183',
    template: 'stock',
    responsible: 'manager2',
    customer: 'АО «Северный завод»',
    contact: 'snab@example.ru',
    daysAgo: 19,
    path: ['invoice', 'shipment', 'closing', 'archive'],
    finance: [
      { after: 1, kind: 'payment', share: 1, doc: true },
      { after: 2, kind: 'shipment', share: 1 },
    ],
  },
  {
    number: '33185',
    template: 'stock',
    responsible: 'manager',
    customer: 'ООО «Квант»',
    contact: 'Иван, +7 900 000-00-01',
    daysAgo: 15,
    path: ['invoice'],
    cancel: 'Покупатель нашёл позиции дешевле, счёт не оплачен.',
  },
  {
    number: '33188',
    template: 'supply',
    responsible: 'manager',
    customer: 'ООО «Техносвязь»',
    contact: 'Громова Ирина, отдел закупок',
    comment: 'Часть позиций отгружаем от ООО «Радиодеталь-Юг» – у покупателя договор с ними.',
    daysAgo: 13,
    path: ['invoice', 'purchase', 'arrival', 'shipment'],
    subOrders: [
      { kind: 'split', letter: 'R', parent: 'main', after: 1, path: ['invoice', 'shipment'] },
      { kind: 'tail', parent: 'main', after: 4, path: ['purchase'], partial: true },
    ],
    finance: [
      { after: 1, kind: 'payment', share: 0.6, comment: 'Оплата по основному счёту', doc: true },
      {
        after: 4,
        kind: 'shipment',
        share: 0.4,
        comment: 'Отгружено частично, остальное – хвостом 33188-01',
      },
    ],
    comments: [
      {
        after: 1,
        by: 'manager',
        text: 'Часть R выставляем от «Радиодеталь-Юг» – реквизиты у бухгалтерии.',
      },
    ],
  },
  {
    number: '33190',
    template: 'supply',
    responsible: 'manager2',
    customer: 'ИП Орлов А. В.',
    contact: '+7 921 000-00-02',
    daysAgo: 10,
    path: [
      'invoice',
      'purchase',
      'arrival',
      { back: 'Пришли реле с другой маркировкой – нужна замена у поставщика.' },
      'arrival',
    ],
    finance: [{ after: 1, kind: 'payment', share: 1, doc: true }],
    comments: [
      { after: 3, by: 'sklad', text: 'Фото маркировки отправил закупщику.' },
      {
        after: 4,
        by: 'zakup',
        text: 'Поставщик подтвердил замену, исправленный заказ приложил новой версией.',
      },
    ],
  },
  {
    number: '33192',
    template: 'supply',
    responsible: 'manager',
    customer: 'ООО «Вектор-Электроника»',
    contact: 'zakupki@example.ru',
    daysAgo: 8,
    path: ['invoice', 'purchase'],
    partial: true,
    status: 'urgent',
    finance: [{ after: 1, kind: 'payment', share: 0.5, comment: 'Аванс 50%', doc: true }],
  },
  {
    number: '33194',
    template: 'supply',
    responsible: 'manager',
    customer: 'НИИ «Импульс»',
    contact: 'Лаборатория № 3, Ефимов П. Л.',
    comment: 'Всё есть на складе – закупка не нужна.',
    daysAgo: 6,
    path: ['invoice', 'shipment'],
    finance: [{ after: 1, kind: 'payment', share: 1, doc: true }],
  },
  {
    number: '33195',
    template: 'supply',
    responsible: 'manager2',
    customer: 'ООО «Сигнал Плюс»',
    contact: 'Тарасова Мария',
    daysAgo: 4,
    path: ['invoice'],
  },
  {
    number: '33197',
    template: 'stock',
    responsible: 'manager2',
    customer: 'ООО «Медтехника»',
    contact: '+7 495 000-00-03',
    comment: 'Срочно: покупатель ждёт к пятнице.',
    daysAgo: 2,
    path: ['invoice'],
    partial: true,
    status: 'urgent',
    finance: [{ after: 0, kind: 'payment', share: 0.3, comment: 'Аванс до выставления счёта' }],
    comments: [{ after: 0, by: 'manager2', text: 'Покупатель просит отгрузить до пятницы.' }],
  },
  {
    number: '33199',
    template: 'supply',
    responsible: 'manager',
    customer: 'ООО «Робот-Лаб»',
    contact: 'Дьяченко Олег',
    daysAgo: 0,
    path: [],
    partial: true,
    status: 'clarifying',
    finance: [{ after: 0, kind: 'payment', share: 0.3, comment: 'Аванс 30%', doc: true }],
  },
  {
    number: '33200',
    template: 'stock',
    responsible: 'manager',
    customer: 'ООО «Новый Контакт»',
    contact: '',
    daysAgo: 0,
    draft: true,
    path: [],
  },
];

/** Паузы между шагами заказа (часы) – по кругу; похоже на рабочий ритм. */
const STEP_HOURS = [1.5, 20, 3, 26, 2, 44, 5, 22, 1];

// ---- Время ----

/** Все отметки времени, которые сервисы ставят «сейчас». */
const TIMESTAMPS: Record<string, string[]> = {
  users: ['created_at'],
  roles: ['created_at', 'updated_at'],
  statuses: ['created_at', 'updated_at'],
  stages: ['created_at', 'updated_at'],
  templates: ['created_at', 'updated_at'],
  orders: ['created_at', 'updated_at'],
  sub_orders: ['created_at', 'updated_at'],
  sub_order_stages: ['updated_at'],
  sub_order_moves: ['at'],
  files: ['uploaded_at'],
  finance_entries: ['created_at', 'updated_at'],
  comments: ['created_at'],
  events: ['at'],
};

/** Суммы счетов демо-заказов – по порядку; финансы берут от них доли. */
const INVOICE_AMOUNTS = [
  79_250, 18_430.5, 46_900, 152_000, 33_780, 9_640, 61_315, 27_000, 104_500, 12_200, 8_400,
];

/**
 * Выполнить шаг «как будто» в момент `at`: всё, что шаг записал с отметкой «сейчас», получает
 * время `at`. Моменты шагов – в прошлом, поэтому следующие шаги их не задевают.
 */
async function at<T>(db: AppDb, when: Date, step: () => T | Promise<T>): Promise<T> {
  const since = Date.now();
  const result = await step();
  for (const [table, columns] of Object.entries(TIMESTAMPS)) {
    for (const column of columns) {
      db.$client
        .prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} >= ?`)
        .run(when.getTime(), since);
    }
  }
  return result;
}

/** Ближайшее рабочее время: будни, 9:30–18:00. */
function workTime(ms: number): number {
  const date = new Date(ms);
  if (date.getHours() >= 18) date.setDate(date.getDate() + 1);
  if (date.getHours() >= 18 || date.getHours() < 9) date.setHours(9, 30 + (ms % 7) * 4, 0, 0);
  while (date.getDay() === 0 || date.getDay() === 6) date.setDate(date.getDate() + 1);
  return date.getTime();
}

/** Утро рабочего дня `daysAgo` дней назад (выходные – к пятнице), плюс `minutes`. */
function workMorning(now: Date, daysAgo: number, minutes: number): number {
  const date = new Date(now.getTime() - daysAgo * DAY);
  while (date.getDay() === 0 || date.getDay() === 6) date.setDate(date.getDate() - 1);
  date.setHours(9, minutes, 0, 0);
  return date.getTime();
}

const isoDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

// ---- Сид ----

export interface SeedResult {
  password: string;
  users: { login: string; fullName: string; role: string }[];
  orders: number;
}

export async function seedDemo(
  db: AppDb,
  hasher: PasswordHasher,
  paths: DataPaths,
  // ДЕМО-TIMEWEB: `password` – только для показа на Timeweb (DEMO_PASSWORD), убрать до релиза.
  { now = new Date(), password: fixedPassword }: { now?: Date; password?: string } = {},
): Promise<SeedResult> {
  // Сотрудники могут уже быть (например, свой администратор) – они остаются. А этапы, шаблоны
  // и заказы – только демо: в базу, где они есть, демо не подмешивается.
  const used = [orders, stages, templates].some(
    (table) => (db.select({ count: count() }).from(table).get()?.count ?? 0) > 0,
  );
  if (used) {
    throw new SeedError(
      'В базе уже есть этапы, шаблоны или заказы – демо-данные добавляются только в базу без них. ' +
        'Удалите каталог данных (или укажите другой DATA_DIR) и запустите снова.',
    );
  }
  const taken = DEMO_USERS.filter((user) => findUserByLogin(db, user.login)).map(
    (user) => user.login,
  );
  if (taken.length > 0) {
    throw new SeedError(`Логины демо-сотрудников уже заняты: ${taken.join(', ')}.`);
  }
  ensureDemoRoles(db);
  const roleIds = new Map(
    db
      .select()
      .from(roles)
      .all()
      .map((role) => [role.name, role.id]),
  );

  // ДЕМО-TIMEWEB: пароль задан (DEMO_PASSWORD) – проверяем по тем же правилам, что и пароли сотрудников.
  const fixedProblem =
    fixedPassword === undefined
      ? null
      : DEMO_USERS.map((user) => passwordProblem(fixedPassword, { login: user.login })).find(
          Boolean,
        );
  if (fixedProblem) throw new SeedError(`Пароль демо-сотрудников не подходит: ${fixedProblem}.`);
  let password = fixedPassword ?? generateTemporaryPassword();
  while (passwordProblem(password)) password = generateTemporaryPassword();

  // Сотрудники – месяц назад.
  const ids = {} as Record<UserKey, number>;
  for (const [index, user] of DEMO_USERS.entries()) {
    const roleId = roleIds.get(user.role);
    if (roleId === undefined) throw new SeedError(`Нет роли «${user.role}».`);
    const passwordHash = await hasher.hash(password);
    ids[user.key] = await at(db, new Date(workMorning(now, 30, 40 + index * 10)), () =>
      db.transaction((tx) => {
        const created = tx
          .insert(users)
          .values({
            login: user.login,
            fullName: user.fullName,
            passwordHash,
            mustChangePassword: false,
            createdAt: new Date(),
          })
          .returning()
          .get();
        tx.insert(userRoles).values({ userId: created.id, roleId }).run();
        recordEvent(tx, {
          actorId: index === 0 ? null : (ids.admin ?? null),
          action: 'user.created',
          entityType: 'user',
          entityId: created.id,
          payload: {
            login: created.login,
            fullName: created.fullName,
            roles: [user.role],
            ...(index === 0 ? { via: 'setup' } : {}),
          },
        });
        return created.id;
      }),
    );
  }

  const access = loadAccess(db, Object.values(ids));
  const viewer = (key: UserKey): Viewer => {
    const entry = access.get(ids[key]);
    return {
      id: ids[key],
      ip: null,
      permissions: entry?.permissions ?? new Set(),
      roleIds: entry?.roles.map((role) => role.id) ?? [],
    };
  };
  const adminActor: Actor = { id: ids.admin, ip: null, permissions: 'all' };

  // Статусы, этапы и схемы – администратор, за 4 недели до сегодня.
  const statusesService = new StatusesService(db);
  const stagesService = new StagesService(db);
  const templatesService = new TemplatesService(db);
  let clock = workMorning(now, 28, 60);
  const existingStatuses = statusesService.list();
  const statusIds = {} as Record<StatusKey, number>;
  for (const [key, status] of Object.entries(STATUSES) as [
    StatusKey,
    (typeof STATUSES)[StatusKey],
  ][]) {
    clock += 0.1 * HOUR;
    statusIds[key] =
      existingStatuses.find((item) => item.name === status.name)?.id ??
      (await at(db, new Date(clock), () => statusesService.create(status, adminActor))).id;
  }
  const stageIds = {} as Record<StageKey, number>;
  for (const [key, stage] of Object.entries(STAGES) as [StageKey, (typeof STAGES)[StageKey]][]) {
    const executor = stage.executor;
    const roleId = 'role' in executor ? roleIds.get(executor.role) : undefined;
    if ('role' in executor && roleId === undefined) {
      throw new SeedError(`Нет роли «${executor.role}».`);
    }
    clock += 0.2 * HOUR;
    stageIds[key] = (
      await at(db, new Date(clock), () =>
        stagesService.create(
          {
            name: stage.name,
            description: stage.description,
            executors: {
              responsible: 'responsible' in executor,
              roleIds: roleId === undefined ? [] : [roleId],
              userIds: 'user' in executor ? [ids[executor.user]] : [],
            },
            defaultStatusId: stage.status === null ? null : statusIds[stage.status],
            fields: stage.fields,
          },
          adminActor,
        ),
      )
    ).id;
  }
  const templateIds = {} as Record<keyof typeof TEMPLATES, number>;
  for (const [key, template] of Object.entries(TEMPLATES) as [
    keyof typeof TEMPLATES,
    (typeof TEMPLATES)[keyof typeof TEMPLATES],
  ][]) {
    clock += 0.5 * HOUR;
    templateIds[key] = (
      await at(db, new Date(clock), () =>
        templatesService.create(
          {
            name: template.name,
            description: template.description,
            stages: template.stages.map((stage, index) => {
              const following = template.stages[index + 1];
              const next = template.next?.[stage] ?? (following ? [following] : []);
              return {
                stageId: stageIds[stage],
                next: next.map((item) => stageIds[item]),
                toArchive: following === undefined,
              };
            }),
          },
          adminActor,
        ),
      )
    ).id;
  }

  // Заказы: шаги всех заказов – в общем порядке времени, чтобы журнал шёл по порядку.
  const ordersService = new OrdersService(db);
  const filesService = new FilesService(db, paths, ordersService);
  const financeService = new FinanceService(db, ordersService, filesService);
  ensureDefaultCurrency(db);
  const rubleId =
    db.select().from(currencies).where(eq(currencies.code, DEFAULT_CURRENCY.code)).get()?.id ??
    db.select().from(currencies).get()?.id;
  if (rubleId === undefined) throw new SeedError('Нет ни одной валюты.');
  const schedule: { when: number; run: () => Promise<unknown> }[] = [];
  const latest = now.getTime() - 60_000;

  for (const [index, demo] of ORDERS.entries()) {
    const responsible = viewer(demo.responsible);
    // Шаги – в рабочее время, но не позже, чем «только что».
    let time = Math.min(workMorning(now, demo.daysAgo, 20 + ((index * 97) % 300)), latest);
    let step = 0;
    const later = () => {
      time += (STEP_HOURS[(index + step++) % STEP_HOURS.length] ?? 1) * HOUR;
      time = Math.min(workTime(time), latest);
      return time;
    };
    const soon = (minutes: number) => {
      time = Math.min(workTime(time + minutes * 60_000), latest);
      return time;
    };
    const plan = (when: number, run: () => Promise<unknown> | unknown) =>
      schedule.push({ when, run: async () => run() });

    // id заказа появится при создании; версии берутся свежими перед каждым изменением.
    let orderId: number | null = null;
    const fresh = (as: Viewer) => {
      if (orderId === null) throw new SeedError('Заказ ещё не создан.');
      return ordersService.get(orderId, as);
    };
    const subOf = (order: Order, number: string) => {
      const sub = order.subOrders.find((item) => item.number === number);
      if (!sub) throw new SeedError(`Нет подзаказа ${number}.`);
      return sub;
    };
    const stageOf = (order: Order, key: StageKey) => {
      const stage = order.stages.find((item) => item.name === STAGES[key].name);
      if (!stage) throw new SeedError(`В схеме нет этапа «${STAGES[key].name}».`);
      return stage.id;
    };
    const executorOf = (key: StageKey): Viewer => {
      const executor = STAGES[key].executor;
      if ('responsible' in executor) return responsible;
      if ('user' in executor) return viewer(executor.user);
      return viewer(ROLE_USERS[executor.role] ?? 'admin');
    };

    /** Заполнить этап подзаказа; черновик этапа – половина полей и без файлов. */
    const fill = (number: string, key: StageKey, partial: boolean) => {
      const by = executorOf(key);
      const when = later();
      const { values, files } = stageData(key, index, demo, new Date(when));
      plan(when, async () => {
        const saved = partial ? firstHalf(values) : values;
        const order = fresh(by);
        const sub = subOf(order, number);
        const stageId = stageOf(order, key);
        if (Object.keys(saved).length > 0) {
          ordersService.saveStage(sub.id, stageId, { version: sub.version, values: saved }, by);
        }
        for (const file of partial ? [] : files) {
          await filesService.upload(
            {
              target: { kind: 'field', subOrderId: sub.id, stageId, fieldId: file.fieldId },
              fileName: file.name,
              stream: createReadStream(path.join(DEMO_FILES_DIR, file.source)),
              truncated: () => false,
            },
            by,
          );
        }
      });
    };

    /** После возврата документы этапа загружаются заново – новыми версиями. */
    const revise = (number: string, key: StageKey) => {
      const by = executorOf(key);
      const { files } = stageData(key, index, demo, new Date(time));
      if (files.length === 0) return;
      plan(later(), async () => {
        const order = fresh(by);
        const sub = subOf(order, number);
        const stageId = stageOf(order, key);
        for (const file of files) {
          const previous = sub.files.findLast(
            (item) => item.stageId === stageId && item.fieldId === file.fieldId,
          );
          if (!previous) continue;
          await filesService.upload(
            {
              target: { kind: 'version', fileId: previous.id },
              fileName: file.name.replace(/(\.[a-z]+)$/, ' (исправленный)$1'),
              stream: createReadStream(path.join(DEMO_FILES_DIR, file.source)),
              truncated: () => false,
            },
            by,
          );
        }
      });
    };

    /** Путь подзаказа по шагам; стопка этапов – чтобы знать, куда вернёт «Вернуть». */
    const walker = (number: string, from: StageKey) => {
      const stack: StageKey[] = [from];
      // После возврата этап уже заполнен – второй раз его не заполняют, только «Готово».
      const filled = new Set<StageKey>();
      return {
        step(item: Step) {
          const current = stack.at(-1);
          if (!current) throw new SeedError(`Подзаказ ${number} уже в архиве.`);
          const by = executorOf(current);
          if (typeof item === 'object') {
            const comment = item.back;
            plan(later(), () => {
              const sub = subOf(fresh(by), number);
              ordersService.returnBack(sub.id, { version: sub.version, comment }, by);
            });
            stack.pop();
            return;
          }
          const revisit = filled.has(current);
          if (revisit) revise(number, current);
          else fill(number, current, false);
          filled.add(current);
          plan(revisit ? later() : soon(15), () => {
            const order = fresh(by);
            const sub = subOf(order, number);
            const toStageId = item === 'archive' ? null : stageOf(order, item);
            ordersService.forward(sub.id, { version: sub.version, toStageId }, by);
          });
          if (item === 'archive') stack.length = 0;
          else stack.push(item);
        },
        finish(partial: boolean) {
          const current = stack.at(-1);
          if (partial && current) fill(number, current, true);
        },
      };
    };

    plan(time, () => {
      orderId = ordersService.create(
        {
          templateId: templateIds[demo.template],
          number: demo.number,
          customer: demo.customer,
          comment: demo.comment ?? '',
        },
        responsible,
      ).id;
    });
    if (demo.draft) continue;
    plan(soon(10), () => {
      const order = fresh(responsible);
      ordersService.start(order.id, order.version, responsible);
    });

    // Основной подзаказ – по шагам; выделения и хвосты появляются после нужного шага основного.
    const main = walker(demo.number, 'intake');
    const tails = new Map<string, number>();
    for (let position = 0; position <= demo.path.length; position++) {
      for (const child of (demo.subOrders ?? []).filter((item) => item.after === position)) {
        const parentNumber =
          child.parent === 'main' ? demo.number : `${demo.number}${child.parent}`;
        const tail = (tails.get(parentNumber) ?? 0) + 1;
        if (child.kind === 'tail') tails.set(parentNumber, tail);
        const number =
          child.kind === 'split'
            ? `${demo.number}${child.letter ?? ''}`
            : `${parentNumber}-${String(tail).padStart(2, '0')}`;
        const [start, ...rest] = child.path;
        plan(later(), () => {
          const order = fresh(responsible);
          ordersService.createSubOrder(
            order.id,
            {
              parentId: subOf(order, parentNumber).id,
              kind: child.kind,
              ...(child.letter ? { letter: child.letter } : {}),
              startStageId: stageOf(order, start),
            },
            responsible,
          );
        });
        const sub = walker(number, start);
        for (const item of rest) sub.step(item);
        sub.finish(child.partial ?? false);
      }
      for (const entry of (demo.finance ?? []).filter((item) => item.after === position)) {
        const buh = viewer('buh');
        const when = later();
        const amount = Math.round((INVOICE_AMOUNTS[index] ?? 10_000) * entry.share * 100) / 100;
        plan(when, async () => {
          financeService.create(
            fresh(buh).id,
            {
              kind: entry.kind,
              amount,
              currencyId: rubleId,
              date: isoDate(new Date(when)),
              comment: entry.comment ?? '',
              subOrderId: null,
            },
            buh,
          );
          if (!entry.doc) return;
          const entryId = db
            .select({ id: max(financeEntries.id) })
            .from(financeEntries)
            .get()?.id;
          if (!entryId) throw new SeedError('Финансовая запись не создана.');
          await filesService.upload(
            {
              target: { kind: 'finance', entryId },
              fileName: 'Платёжное поручение.pdf',
              stream: createReadStream(path.join(DEMO_FILES_DIR, 'platezhka.pdf')),
              truncated: () => false,
            },
            buh,
          );
        });
      }
      for (const note of (demo.comments ?? []).filter((item) => item.after === position)) {
        const by = viewer(note.by);
        plan(later(), () =>
          ordersService.addComment(fresh(by).id, { text: note.text, subOrderId: null }, by),
        );
      }
      const item = demo.path[position];
      if (item !== undefined) main.step(item);
    }
    main.finish(demo.partial ?? false);

    if (demo.status) {
      const statusId = statusIds[demo.status];
      plan(later(), () => {
        const sub = subOf(fresh(responsible), demo.number);
        ordersService.setStatus(sub.id, { version: sub.version, statusId }, responsible);
      });
    }
    if (demo.cancel) {
      const reason = demo.cancel;
      plan(later(), () => {
        const order = fresh(viewer('admin'));
        ordersService.cancel(order.id, { version: order.version, reason }, viewer('admin'));
      });
    }
  }
  // sort устойчивая: шаги одного заказа с одинаковым временем не меняются местами.
  schedule.sort((a, b) => a.when - b.when);
  for (const item of schedule) await at(db, new Date(item.when), item.run);

  return {
    password,
    users: DEMO_USERS.map(({ login, fullName, role }) => ({ login, fullName, role })),
    orders: ORDERS.length,
  };
}

/** Демо-сотрудник, который работает за роль. */
const ROLE_USERS: Record<string, UserKey> = {
  Бухгалтер: 'buh',
  Закупщик: 'zakup',
  Склад: 'sklad',
};

/** Черновик: заполнена только первая половина полей. */
function firstHalf(values: StageValues): StageValues {
  const entries = Object.entries(values);
  return Object.fromEntries(entries.slice(0, Math.max(1, Math.ceil(entries.length / 2))));
}

interface DemoFile {
  fieldId: string;
  name: string;
  source: string;
}

function stageData(
  key: StageKey,
  index: number,
  demo: DemoOrder,
  when: Date,
): { values: StageValues; files: DemoFile[] } {
  const invoiceNumber = String(412 + index * 7);
  const amount = INVOICE_AMOUNTS;
  switch (key) {
    case 'intake':
      return {
        values: { [F.contact.id]: demo.contact, [F.items.id]: ITEMS[index % ITEMS.length] ?? '' },
        files:
          index % 2 === 0
            ? [{ fieldId: F.request.id, name: 'Заявка покупателя.docx', source: 'zayavka.docx' }]
            : [],
      };
    case 'invoice':
      return {
        values: { [F.invoiceNumber.id]: invoiceNumber, [F.amount.id]: amount[index] ?? 10_000 },
        files: [{ fieldId: F.invoice.id, name: `Счёт ${invoiceNumber}.pdf`, source: 'schet.pdf' }],
      };
    case 'purchase':
      return {
        values: {
          [F.supplier.id]: index % 2 === 0 ? 'ООО «Электрон-Опт»' : 'ООО «ЧипСнаб»',
          [F.expectedOn.id]: isoDate(new Date(when.getTime() + 7 * DAY)),
        },
        files: [{ fieldId: F.supplierOrder.id, name: 'Заказ поставщику.pdf', source: 'zakaz.pdf' }],
      };
    case 'arrival':
      return {
        values: { [F.arrivedOn.id]: isoDate(when), [F.allArrived.id]: true },
        files: [],
      };
    case 'shipment': {
      const carrier = index % 3 !== 1;
      return {
        values: {
          [F.shipping.id]: carrier ? SHIPPING.carrier.id : SHIPPING.pickup.id,
          ...(carrier ? { [F.track.id]: `10${String(48_213_907 + index * 1_117)}` } : {}),
        },
        files: [{ fieldId: F.upd.id, name: 'УПД.pdf', source: 'upd.pdf' }],
      };
    }
    case 'closing':
      return { values: {}, files: [] };
  }
}
