import { readdirSync } from 'node:fs';
import path from 'node:path';
import { VERSIONS_PER_DOCUMENT_LIMIT } from '@webmotiv/shared';
import { describe, expect, it } from 'vitest';
import { contentDisposition } from '../api/orders-routes.ts';
import { createOrder, multipart, PDF, setupOffice, startOrder } from '../test-support/orders.ts';
import type { TestApp } from '../test-support/test-app.ts';

type Headers = Record<string, string>;
type Office = Awaited<ReturnType<typeof setupOffice>>;

interface SubJson {
  id: number;
  number: string;
  version: number;
  state: string;
  currentStageId: number | null;
  returnToStageId: number | null;
  status: { name: string } | null;
  values: Record<string, Record<string, unknown>>;
  moves: { toStageId: number | null; stageValues: Record<string, unknown> | null }[];
  canAct: boolean;
  cancelled: boolean;
}

const sub = (order: { subOrders: SubJson[] }, number?: string): SubJson => {
  const found = number
    ? order.subOrders.find((item) => item.number === number)
    : order.subOrders[0];
  if (!found) throw new Error(`Нет подзаказа ${number ?? ''}`);
  return found;
};

async function getOrder(t: TestApp, headers: Headers, id: number) {
  return t.app.inject({ url: `/api/orders/${id}`, headers });
}

/** Черновик и сразу запуск – заказ на первом этапе. */
async function newOrder(office: Office, input: { number?: string; customer?: string } = {}) {
  const { t, as, template } = office;
  const draft = (await createOrder(t, as.manager, template.id, input)).json();
  return (await startOrder(t, as.manager, draft)).json();
}

async function save(
  t: TestApp,
  headers: Headers,
  target: SubJson,
  stageId: number,
  values: object,
) {
  return t.app.inject({
    method: 'PUT',
    url: `/api/sub-orders/${target.id}/stages/${stageId}`,
    headers,
    payload: { version: target.version, values },
  });
}

async function forward(t: TestApp, headers: Headers, target: SubJson, toStageId: number | null) {
  return t.app.inject({
    method: 'POST',
    url: `/api/sub-orders/${target.id}/forward`,
    headers,
    payload: { version: target.version, toStageId },
  });
}

async function back(t: TestApp, headers: Headers, target: SubJson, comment = '') {
  return t.app.inject({
    method: 'POST',
    url: `/api/sub-orders/${target.id}/return`,
    headers,
    payload: { version: target.version, comment },
  });
}

async function upload(
  t: TestApp,
  headers: Headers,
  orderId: number,
  name: string,
  content: Buffer,
) {
  const body = multipart(name, content);
  return t.app.inject({
    method: 'POST',
    url: `/api/orders/${orderId}/files`,
    headers: { ...headers, ...body.headers },
    payload: body.payload,
  });
}

/** Новая версия документа. */
async function uploadVersion(
  t: TestApp,
  headers: Headers,
  fileId: string | undefined,
  name: string,
) {
  const body = multipart(name, PDF);
  return t.app.inject({
    method: 'POST',
    url: `/api/files/${fileId}/versions`,
    headers: { ...headers, ...body.headers },
    payload: body.payload,
  });
}

/** Файлы документов на диске. */
const diskFiles = (t: TestApp) => readdirSync(path.join(t.dataDir, 'files'));

/** Заказ на этапе «Счёт»: приём заполнен менеджером. */
async function atInvoice(office: Office, input: { number?: string } = {}) {
  const { t, as, fields, stageIds } = office;
  let order = await newOrder(office, input);
  order = (
    await save(t, as.manager, sub(order), stageIds.priem, { [fields.items.id]: 'x' })
  ).json();
  return (await forward(t, as.manager, sub(order), stageIds.schet)).json();
}

/** Заказ на этапе «Закупка»: счёт выставлен бухгалтером. */
async function atPurchase(office: Office) {
  const { t, as, fields, stageIds } = office;
  let order = await atInvoice(office);
  order = (
    await save(t, as.buh, sub(order), stageIds.schet, { [fields.invoice.id]: 'СЧ-1' })
  ).json();
  order = (await upload(t, as.buh, order.id, 'Счёт.pdf', PDF)).json();
  return (await forward(t, as.buh, sub(order), stageIds.zakupka)).json();
}

