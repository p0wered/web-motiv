import { describe, expect, it } from 'vitest';
import { createStage } from '../test-support/catalog.ts';
import { addUser, createTestApp, loginAs, type TestApp } from '../test-support/test-app.ts';

async function setup() {
  const t = await createTestApp();
  await addUser(t, { login: 'boss', roles: ['Руководитель'] });
  await addUser(t, { login: 'buh', roles: ['Бухгалтер'] });
  return { t, boss: await loginAs(t, 'boss'), buh: await loginAs(t, 'buh') };
}

const create = (t: TestApp, headers: Record<string, string>, payload: object) =>
  t.app.inject({ method: 'POST', url: '/api/statuses', headers, payload });

const patch = (t: TestApp, headers: Record<string, string>, id: number, payload: object) =>
  t.app.inject({ method: 'PATCH', url: `/api/statuses/${id}`, headers, payload });

describe('статусы', () => {
  it('встроенный «Отменён» есть сразу; справочник видят все, правят – с правом', async () => {
    const { t, boss, buh } = await setup();
    const list = (await t.app.inject({ url: '/api/statuses', headers: buh })).json();
    expect(list).toEqual([
      {
        id: expect.any(Number),
        name: 'Отменён',
        color: 'gray',
        system: true,
        archived: false,
        usage: 0,
      },
    ]);
    expect((await create(t, buh, { name: 'Срочно', color: 'red' })).statusCode).toBe(403);
    const urgent = await create(t, boss, { name: 'Срочно', color: 'red' });
    expect(urgent.statusCode).toBe(201);
    expect((await create(t, boss, { name: 'срочно', color: 'blue' })).json().fields.name).toBe(
      'Такой статус уже есть',
    );
    expect((await create(t, boss, { name: 'Цвет', color: 'pink' })).statusCode).toBe(422);
  });

  it('свой цвет – #rrggbb, хранится строчными', async () => {
    const { t, boss } = await setup();
    const custom = await create(t, boss, { name: 'Свой', color: '#AABBCC' });
    expect(custom.statusCode).toBe(201);
    expect(custom.json().color).toBe('#aabbcc');
    expect((await patch(t, boss, custom.json().id, { color: '#123456' })).json().color).toBe(
      '#123456',
    );
    expect((await create(t, boss, { name: 'Короткий', color: '#abc' })).statusCode).toBe(422);
    expect((await create(t, boss, { name: 'Не цвет', color: '#gggggg' })).statusCode).toBe(422);
  });

  it('встроенный нельзя удалить и убрать в архив, но можно переименовать', async () => {
    const { t, boss } = await setup();
    const [cancelled] = (await t.app.inject({ url: '/api/statuses', headers: boss })).json();
    expect((await patch(t, boss, cancelled.id, { archived: true })).statusCode).toBe(409);
    expect(
      (
        await t.app.inject({
          method: 'DELETE',
          url: `/api/statuses/${cancelled.id}`,
          headers: boss,
        })
      ).statusCode,
    ).toBe(409);
    const renamed = await patch(t, boss, cancelled.id, { name: 'Отказ', color: 'red' });
    expect(renamed.json()).toMatchObject({ name: 'Отказ', color: 'red', system: true });
  });

  it('использованный статус – только в архив; архивный не назначить этапу', async () => {
    const { t, boss } = await setup();
    const status = (await create(t, boss, { name: 'Ждём оплату', color: 'yellow' })).json();
    await createStage(t, boss, { name: 'Счёт', defaultStatusId: status.id });
    const remove = await t.app.inject({
      method: 'DELETE',
      url: `/api/statuses/${status.id}`,
      headers: boss,
    });
    expect(remove.statusCode).toBe(409);
    const archived = await patch(t, boss, status.id, { archived: true });
    expect(archived.json()).toMatchObject({ archived: true, usage: 1 });
    expect((await patch(t, boss, status.id, { name: 'Ждём' })).statusCode).toBe(409);
    const stage = await createStage(t, boss, { name: 'Оплата', defaultStatusId: status.id });
    expect(stage.json().fields.defaultStatusId).toBe('Статус «Ждём оплату» в архиве');

    const unused = (await create(t, boss, { name: 'Лишний', color: 'gray' })).json();
    expect(
      (await t.app.inject({ method: 'DELETE', url: `/api/statuses/${unused.id}`, headers: boss }))
        .statusCode,
    ).toBe(204);
    const events = (await t.app.inject({ url: '/api/events?group=status', headers: boss })).json();
    expect(events.items.map((event: { action: string }) => event.action)).toEqual([
      'status.deleted',
      'status.created',
      'status.archived',
      'status.created',
    ]);
  });
});
