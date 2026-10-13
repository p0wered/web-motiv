import type { ExecutorsView, StageExecutors } from '@webmotiv/shared';
import { useDirectory } from '../../api/orders.ts';
import { useRoles } from '../../api/roles.ts';
import { Checkbox, CHECKLIST } from '../../components/checkbox.tsx';
import { LoadError, Loading } from '../../components/status.tsx';
import { shortName } from '../../lib/format.ts';

interface ExecutorPickerProps {
  value: StageExecutors;
  onChange: (value: StageExecutors) => void;
  error?: string | undefined;
}

const toggle = (ids: number[], id: number, on: boolean) =>
  on ? [...ids, id] : ids.filter((item) => item !== id);

/**
 * Кто работает на этапе (REWORK.md §4.5): ответственный по заказу, сотрудники с ролями и
 * конкретные сотрудники — в любом сочетании.
 */
export function ExecutorPicker({ value, onChange, error }: ExecutorPickerProps) {
  const roles = useRoles();
  const users = useDirectory();
  const query = roles.isPending || users.isPending ? null : (roles.error ?? users.error);

  return (
    <div className="flex flex-col gap-4">
      <div className={CHECKLIST}>
        <Checkbox
          checked={value.responsible}
          onChange={(responsible) => onChange({ ...value, responsible })}
          label="Ответственный по заказу"
          description="Тот, кто ведёт заказ, — обычно первый и последний этапы"
        />
      </div>
      {(roles.isPending || users.isPending) && <Loading />}
      {query && (
        <LoadError
          error={query}
          onRetry={() => {
            void roles.refetch();
            void users.refetch();
          }}
        />
      )}
      {roles.data && roles.data.length > 0 && (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 px-1 text-[13px] text-subtle">Роли</legend>
          <div className={CHECKLIST}>
            {roles.data.map((role) => (
              <Checkbox
                key={role.id}
                checked={value.roleIds.includes(role.id)}
                onChange={(on) =>
                  onChange({ ...value, roleIds: toggle(value.roleIds, role.id, on) })
                }
                label={role.name}
              />
            ))}
          </div>
        </fieldset>
      )}
      {users.data && (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 px-1 text-[13px] text-subtle">Сотрудники</legend>
          <div className={CHECKLIST}>
            {users.data
              .filter((user) => user.isActive || value.userIds.includes(user.id))
              .map((user) => (
                <Checkbox
                  key={user.id}
                  checked={value.userIds.includes(user.id)}
                  onChange={(on) =>
                    onChange({ ...value, userIds: toggle(value.userIds, user.id, on) })
                  }
                  label={user.fullName}
                  description={user.isActive ? undefined : 'Заблокирован'}
                />
              ))}
          </div>
        </fieldset>
      )}
      {error && <p className="px-1 text-[13px] text-danger">{error}</p>}
    </div>
  );
}

/** Исполнители из ответа сервера — в форму. */
export const executorsValue = (view: ExecutorsView): StageExecutors => ({
  responsible: view.responsible,
  roleIds: view.roles.map((role) => role.id),
  userIds: view.users.map((user) => user.id),
});

/** Подпись исполнителей для списков: «Ответственный, Бухгалтер, Петрова А. С.». */
export function executorsLabel(view: ExecutorsView): string {
  return (
    [
      ...(view.responsible ? ['Ответственный'] : []),
      ...view.roles.map((role) => role.name),
      ...view.users.map((user) => shortName(user.fullName)),
    ].join(', ') || 'Никто'
  );
}