describe('черновик', () => {
  it('виден только автору; запуск даёт системный ID и ставит на первый этап', async () => {
    const office = await setupOffice();
    const { t, as, template, stageIds } = office;
    const draft = (await createOrder(t, as.manager, template.id)).json();
    expect(draft).toMatchObject({
      number: '33201',
      systemId: null,
      state: 'draft',
      canStart: true,
      responsible: { login: 'manager' },
    });
    expect(sub(draft)).toMatchObject({ number: '33201', state: 'draft', currentStageId: null });
    expect(draft.stages.map((s: { name: string }) => s.name)).toEqual([
      'Приём',
      'Счёт',
      'Закупка',
      'Отгрузка',
    ]);

    // Даже с правом «видеть все» чужой черновик не виден.
    expect((await getOrder(t, as.admin, draft.id)).statusCode).toBe(404);
    const drafts = (await t.app.inject({ url: '/api/orders?view=drafts', headers: as.manager }))
      .json()
      .items.map((item: { number: string }) => item.number);
    expect(drafts).toEqual(['33201']);
    expect(
      (await t.app.inject({ url: '/api/orders?view=drafts', headers: as.admin })).json().items,
    ).toEqual([]);

    const started = (await startOrder(t, as.manager, draft)).json();
    const year = new Date().getFullYear();
    expect(started.systemId).toBe(`1-${year}`);
    expect(started.state).toBe('active');
    expect(sub(started)).toMatchObject({ state: 'active', currentStageId: stageIds.priem });
    expect((await getOrder(t, as.admin, draft.id)).statusCode).toBe(200);
    expect((await startOrder(t, as.manager, started)).statusCode).toBe(409);

    const second = await newOrder(office, { number: '33202' });
    expect(second.systemId).toBe(`2-${year}`);
  });

  it('номер заказа уникален; создавать может только сотрудник с правом', async () => {
    const { t, as, template } = await setupOffice();
    await createOrder(t, as.manager, template.id, { number: 'A100' });
    const twin = await createOrder(t, as.manager, template.id, { number: 'a100' });
    expect(twin.json().fields.number).toBe('Заказ с таким номером уже есть');
    const spaces = await createOrder(t, as.manager, template.id, { number: '12 34' });
    expect(spaces.json().fields.number).toBe('Только буквы и цифры');
    expect((await createOrder(t, as.buh, template.id)).statusCode).toBe(403);
  });

  it('удалить можно только черновик; номер освобождается', async () => {
    const office = await setupOffice();
    const { t, as, template } = office;
    const draft = (await createOrder(t, as.manager, template.id)).json();
    const removed = await t.app.inject({
      method: 'DELETE',
      url: `/api/orders/${draft.id}?version=${draft.version}`,
      headers: as.manager,
    });
    expect(removed.statusCode).toBe(204);
    expect((await getOrder(t, as.manager, draft.id)).statusCode).toBe(404);

    const order = await newOrder(office);
    const denied = await t.app.inject({
      method: 'DELETE',
      url: `/api/orders/${order.id}?version=${order.version}`,
      headers: as.manager,
    });
    expect(denied.statusCode).toBe(409);
  });

  it('правка этапа после создания не меняет снимок схемы в заказе', async () => {
    const { t, as, template, stageIds } = await setupOffice();
    const order = (await createOrder(t, as.manager, template.id)).json();
    await t.app.inject({
      method: 'PATCH',
      url: `/api/stages/${stageIds.priem}`,
      headers: as.admin,
      payload: { name: 'Приём заказа (новое)', fields: [] },
    });
    const after = (await getOrder(t, as.manager, order.id)).json();
    expect(after.stages[0].name).toBe('Приём');
    expect(after.stages[0].fields).toHaveLength(1);
    expect(after.stages[1].next).toEqual([after.stages[2].id, after.stages[3].id]);
  });
});

