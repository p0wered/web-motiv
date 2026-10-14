// Исполнители этапа (REWORK.md §4.5): ответственный по заказу, роли, конкретные сотрудники.
import type { ExecutorsView, RoleRef, StageExecutors, UserRef } from '@webmotiv/shared';
import { inArray, sql } from 'drizzle-orm';
import type { AppDb, Tx } from '../db/db.ts';
import { roles, users } from '../db/schema.ts';
import { fieldError } from '../http/errors.ts';

export interface Refs {
  roles: Map<number, RoleRef>;
  users: Map<number, UserRef>;
}

/** Роли и сотрудники по id – для подписей в ответах. */
export function loadRefs(db: Tx | AppDb): Refs {
  return {
    roles: new Map(
      db
        .select({ id: roles.id, name: roles.name })
        .from(roles)
        .all()
        .map((role) => [role.id, role]),
    ),
    users: new Map(
      db
        .select({ id: users.id, login: users.login, fullName: users.fullName })
        .from(users)
        .all()
        .map((user) => [user.id, user]),
    ),
  };
}

/** Исполнители с названиями ролей и ФИО; удалённые роли пропускаются. */
export function executorsView(executors: StageExecutors, refs: Refs): ExecutorsView {
  return {
    responsible: executors.responsible,
    roles: executors.roleIds.flatMap((id) => refs.roles.get(id) ?? []),
    users: executors.userIds.flatMap((id) => refs.users.get(id) ?? []),
  };
}

/** Все роли и сотрудники из списка существуют. */
export function assertExecutorsExist(tx: Tx, executors: StageExecutors): void {
  if (executors.roleIds.length > 0) {
    const found = tx
      .select({ id: roles.id })
      .from(roles)
      .where(inArray(roles.id, executors.roleIds))
      .all();
    if (found.length !== executors.roleIds.length) {
      throw fieldError('executors', 'Роль не найдена – возможно, её удалили');
    }
  }
  if (executors.userIds.length > 0) {
    const found = tx
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, executors.userIds))
      .all();
    if (found.length !== executors.userIds.length) {
      throw fieldError('executors', 'Сотрудник не найден');
    }
  }
}

/** Подпись исполнителей одной строкой – для журнала. */
export function executorsText(executors: StageExecutors, refs: Refs): string {
  const view = executorsView(executors, refs);
  return [
    ...(view.responsible ? ['ответственный по заказу'] : []),
    ...view.roles.map((role) => role.name),
    ...view.users.map((user) => user.fullName),
  ].join(', ');
}

/**
 * SQL-условие «колонка executors (JSON) называет сотрудника»: среди сотрудников или его ролей.
 * Ответственного по заказу проверяет вызывающий – он знает заказ.
 */
export function executorsMention(
  column: unknown,
  viewer: { id: number; roleIds: readonly number[] },
) {
  const byUser = sql`EXISTS (SELECT 1 FROM json_each(${column}, '$.userIds') WHERE value = ${viewer.id})`;
  if (viewer.roleIds.length === 0) return byUser;
  const roleList = sql.join(
    viewer.roleIds.map((id) => sql`${id}`),
    sql`, `,
  );
  return sql`(${byUser} OR EXISTS (SELECT 1 FROM json_each(${column}, '$.roleIds') WHERE value IN (${roleList})))`;
}
