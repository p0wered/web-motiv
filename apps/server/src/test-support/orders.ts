import { randomUUID } from 'node:crypto';
import type { StageField } from '@webmotiv/shared';
import { createStage, createTemplate } from './catalog.ts';
import type { AppDeps } from '../app.ts';
import { addUser, CSRF, createTestApp, loginAs, type TestApp } from './test-app.ts';

export const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

/** Тело multipart с одним файлом – для app.inject. */
export function multipart(fileName: string, content: Buffer) {
  const boundary = `----webmotiv${randomUUID()}`;
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\n` +
        'Content-Type: application/octet-stream\r\n\r\n',
    ),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

const field = (type: StageField['type'], label: string, required: boolean, extra = {}) =>
  ({ id: randomUUID(), type, label, required, hint: '', ...extra }) as StageField;

/**
 * Офис для тестов заказов: менеджер ведёт заказ, бухгалтер выставляет счёт, закупщик (назначен
 * этапу лично, без роли) заказывает у поставщика, склад отгружает. Схема с развилкой:
 * Приём → Счёт → (Закупка → Отгрузка | Отгрузка) → архив.
 */
export async function setupOffice(deps: Pick<AppDeps, 'freeDiskBytes'> = {}) {
  const t: TestApp = await createTestApp({}, deps);
  await addUser(t, { login: 'admin', roles: ['Администратор'] });
  const admin = await loginAs(t, 'admin');

  // Роль без права видеть все заказы – для проверки видимости.
  await t.app.inject({
    method: 'POST',
    url: '/api/roles',
    headers: admin,
    payload: { name: 'Склад без обзора', permissions: [] },
  });
  await addUser(t, { login: 'manager', roles: ['Менеджер'] });
  await addUser(t, { login: 'buh', roles: ['Бухгалтер'] });
  await addUser(t, { login: 'sklad', roles: ['Склад без обзора'] });
  const zakupId = await addUser(t, { login: 'zakup', roles: [] });
  await addUser(t, { login: 'stranger', roles: [] });

  const waiting = (
    await t.app.inject({
      method: 'POST',
      url: '/api/statuses',
      headers: admin,
      payload: { name: 'Ждём оплату', color: 'yellow' },
    })
  ).json();

  const fields = {
    items: field('textarea', 'Позиции', true),
    invoice: field('text', 'Номер счёта', true),
    invoiceFile: field('file', 'Счёт', true, { multiple: false }),
    supplier: field('text', 'Поставщик', false),
    shipped: field('checkbox', 'Отгружено', true),
  };
  const priem = (await createStage(t, admin, { name: 'Приём', fields: [fields.items] })).json();
  const schet = (
    await createStage(t, admin, {
      name: 'Счёт',
      roleName: 'Бухгалтер',
      fields: [fields.invoice, fields.invoiceFile],
      defaultStatusId: waiting.id,
    })
  ).json();
  const zakupka = (
    await createStage(t, admin, { name: 'Закупка', userIds: [zakupId], fields: [fields.supplier] })
  ).json();
  const otgruzka = (
    await createStage(t, admin, {
      name: 'Отгрузка',
      roleName: 'Склад без обзора',
      fields: [fields.shipped],
    })
  ).json();
  const template = (
    await createTemplate(t, admin, 'Тестовый заказ', [
      { stageId: priem.id, next: [schet.id], toArchive: false },
      { stageId: schet.id, next: [zakupka.id, otgruzka.id], toArchive: false },
      { stageId: zakupka.id, next: [otgruzka.id], toArchive: false },
      { stageId: otgruzka.id, next: [], toArchive: true },
    ])
  ).json();

  const as = {
    admin,
    manager: await loginAs(t, 'manager'),
    buh: await loginAs(t, 'buh'),
    zakup: await loginAs(t, 'zakup'),
    sklad: await loginAs(t, 'sklad'),
    stranger: await loginAs(t, 'stranger'),
  };
  return {
    t,
    as,
    fields,
    template,
    statuses: { waiting },
    stageIds: { priem: priem.id, schet: schet.id, zakupka: zakupka.id, otgruzka: otgruzka.id },
  };
}

/** Черновик заказа через API. */
export async function createOrder(
  t: TestApp,
  headers: Record<string, string>,
  templateId: number,
  input: { number?: string; customer?: string } = {},
) {
  return t.app.inject({
    method: 'POST',
    url: '/api/orders',
    headers,
    payload: {
      templateId,
      number: input.number ?? '33201',
      customer: input.customer ?? 'ООО «Ромашка»',
    },
  });
}

/** Запуск черновика. */
export async function startOrder(
  t: TestApp,
  headers: Record<string, string>,
  order: { id: number; version: number },
) {
  return t.app.inject({
    method: 'POST',
    url: `/api/orders/${order.id}/start`,
    headers,
    payload: { version: order.version },
  });
}

export { CSRF };
