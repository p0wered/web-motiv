import { describe, expect, it } from 'vitest';
import { createOrder, multipart, PDF, setupOffice, startOrder } from '../test-support/orders.ts';
import type { TestApp } from '../test-support/test-app.ts';

type Headers = Record<string, string>;
type Office = Awaited<ReturnType<typeof setupOffice>>;

async function newOrder(office: Office, number = '33201') {
  const { t, as, template } = office;
  const draft = (await createOrder(t, as.manager, template.id, { number })).json();
  return (await startOrder(t, as.manager, draft)).json();
}

async function rubleId(t: TestApp, headers: Headers): Promise<number> {
  const list = (await t.app.inject({ url: '/api/currencies', headers })).json();
  return list.find((currency: { code: string }) => currency.code === 'RUB').id;
}

function addEntry(t: TestApp, headers: Headers, orderId: number, payload: object) {
  return t.app.inject({ method: 'POST', url: `/api/orders/${orderId}/finance`, headers, payload });
}

describe('финансы заказа', () => {
  it('вносит сотрудник с правом при любом этапе; итоги — по валютам', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await newOrder(office);
    const rub = await rubleId(t, as.buh);
    const entry = { kind: 'payment', amount: 30_000.5, currencyId: rub, date: '2026-10-01' };

    // Заказ на «Приёме» — этапе менеджера, а бухгалтер всё равно вносит аванс.
    expect((await addEntry(t, as.manager, order.id, entry)).statusCode).toBe(403);
    expect((await addEntry(t, as.stranger, order.id, entry)).statusCode).toBe(403);
    const added = await addEntry(t, as.buh, order.id, { ...entry, comment: 'Аванс' });
    expect(added.statusCode).toBe(201);
    const shipped = (
      await addEntry(t, as.buh, order.id, {
        kind: 'shipment',
        amount: 12_000.25,
        currencyId: rub,
        date: '2026-10-05',
      })
    ).json();
    expect(shipped.finance.totals).toEqual([
      {
        currency: { id: rub, code: 'RUB', name: 'Российский рубль' },
        paid: 30_000.5,
        shipped: 12_000.25,
        balance: 18_000.25,
      },
    ]);
    // Новые сверху — по дате операции.
    expect(shipped.finance.entries.map((item: { kind: string }) => item.kind)).toEqual([
      'shipment',
      'payment',
    ]);
    expect(shipped.finance.canEdit).toBe(true);
    const forManager = (
      await t.app.inject({ url: `/api/orders/${order.id}`, headers: as.manager })
    ).json();
    expect(forManager.finance).toMatchObject({ canEdit: false, entries: [{}, {}] });
  });

  it('правка — с версией; копейки не теряются; чужой подзаказ не указать', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await newOrder(office);
    const other = await newOrder(office, '33202');
    const rub = await rubleId(t, as.buh);
    const base = { kind: 'payment', currencyId: rub, date: '2026-10-01' };
    expect((await addEntry(t, as.buh, order.id, { ...base, amount: 1.005 })).statusCode).toBe(422);
    expect(
      (
        await addEntry(t, as.buh, order.id, {
          ...base,
          amount: 10,
          subOrderId: other.subOrders[0].id,
        })
      ).json().fields.subOrderId,
    ).toBe('Подзаказ не из этого заказа');

    const created = (await addEntry(t, as.buh, order.id, { ...base, amount: 0.1 })).json();
    const entry = created.finance.entries[0];
    const put = (version: number, amount: number) =>
      t.app.inject({
        method: 'PUT',
        url: `/api/finance/${entry.id}`,
        headers: as.buh,
        payload: { ...base, amount, version },
      });
    const updated = (await put(entry.version, 0.3)).json();
    expect(updated.finance.entries[0].amount).toBe(0.3);
    expect(updated.finance.totals[0].paid).toBe(0.3);
    const stale = await put(entry.version, 0.4);
    expect([stale.statusCode, stale.json().code]).toEqual([409, 'version_conflict']);
    expect(updated.history[0]).toMatchObject({
      action: 'order.finance_updated',
      payload: { kind: 'Оплата', amount: 0.3, changes: ['amount'] },
    });
  });

  it('документы у записи; удаление записи убирает и их', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await newOrder(office);
    const rub = await rubleId(t, as.buh);
    const created = (
      await addEntry(t, as.buh, order.id, {
        kind: 'payment',
        amount: 100,
        currencyId: rub,
        date: '2026-10-01',
      })
    ).json();
    const entryId = created.finance.entries[0].id;
    const body = multipart('Платёжка.pdf', PDF);
    const attach = (headers: Headers) =>
      t.app.inject({
        method: 'POST',
        url: `/api/finance/${entryId}/files`,
        headers: { ...headers, ...body.headers },
        payload: body.payload,
      });
    expect((await attach(as.manager)).statusCode).toBe(403);
    const withFile = (await attach(as.buh)).json();
    const file = withFile.finance.entries[0].files[0];
    expect(file).toMatchObject({ name: 'Платёжка.pdf', version: 1, stageId: null });
    // Видящий заказ — скачивает.
    expect(
      (await t.app.inject({ url: `/api/files/${file.id}`, headers: as.manager })).statusCode,
    ).toBe(200);

    const removed = await t.app.inject({
      method: 'DELETE',
      url: `/api/finance/${entryId}`,
      headers: as.buh,
    });
    expect(removed.json().finance.entries).toEqual([]);
    expect(
      (await t.app.inject({ url: `/api/files/${file.id}`, headers: as.manager })).statusCode,
    ).toBe(404);
  });
});