describe('движение по схеме', () => {
  it('полный путь с веткой: каждый этап – своим сотрудником, чужой – не заполнить', async () => {
    const office = await setupOffice();
    const { t, as, fields, stageIds } = office;
    let order = await newOrder(office);

    // Обязательное поле пустое – «Готово» нельзя; бухгалтер этап менеджера не заполнит.
    const early = await forward(t, as.manager, sub(order), stageIds.schet);
    expect(early.statusCode).toBe(422);
    expect(early.json().fields[fields.items.id]).toBe('Обязательное поле');
    expect(
      (await save(t, as.buh, sub(order), stageIds.priem, { [fields.items.id]: 'x' })).statusCode,
    ).toBe(403);

    order = (
      await save(t, as.manager, sub(order), stageIds.priem, { [fields.items.id]: ' 10 шт. ' })
    ).json();
    expect(sub(order).values[stageIds.priem]?.[fields.items.id]).toBe('10 шт.');
    order = (await forward(t, as.manager, sub(order), stageIds.schet)).json();
    // На «Счёте» подзаказ получил статус этапа по умолчанию.
    expect(sub(order)).toMatchObject({
      currentStageId: stageIds.schet,
      status: { name: 'Ждём оплату' },
    });

    // Переход не по схеме – ошибка; бухгалтер выставляет счёт и выбирает ветку «Закупка».
    order = (
      await save(t, as.buh, sub(order), stageIds.schet, { [fields.invoice.id]: '17' })
    ).json();
    expect((await forward(t, as.buh, sub(order), stageIds.priem)).json().fields.toStageId).toBe(
      'Такого перехода в схеме нет',
    );
    expect((await forward(t, as.buh, sub(order), null)).json().fields.toStageId).toBe(
      'Отсюда в архив не отправить',
    );
    order = (await forward(t, as.buh, sub(order), stageIds.zakupka)).json();

    // Закупщик назначен этапу лично: видит заказ без роли и права «видеть все».
    const forZakup = (await getOrder(t, as.zakup, order.id)).json();
    expect(sub(forZakup).canAct).toBe(true);
    order = (await forward(t, as.zakup, sub(forZakup), stageIds.otgruzka)).json();

    order = (
      await save(t, as.sklad, sub(order), stageIds.otgruzka, { [fields.shipped.id]: true })
    ).json();
    order = (await forward(t, as.sklad, sub(order), null)).json();
    expect(order.state).toBe('archived');
    expect(sub(order)).toMatchObject({ state: 'archived', currentStageId: null, cancelled: false });

    // В архиве – только чтение.
    expect(
      (await save(t, as.sklad, sub(order), stageIds.otgruzka, { [fields.shipped.id]: false }))
        .statusCode,
    ).toBe(409);
    const moves = order.history
      .filter((event: { action: string }) => event.action === 'order.moved')
      .map((event: { payload: { to: string | null } }) => event.payload.to);
    expect(moves).toEqual([null, 'Отгрузка', 'Закупка', 'Счёт']);
  });

  it('возврат копирует значения, правки не меняют прошлое прохождение', async () => {
    const office = await setupOffice();
    const { t, as, fields, stageIds } = office;
    let order = await atPurchase(office);
    const invoices = () =>
      sub(order)
        .moves.filter((m) => m.toStageId === stageIds.schet)
        .map((m) => m.stageValues?.[fields.invoice.id]);
    order = (await back(t, as.zakup, sub(order))).json();
    expect(invoices()).toEqual(['СЧ-1', 'СЧ-1']);
    order = (
      await save(t, as.buh, sub(order), stageIds.schet, { [fields.invoice.id]: 'СЧ-2' })
    ).json();
    expect(invoices()).toEqual(['СЧ-1', 'СЧ-2']);
    order = (await forward(t, as.buh, sub(order), stageIds.zakupka)).json();
    order = (await back(t, as.zakup, sub(order))).json();
    expect(invoices()).toEqual(['СЧ-1', 'СЧ-2', 'СЧ-2']);
  });

  it('«Вернуть» – на этап, с которого пришёл; повторно – дальше назад; значения целы', async () => {
    const office = await setupOffice();
    const { t, as, fields, stageIds } = office;
    let order = await atPurchase(office);
    expect(sub(order).returnToStageId).toBe(stageIds.schet);

    order = (await back(t, as.zakup, sub(order), 'Нет такого поставщика')).json();
    expect(sub(order)).toMatchObject({
      currentStageId: stageIds.schet,
      returnToStageId: stageIds.priem,
    });
    expect(sub(order).values[stageIds.schet]?.[fields.invoice.id]).toBe('СЧ-1');
    const event = order.history[0];
    expect(event).toMatchObject({
      action: 'order.moved',
      payload: { kind: 'return', from: 'Закупка', to: 'Счёт', comment: 'Нет такого поставщика' },
    });

    order = (await back(t, as.buh, sub(order))).json();
    expect(sub(order)).toMatchObject({ currentStageId: stageIds.priem, returnToStageId: null });
    const nowhere = await back(t, as.manager, sub(order));
    expect(nowhere.statusCode).toBe(409);
  });

  it('ответственный работает на любом этапе, но в «Мои задачи» он не попадает', async () => {
    const office = await setupOffice();
    const { t, as, fields, stageIds } = office;
    let order = await atInvoice(office);
    const count = async (headers: Headers) =>
      (await t.app.inject({ url: '/api/orders/tasks/count', headers })).json().count;
    expect(await count(as.manager)).toBe(0);
    expect(await count(as.buh)).toBe(1);

    expect(sub(order).canAct).toBe(true);
    order = (
      await save(t, as.manager, sub(order), stageIds.schet, { [fields.invoice.id]: '5' })
    ).json();
    expect(order.subOrders[0].values[stageIds.schet][fields.invoice.id]).toBe('5');
    expect((await back(t, as.manager, sub(order))).statusCode).toBe(200);
  });

  it('чужая правка не перезаписывается: устаревшая версия подзаказа – 409', async () => {
    const office = await setupOffice();
    const { t, as, fields, stageIds } = office;
    const order = await newOrder(office);
    const first = await save(t, as.manager, sub(order), stageIds.priem, {
      [fields.items.id]: 'первый',
    });
    expect(first.statusCode).toBe(200);
    const stale = await save(t, as.manager, sub(order), stageIds.priem, {
      [fields.items.id]: 'второй',
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe('version_conflict');
  });

  it('значения проверяются по типу поля и составу этапа', async () => {
    const office = await setupOffice();
    const { t, as, fields, stageIds } = office;
    const order = await newOrder(office);
    const wrongType = await save(t, as.manager, sub(order), stageIds.priem, {
      [fields.items.id]: 42,
    });
    expect(wrongType.json().fields[fields.items.id]).toBe('Ожидается текст');
    const alien = await save(t, as.manager, sub(order), stageIds.priem, {
      [fields.invoice.id]: 'x',
    });
    expect(alien.statusCode).toBe(422);
    const notCurrent = await save(t, as.buh, sub(order), stageIds.schet, {
      [fields.invoice.id]: 'x',
    });
    expect(notCurrent.statusCode).toBe(409);
  });
});

describe('подзаказы', () => {
  async function create(
    t: TestApp,
    headers: Headers,
    order: { id: number },
    input: { parentId: number; kind: 'split' | 'tail'; letter?: string; startStageId: number },
  ) {
    return t.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/sub-orders`,
      headers,
      payload: input,
    });
  }

  it('выделение с буквой, хвосты по порядку; у каждого свой этап', async () => {
    const office = await setupOffice();
    const { t, as, stageIds } = office;
    let order = await atInvoice(office);
    const main = sub(order);

    const split = await create(t, as.manager, order, {
      parentId: main.id,
      kind: 'split',
      letter: 'r',
      startStageId: stageIds.schet,
    });
    expect(split.statusCode).toBe(201);
    order = split.json();
    const r = sub(order, '33201R');
    expect(r).toMatchObject({ state: 'active', currentStageId: stageIds.schet });
    expect(r.status?.name).toBe('Ждём оплату');
    expect(
      (
        await create(t, as.manager, order, {
          parentId: main.id,
          kind: 'split',
          letter: 'R',
          startStageId: stageIds.schet,
        })
      ).json().fields.letter,
    ).toBe('Такая буква в заказе уже есть');

    for (const parentId of [main.id, main.id, r.id]) {
      order = (
        await create(t, as.manager, order, {
          parentId,
          kind: 'tail',
          startStageId: stageIds.zakupka,
        })
      ).json();
    }
    expect(order.subOrders.map((item: SubJson) => item.number)).toEqual([
      '33201',
      '33201R',
      '33201-01',
      '33201-02',
      '33201R-01',
    ]);
    const tail = sub(order, '33201-01');
    expect(tail.currentStageId).toBe(stageIds.zakupka);
    expect(
      (
        await create(t, as.manager, order, {
          parentId: tail.id,
          kind: 'tail',
          startStageId: stageIds.zakupka,
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (
        await create(t, as.manager, order, {
          parentId: r.id,
          kind: 'split',
          letter: 'G',
          startStageId: stageIds.zakupka,
        })
      ).statusCode,
    ).toBe(422);

    // Хвост движется сам по себе: основной остаётся на «Счёте».
    order = (await forward(t, as.zakup, tail, stageIds.otgruzka)).json();
    expect(sub(order, '33201-01').currentStageId).toBe(stageIds.otgruzka);
    expect(sub(order).currentStageId).toBe(stageIds.schet);

    const attached = await upload(t, as.sklad, order.id, 'Накладная.pdf', PDF);
    expect(attached.statusCode).toBe(201);
    expect(attached.json().canEditDocuments).toBe(true);
    order = (await getOrder(t, as.manager, order.id)).json();
    expect(order.files).toMatchObject([{ name: 'Накладная.pdf' }]);
    expect(order.subOrders.every((item: SubJson) => !('files' in item))).toBe(true);

    // Склад – не исполнитель текущего этапа основного и не ответственный.
    expect(
      (
        await create(t, as.sklad, order, {
          parentId: main.id,
          kind: 'tail',
          startStageId: stageIds.otgruzka,
        })
      ).statusCode,
    ).toBe(403);

    const found = (
      await t.app.inject({ url: '/api/orders?search=33201r-01', headers: as.manager })
    ).json();
    expect(found.items).toHaveLength(1);
  });

  it('отмена – в архив со статусом «Отменён»; вернуть из архива – по праву', async () => {
    const office = await setupOffice();
    const { t, as, stageIds } = office;
    let order = await atInvoice(office);
    order = (
      await create(t, as.manager, order, {
        parentId: sub(order).id,
        kind: 'tail',
        startStageId: stageIds.otgruzka,
      })
    ).json();
    const tail = sub(order, '33201-01');

    const cancel = (headers: Headers, payload: object) =>
      t.app.inject({ method: 'POST', url: `/api/orders/${order.id}/cancel`, headers, payload });
    expect((await cancel(as.manager, { version: order.version })).statusCode).toBe(403);
    order = (
      await cancel(as.admin, { version: order.version, subOrderId: tail.id, reason: 'Не нужен' })
    ).json();
    expect(sub(order, '33201-01')).toMatchObject({
      state: 'archived',
      cancelled: true,
      status: { name: 'Отменён' },
    });
    expect(order.state).toBe('active');
    order = (await cancel(as.admin, { version: order.version })).json();
    expect(order.state).toBe('archived');
    expect(order.history[0]).toMatchObject({
      action: 'order.cancelled',
      payload: { subOrders: ['33201'] },
    });

    const unarchive = (headers: Headers, target: SubJson) =>
      t.app.inject({
        method: 'POST',
        url: `/api/sub-orders/${target.id}/unarchive`,
        headers,
        payload: { version: target.version },
      });
    expect((await unarchive(as.manager, sub(order))).statusCode).toBe(403);
    order = (await unarchive(as.admin, sub(order))).json();
    // Вернулся туда, откуда отменён, со статусом этапа – «Отменён» снят.
    expect(sub(order)).toMatchObject({
      state: 'active',
      currentStageId: stageIds.schet,
      cancelled: false,
      status: { name: 'Ждём оплату' },
    });
    expect(order.state).toBe('active');
  });

  it('статус меняет исполнитель текущего этапа или ответственный; «Отменён» – только отменой', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    let order = await atInvoice(office);
    const statuses = (await t.app.inject({ url: '/api/statuses', headers: as.buh })).json();
    const cancelled = statuses.find((status: { system: boolean }) => status.system);
    const urgent = (
      await t.app.inject({
        method: 'POST',
        url: '/api/statuses',
        headers: as.admin,
        payload: { name: 'Срочно', color: 'red' },
      })
    ).json();
    const setStatus = (headers: Headers, target: SubJson, statusId: number | null) =>
      t.app.inject({
        method: 'PUT',
        url: `/api/sub-orders/${target.id}/status`,
        headers,
        payload: { version: target.version, statusId },
      });
    const hidden = await setStatus(as.stranger, sub(order), urgent.id);
    const missing = await setStatus(as.stranger, { ...sub(order), id: 99_999 }, urgent.id);
    expect([hidden.statusCode, hidden.json().error]).toEqual([404, 'Подзаказ не найден']);
    expect(missing.json().error).toBe(hidden.json().error);
    expect((await setStatus(as.sklad, sub(order), urgent.id)).statusCode).toBe(403);
    expect((await setStatus(as.buh, sub(order), cancelled.id)).json().fields.statusId).toMatch(
      /отменой/,
    );
    order = (await setStatus(as.buh, sub(order), urgent.id)).json();
    expect(sub(order).status?.name).toBe('Срочно');
    order = (await setStatus(as.manager, sub(order), null)).json();
    expect(sub(order).status).toBeNull();
    expect(order.history[0]).toMatchObject({
      action: 'order.status_changed',
      payload: { from: 'Срочно', to: null },
    });
  });
});

describe('списки и видимость', () => {
  it('без права «видеть все» – ответственный и исполнители этапов схемы; чужой – 404', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await newOrder(office);
    expect((await getOrder(t, as.stranger, order.id)).statusCode).toBe(404);
    const list = (await t.app.inject({ url: '/api/orders', headers: as.stranger })).json();
    expect(list.items).toHaveLength(0);
    for (const headers of [as.sklad, as.zakup]) {
      const items = (await t.app.inject({ url: '/api/orders', headers })).json().items;
      expect(items).toHaveLength(1);
    }
  });

  it('мои задачи: подзаказы, текущий этап которых – мой', async () => {
    const office = await setupOffice();
    const { t, as, stageIds } = office;
    const order = await atInvoice(office);
    await t.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/sub-orders`,
      headers: as.manager,
      payload: {
        parentId: sub(order).id,
        kind: 'split',
        letter: 'R',
        startStageId: stageIds.schet,
      },
    });
    const count = async (headers: Headers) =>
      (await t.app.inject({ url: '/api/orders/tasks/count', headers })).json().count;
    expect(await count(as.buh)).toBe(2);
    expect(await count(as.zakup)).toBe(0);
    const tasks = (await t.app.inject({ url: '/api/orders?tasks=true', headers: as.buh })).json();
    // «Мои задачи» – плоский список: строка на каждый подзаказ.
    expect(tasks.flat).toBe(true);
    expect(
      tasks.items.map((item: { subOrders: { number: string }[] }) => item.subOrders[0]?.number),
    ).toEqual(['33201', '33201R']);
    expect(
      (await t.app.inject({ url: '/api/orders?tasks=true', headers: as.zakup })).json().items,
    ).toEqual([]);
  });

  it('поиск по номеру, системному ID и покупателю без учёта регистра', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    await newOrder(office, { number: '33201', customer: 'ООО «Ромашка»' });
    await newOrder(office, { number: '33202', customer: 'АО Электрон' });
    const search = async (q: string) =>
      (
        await t.app.inject({
          url: `/api/orders?search=${encodeURIComponent(q)}`,
          headers: as.manager,
        })
      )
        .json()
        .items.map((item: { customer: string }) => item.customer);
    expect(await search('РОМАШ')).toEqual(['ООО «Ромашка»']);
    expect(await search('электрон')).toEqual(['АО Электрон']);
    expect(await search('33202')).toEqual(['АО Электрон']);
    expect(await search(`2-${new Date().getFullYear()}`)).toEqual(['АО Электрон']);
    expect(await search('%')).toEqual([]);
  });

  it('IP в истории заказа – только с правом на журнал', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await newOrder(office);
    const history = async (headers: Headers) =>
      (await getOrder(t, headers, order.id)).json().history as { ip: string | null }[];
    // zakup назначен этапу лично и прав не имеет; admin – с правом на журнал.
    expect((await history(as.zakup)).every((event) => event.ip === null)).toBe(true);
    expect((await history(as.admin)).some((event) => event.ip !== null)).toBe(true);
  });

  it('ответственного меняет только сотрудник с правом', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await newOrder(office);
    const users = (await t.app.inject({ url: '/api/users/directory', headers: as.manager })).json();
    const buhId = users.find((user: { fullName: string }) => user.fullName.endsWith('buh')).id;
    const patch = (headers: Headers) =>
      t.app.inject({
        method: 'PATCH',
        url: `/api/orders/${order.id}`,
        headers,
        payload: { version: order.version, responsibleId: buhId },
      });
    expect((await patch(as.manager)).statusCode).toBe(403);
    const changed = (await patch(as.admin)).json();
    expect(changed.responsible.id).toBe(buhId);
  });
});

