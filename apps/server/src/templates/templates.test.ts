import { describe, expect, it } from 'vitest';
import { createStage, createTemplate } from '../test-support/catalog.ts';
import { addUser, createTestApp, loginAs, type TestApp } from '../test-support/test-app.ts';

async function setup() {
  const t = await createTestApp();
  await addUser(t, { login: 'boss', roles: ['Руководитель'] });
  const boss = await loginAs(t, 'boss');
  const stageId = async (name: string): Promise<number> =>
    (await createStage(t, boss, { name })).json().id;
  const ids = {
    priem: await stageId('Приём'),
    schet: await stageId('Счёт'),
    oplata: await stageId('Оплата'),
    otgruzka: await stageId('Отгрузка'),
  };
  return { t, boss, ids };
}

const names = (template: { stages: { name: string }[] }) => template.stages.map((s) => s.name);

async function patch(t: TestApp, headers: Record<string, string>, id: number, payload: object) {
  return t.app.inject({ method: 'PATCH', url: `/api/templates/${id}`, headers, payload });
}

describe('схемы', () => {
  it('создание: этапы в заданном порядке, по умолчанию — друг за другом', async () => {
    const { t, boss, ids } = await setup();
    const response = await createTemplate(t, boss, 'Под поставку', [
      ids.priem,
      ids.oplata,
      ids.schet,
    ]);
    expect(response.statusCode).toBe(201);
    expect(names(response.json())).toEqual(['Приём', 'Оплата', 'Счёт']);
    expect(
      response
        .json()
        .stages.map((s: { next: number[]; toArchive: boolean }) => [s.next, s.toArchive]),
    ).toEqual([
      [[ids.oplata], false],
      [[ids.schet], false],
      [[], true],
    ]);
  });

  it('ветвление: с этапа можно на несколько, ветки сходятся', async () => {
    const { t, boss, ids } = await setup();
    const response = await createTemplate(t, boss, 'С развилкой', [
      { stageId: ids.priem, next: [ids.schet], toArchive: false },
      { stageId: ids.schet, next: [ids.oplata, ids.otgruzka], toArchive: true },
      { stageId: ids.oplata, next: [ids.otgruzka], toArchive: false },
      { stageId: ids.otgruzka, next: [], toArchive: true },
    ]);
    expect(response.statusCode).toBe(201);
    expect(response.json().stages[1]).toMatchObject({
      name: 'Счёт',
      next: [ids.oplata, ids.otgruzka],
      toArchive: true,
    });
  });

  it('схема без выхода или с недостижимым этапом — ошибка формы', async () => {
    const { t, boss, ids } = await setup();
    const unreachable = await createTemplate(t, boss, 'Обрыв', [
      { stageId: ids.priem, next: [], toArchive: true },
      { stageId: ids.schet, next: [], toArchive: true },
    ]);
    expect(unreachable.json().fields.stages).toBe('До этапа «Счёт» не дойти от первого');
    const loop = await createTemplate(t, boss, 'Петля', [
      { stageId: ids.priem, next: [ids.schet], toArchive: false },
      { stageId: ids.schet, next: [ids.priem], toArchive: false },
    ]);
    expect(loop.json().fields.stages).toBe('С этапа «Приём» заказ не дойдёт до архива');
    const alien = await createTemplate(t, boss, 'Чужой', [
      { stageId: ids.priem, next: [ids.otgruzka], toArchive: true },
    ]);
    expect(alien.json().fields.stages).toBe('«Приём» ведёт на этап не из этой схемы');
  });

  it('без этапов и с повтором этапа — ошибка формы', async () => {
    const { t, boss, ids } = await setup();
    expect((await createTemplate(t, boss, 'Пустой', [])).json().fields.stages).toBe(
      'Добавьте хотя бы один этап',
    );
    expect((await createTemplate(t, boss, 'Двойной', [ids.priem, ids.priem])).statusCode).toBe(422);
  });

  it('перестановка этапов пишется в журнал', async () => {
    const { t, boss, ids } = await setup();
    const template = (await createTemplate(t, boss, 'Со склада', [ids.priem, ids.schet])).json();
    const updated = await patch(t, boss, template.id, {
      stages: [
        { stageId: ids.schet, next: [ids.priem], toArchive: false },
        { stageId: ids.priem, next: [ids.otgruzka], toArchive: false },
        { stageId: ids.otgruzka, next: [], toArchive: true },
      ],
    });
    expect(names(updated.json())).toEqual(['Счёт', 'Приём', 'Отгрузка']);
    const events = (
      await t.app.inject({ url: '/api/events?group=template', headers: boss })
    ).json();
    expect(events.items[0]).toMatchObject({
      action: 'template.updated',
      payload: {
        changes: {
          stages: {
            to: ['Счёт', 'Приём', 'Отгрузка'],
            scheme: ['Счёт → Приём', 'Приём → Отгрузка', 'Отгрузка → архив'],
          },
        },
      },
    });
  });

  it('архивный этап в схему не добавить', async () => {
    const { t, boss, ids } = await setup();
    await t.app.inject({
      method: 'PATCH',
      url: `/api/stages/${ids.otgruzka}`,
      headers: boss,
      payload: { archived: true },
    });
    const response = await createTemplate(t, boss, 'Заказ', [ids.priem, ids.otgruzka]);
    expect(response.json().fields.stages).toBe('Этап «Отгрузка» в архиве');
  });

  it('архивную схему не восстановить, пока её этапы в архиве', async () => {
    const { t, boss, ids } = await setup();
    const template = (await createTemplate(t, boss, 'Заказ', [ids.priem, ids.schet])).json();
    await patch(t, boss, template.id, { archived: true });
    // Схема в архиве — этап можно архивировать.
    const stageArchived = await t.app.inject({
      method: 'PATCH',
      url: `/api/stages/${ids.schet}`,
      headers: boss,
      payload: { archived: true },
    });
    expect(stageArchived.statusCode).toBe(200);
    const restore = await patch(t, boss, template.id, { archived: false });
    expect(restore.statusCode).toBe(409);
    expect(restore.json().error).toMatch(/«Счёт»/);
  });

  it('удаление схемы оставляет этапы в библиотеке', async () => {
    const { t, boss, ids } = await setup();
    const template = (await createTemplate(t, boss, 'Заказ', [ids.priem])).json();
    const response = await t.app.inject({
      method: 'DELETE',
      url: `/api/templates/${template.id}`,
      headers: boss,
    });
    expect(response.statusCode).toBe(204);
    const stage = (await t.app.inject({ url: `/api/stages/${ids.priem}`, headers: boss })).json();
    expect(stage.templates).toEqual([]);
  });
});