describe('валюты', () => {
  it('рубль есть сразу; новая — с кодом; последнюю действующую в архив не убрать', async () => {
    const { t, as } = await setupOffice();
    const create = (payload: object) =>
      t.app.inject({ method: 'POST', url: '/api/currencies', headers: as.admin, payload });
    const usd = await create({ code: 'usd', name: 'Доллар США' });
    expect(usd.json()).toMatchObject({ code: 'USD', archived: false, usage: 0 });
    expect((await create({ code: 'USD', name: 'Ещё доллар' })).json().fields.code).toBe(
      'Такая валюта уже есть',
    );
    expect((await create({ code: 'US', name: 'Нет' })).statusCode).toBe(422);
    const rub = await rubleId(t, as.admin);
    const archive = (id: number) =>
      t.app.inject({
        method: 'PATCH',
        url: `/api/currencies/${id}`,
        headers: as.admin,
        payload: { archived: true },
      });
    expect((await archive(usd.json().id)).statusCode).toBe(200);
    expect((await archive(rub)).statusCode).toBe(409);
  });

  it('валюту с записями не удалить; архивную не выбрать для новой записи', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await newOrder(office);
    const usd = (
      await t.app.inject({
        method: 'POST',
        url: '/api/currencies',
        headers: as.admin,
        payload: { code: 'CNY', name: 'Юань' },
      })
    ).json();
    await addEntry(t, as.buh, order.id, {
      kind: 'payment',
      amount: 5,
      currencyId: usd.id,
      date: '2026-10-01',
    });
    const remove = await t.app.inject({
      method: 'DELETE',
      url: `/api/currencies/${usd.id}`,
      headers: as.admin,
    });
    expect(remove.statusCode).toBe(409);
    await t.app.inject({
      method: 'PATCH',
      url: `/api/currencies/${usd.id}`,
      headers: as.admin,
      payload: { archived: true },
    });
    const added = await addEntry(t, as.buh, order.id, {
      kind: 'payment',
      amount: 5,
      currencyId: usd.id,
      date: '2026-10-01',
    });
    expect(added.json().fields.currencyId).toBe('Валюта CNY в архиве');
  });
});

describe('комментарии', () => {
  it('пишет любой, кто видит заказ; чужому — 404', async () => {
    const office = await setupOffice();
    const { t, as } = office;
    const order = await newOrder(office);
    const comment = (headers: Headers, payload: object) =>
      t.app.inject({
        method: 'POST',
        url: `/api/orders/${order.id}/comments`,
        headers,
        payload,
      });
    expect((await comment(as.stranger, { text: 'Привет' })).statusCode).toBe(404);
    expect((await comment(as.sklad, { text: '   ' })).statusCode).toBe(422);
    const added = (
      await comment(as.sklad, { text: 'Упаковать отдельно', subOrderId: order.subOrders[0].id })
    ).json();
    expect(added.comments).toEqual([
      {
        id: expect.any(Number),
        subOrderId: order.subOrders[0].id,
        author: expect.objectContaining({ login: 'sklad' }),
        text: 'Упаковать отдельно',
        createdAt: expect.any(String),
      },
    ]);
    expect(added.history[0].action).toBe('order.comment_added');
  });
});