describe('файлы заказа', () => {
  it('тип проверяется по содержимому, а не по расширению', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await atInvoice(office);
    const fake = await upload(
      t,
      as.buh,
      order.id,
      'счёт.pdf',
      Buffer.from('<script>alert(1)</script>'),
    );
    expect(fake.statusCode).toBe(422);
    const html = await upload(t, as.buh, order.id, 'page.html', PDF);
    expect(html.statusCode).toBe(422);
  });

  it('загрузить может только тот, кто работает на текущем этапе подзаказа', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await atInvoice(office);
    const response = await upload(t, as.sklad, order.id, 'a.pdf', PDF);
    expect(response.statusCode).toBe(403);
  });

  it('скачивание: видящему заказ – с правильным именем, чужому – 404; в заказе несколько документов', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await atInvoice(office);
    const uploaded = (await upload(t, as.buh, order.id, 'Счёт №17.pdf', PDF)).json();
    const file = uploaded.files[0];
    expect(file).toMatchObject({ name: 'Счёт №17.pdf', mime: 'application/pdf', size: PDF.length });

    const second = await upload(t, as.buh, uploaded.id, 'ещё.pdf', PDF);
    expect(second.statusCode).toBe(201);
    expect(second.json().files).toHaveLength(2);
    expect(second.json().subOrders[0]).not.toHaveProperty('files');

    const download = await t.app.inject({ url: `/api/files/${file?.id}`, headers: as.manager });
    expect(download.statusCode).toBe(200);
    expect(download.headers['content-disposition']).toContain(
      "filename*=UTF-8''%D0%A1%D1%87%D1%91%D1%82",
    );
    expect(download.headers['content-disposition']).toMatch(/^attachment/);
    expect(download.rawPayload.equals(PDF)).toBe(true);

    const inline = await t.app.inject({
      url: `/api/files/${file?.id}?inline=1`,
      headers: as.manager,
    });
    expect(inline.headers['content-disposition']).toMatch(/^inline/);
    expect(inline.headers['content-security-policy']).toContain("default-src 'none'");

    expect(
      (await t.app.inject({ url: `/api/files/${file?.id}`, headers: as.stranger })).statusCode,
    ).toBe(404);
  });

  it('удалять документы может исполнитель активного этапа', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await atInvoice(office);
    const uploaded = (await upload(t, as.buh, order.id, 'a.pdf', PDF)).json();
    const fileId = uploaded.files[0]?.id;
    expect(
      (await t.app.inject({ method: 'DELETE', url: `/api/files/${fileId}`, headers: as.sklad }))
        .statusCode,
    ).toBe(403);
    const removed = await t.app.inject({
      method: 'DELETE',
      url: `/api/files/${fileId}`,
      headers: as.buh,
    });
    expect(removed.json().files).toEqual([]);
  });
  it('версий документа – не больше 50', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await atInvoice(office);
    const uploaded = (await upload(t, as.buh, order.id, 'a.pdf', PDF)).json();
    const fileId = uploaded.files[0]?.id;
    for (let i = 2; i <= VERSIONS_PER_DOCUMENT_LIMIT; i++) {
      expect((await uploadVersion(t, as.buh, fileId, `v${i}.pdf`)).statusCode).toBe(201);
    }
    const over = await uploadVersion(t, as.buh, fileId, 'over.pdf');
    expect(over.statusCode).toBe(409);
    expect(diskFiles(t)).toHaveLength(VERSIONS_PER_DOCUMENT_LIMIT);
  });

  it('параллельные загрузки не превышают лимиты и не оставляют файлов без записи', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await atInvoice(office);
    const both = await Promise.all(
      ['a.pdf', 'b.pdf'].map((name) => upload(t, as.buh, order.id, name, PDF)),
    );
    expect(both.map((response) => response.statusCode).sort()).toEqual([201, 201]);
    const created = both.find((response) => response.statusCode === 201)?.json();
    const fileId = created.files[0]?.id;

    const versions = await Promise.all(
      [0, 1, 2, 3].map((i) => uploadVersion(t, as.buh, fileId, `p${i}.pdf`)),
    );
    expect(versions.every((response) => response.statusCode === 201)).toBe(true);
    const rows = t.db.$client.prepare('SELECT id, version FROM files ORDER BY version').all() as {
      id: string;
      version: number;
    }[];
    expect(rows.map((row) => row.version)).toEqual([1, 1, 2, 3, 4, 5]);
    expect(diskFiles(t).sort()).toEqual(rows.map((row) => row.id).sort());
  });

  it('не принимает файл, когда на диске кончается место', async () => {
    const office = await setupOffice({ freeDiskBytes: async () => 0 });
    const { t, as } = office;
    const order = await atInvoice(office);
    const response = await upload(t, as.buh, order.id, 'a.pdf', PDF);
    expect(response.statusCode).toBe(507);
    expect(response.json().error).toMatch(/место/);
    expect(diskFiles(t)).toEqual([]);
  });
});

