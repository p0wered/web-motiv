import { randomUUID } from 'node:crypto';
import { linearScheme, type StageField, type TemplateStageInput } from '@webmotiv/shared';
import type { TestApp } from './test-app.ts';

export const textField = (label: string, required = false): StageField => ({
  id: randomUUID(),
  type: 'text',
  label,
  required,
  hint: '',
});

/** id роли по названию — через API. */
export async function roleId(t: TestApp, headers: Record<string, string>, name: string) {
  const roles = (await t.app.inject({ url: '/api/roles', headers })).json();
  return roles.find((role: { name: string }) => role.name === name).id as number;
}

/**
 * Этап через API; возвращает ответ целиком. Исполнитель — роль `roleName`, сотрудники
 * `userIds`; без них — ответственный по заказу.
 */
export async function createStage(
  t: TestApp,
  headers: Record<string, string>,
  input: {
    name: string;
    fields?: StageField[];
    roleName?: string;
    userIds?: number[];
    defaultStatusId?: number | null;
  },
) {
  const roleIds = input.roleName ? [await roleId(t, headers, input.roleName)] : [];
  const userIds = input.userIds ?? [];
  return t.app.inject({
    method: 'POST',
    url: '/api/stages',
    headers,
    payload: {
      name: input.name,
      executors: {
        responsible: roleIds.length === 0 && userIds.length === 0,
        roleIds,
        userIds,
      },
      defaultStatusId: input.defaultStatusId ?? null,
      fields: input.fields ?? [],
    },
  });
}

/** Схема через API: список id — линейная, иначе — этапы с переходами как есть. */
export async function createTemplate(
  t: TestApp,
  headers: Record<string, string>,
  name: string,
  stages: number[] | TemplateStageInput[],
) {
  const payload = stages.every((stage) => typeof stage === 'number')
    ? linearScheme(stages).map(({ id, next, toArchive }) => ({
        stageId: id,
        next: [...next],
        toArchive,
      }))
    : stages;
  return t.app.inject({
    method: 'POST',
    url: '/api/templates',
    headers,
    payload: { name, stages: payload },
  });
}