describe('версии документов', () => {
  it('новая версия — у того, кто сейчас работает с подзаказом; старые остаются', async () => {
    const office = await setupOffice();
    const { t, as, fields, stageIds } = office;
    let order = await newOrder(office);
    const sub = () => order.subOrders[0];
    const send = (headers: Headers, url: string, name: string) => {
      const body = multipart(name, PDF);
      return t.app.inject({
        method: 'POST',
        url,
        headers: { ...headers, ...body.headers },
        payload: body.payload,
      });
    };
    order = (
      await t.app.inject({
        method: 'PUT',
        url: `/api/sub-orders/${sub().id}/stages/${stageIds.priem}`,
        headers: as.manager,
        payload: { version: sub().version, values: { [fields.items.id]: 'x' } },
      })
    ).json();
    order = (
      await t.app.inject({
        method: 'POST',
        url: `/api/sub-orders/${sub().id}/forward`,
        headers: as.manager,
        payload: { version: sub().version, toStageId: stageIds.schet },
      })
    ).json();
    order = (
      await send(
        as.buh,
        `/api/sub-orders/${sub().id}/stages/${stageIds.schet}/fields/${fields.invoiceFile.id}/files`,
        'Счёт.pdf',
      )
    ).json();
    const first = sub().files[0];

    expect(
      (await send(as.sklad, `/api/files/${first.id}/versions`, 'Счёт v2.pdf')).statusCode,
    ).toBe(403);
    order = (await send(as.buh, `/api/files/${first.id}/versions`, 'Счёт v2.pdf')).json();
    expect(
      sub().files.map((file: { version: number; documentId: string; name: string }) => [
        file.version,
        file.documentId,
        file.name,
      ]),
    ).toEqual([
      [1, first.documentId, 'Счёт.pdf'],
      [2, first.documentId, 'Счёт v2.pdf'],
    ]);

    // Две версии — один документ: поле с одним файлом заполнено, «Готово» проходит.
    order = (
      await t.app.inject({
        method: 'PUT',
        url: `/api/sub-orders/${sub().id}/stages/${stageIds.schet}`,
        headers: as.buh,
        payload: { version: sub().version, values: { [fields.invoice.id]: 'СЧ-1' } },
      })
    ).json();
    const forwarded = await t.app.inject({
      method: 'POST',
      url: `/api/sub-orders/${sub().id}/forward`,
      headers: as.buh,
      payload: { version: sub().version, toStageId: stageIds.otgruzka },
    });
    expect(forwarded.statusCode).toBe(200);
    // Подзаказ ушёл со «Счёта» — бухгалтер больше не правит его документы, а склад — может.
    expect((await send(as.buh, `/api/files/${first.id}/versions`, 'v3.pdf')).statusCode).toBe(403);
    expect((await send(as.sklad, `/api/files/${first.id}/versions`, 'v3.pdf')).statusCode).toBe(
      201,
    );
    expect(
      (await t.app.inject({ url: `/api/files/${first.id}`, headers: as.manager })).statusCode,
    ).toBe(200);
  });
});

describe('список заказов', () => {
  it('сортировка, плоский список по этапу и статусу, страницы', async () => {
    const office = await setupOffice();
    const { t, as, stageIds, statuses } = office;
    const a = await newOrder(office, '33203');
    await newOrder(office, '33201');
    await t.app.inject({
      method: 'PATCH',
      url: `/api/orders/${a.id}`,
      headers: as.manager,
      payload: { version: a.version, customer: 'АО Альфа' },
    });
    const list = async (query: string) =>
      (await t.app.inject({ url: `/api/orders?${query}`, headers: as.manager })).json();

    const byNumber = await list('sort=number&dir=asc');
    expect(byNumber.flat).toBe(false);
    expect(byNumber.items.map((item: { number: string }) => item.number)).toEqual([
      '33201',
      '33203',
    ]);
    const byCustomer = await list('sort=customer&dir=asc');
    expect(byCustomer.items[0].customer).toBe('АО Альфа');

    const onIntake = await list(`stageId=${stageIds.priem}`);
    expect([onIntake.flat, onIntake.total]).toEqual([true, 2]);
    expect((await list(`stageId=${stageIds.schet}`)).total).toBe(0);
    expect((await list(`statusId=${statuses.waiting.id}`)).total).toBe(0);

    // «Мои этапы»: у закупщика этап есть в схеме обоих заказов — хотя сейчас они не у него.
    const forZakup = (
      await t.app.inject({ url: '/api/orders?mine=true', headers: as.zakup })
    ).json();
    expect([forZakup.flat, forZakup.total]).toEqual([false, 2]);
    expect((await list('mine=true')).total).toBe(2);
    expect(
      (await t.app.inject({ url: '/api/orders?mine=true', headers: as.admin })).json().total,
    ).toBe(0);

    const page = await list('sort=number&dir=asc&limit=1&page=2');
    expect([page.total, page.items[0].number]).toEqual([2, '33203']);
  });
});