describe('Content-Disposition', () => {
  it('имя: ASCII-запасное без кавычек и UTF-8 по RFC 5987', () => {
    expect(contentDisposition('attachment', 'Счёт "№1" (копия)\'s*.pdf')).toBe(
      'attachment; filename="____ __1_ (_____)\'s*.pdf"; ' +
        "filename*=UTF-8''%D0%A1%D1%87%D1%91%D1%82%20%22%E2%84%961%22%20%28%D0%BA%D0%BE%D0%BF%D0%B8%D1%8F%29%27s%2A.pdf",
    );
  });
});

describe('список заказов при большом объёме', () => {
  it('работает, когда видимых заказов больше предела параметров SQLite', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const base = await newOrder(office, { number: 'BASE1' });
    // 32 767 заказов – на один больше, чем SQLite принимает параметров в одном запросе.
    t.db.$client
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 32766)
         INSERT INTO orders (number, customer, comment, search_text, template_id, responsible_id,
           state, version, created_by, created_at, updated_at)
         SELECT 'C' || i, o.customer, o.comment, o.search_text, o.template_id, o.responsible_id,
           'active', 0, o.created_by, o.created_at, o.updated_at
         FROM n, (SELECT * FROM orders WHERE id = ?) o`,
      )
      .run(base.id);
    const response = await t.app.inject({ url: '/api/orders?view=all&limit=1', headers: as.admin });
    expect(response.statusCode).toBe(200);
    expect(response.json().total).toBe(32767);
  });
});
