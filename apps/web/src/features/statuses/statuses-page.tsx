import {
  type CustomColor,
  isPaletteColor,
  plural,
  type Status,
  STATUS_COLOR_LABELS,
  STATUS_COLORS,
  type StatusColor,
} from '@webmotiv/shared';
import { Archive, ArchiveRestore, Pencil, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { isApiError } from '../../api/client.ts';
import {
  useCreateStatus,
  useDeleteStatus,
  useStatuses,
  useUpdateStatus,
} from '../../api/statuses.ts';
import { Button } from '../../components/button.tsx';
import { ConfirmDialog, Dialog } from '../../components/dialog.tsx';
import { TextInput } from '../../components/input.tsx';
import { Page } from '../../components/page.tsx';
import { Segmented } from '../../components/segmented.tsx';
import { EmptyState, LoadError, Loading } from '../../components/status.tsx';
import { CARD, cx, Field, Notice } from '../../components/ui.tsx';
import { StatusBadge } from './status-badge.tsx';
import { statusColorProps } from './status-color.ts';

type View = 'active' | 'archived';

/** Справочник статусов подзаказов: название и цвет метки. */
export function StatusesPage() {
  const statuses = useStatuses();
  const [view, setView] = useState<View>('active');
  const [editing, setEditing] = useState<Status | 'new' | null>(null);
  const archivedCount = statuses.data?.filter((status) => status.archived).length ?? 0;
  const rows = statuses.data?.filter((status) => status.archived === (view === 'archived')) ?? [];

  return (
    <Page
      title="Статусы"
      description="Метки подзаказов: видны в списке заказов и в карточке"
      actions={
        <>
          <Segmented
            label="Какие статусы показать"
            value={view}
            onChange={setView}
            segments={[
              { value: 'active', label: 'Активные' },
              { value: 'archived', label: 'Архив', count: archivedCount },
            ]}
          />
          <Button variant="primary" rounded="xl" icon={Plus} onClick={() => setEditing('new')}>
            Добавить статус
          </Button>
        </>
      }
    >
      {statuses.isPending && <Loading />}
      {statuses.isError && (
        <LoadError error={statuses.error} onRetry={() => void statuses.refetch()} />
      )}
      {statuses.data && rows.length === 0 && (
        <EmptyState title={view === 'archived' ? 'Архив пуст' : 'Статусов пока нет'} />
      )}
      {rows.length > 0 && (
        <ul className={cx(CARD, 'flex flex-col pl-1')}>
          {rows.map((status, index) => (
            <StatusRow
              key={status.id}
              status={status}
              divider={index > 0}
              onEdit={() => setEditing(status)}
            />
          ))}
        </ul>
      )}
      {editing && (
        <StatusDialog
          status={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Page>
  );
}

function StatusRow({
  status,
  divider,
  onEdit,
}: {
  status: Status;
  divider: boolean;
  onEdit: () => void;
}) {
  const update = useUpdateStatus(status.id);
  const remove = useDeleteStatus(status.id);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const error = update.error?.message ?? (confirmDelete ? undefined : remove.error?.message);

  return (
    <li
      className={cx(
        'relative flex flex-col gap-1.5 px-2.5 py-2.5',
        divider && 'before:absolute before:inset-x-2.5 before:top-0 before:h-px before:bg-line',
      )}
    >
      <div className="flex min-h-8 items-center gap-3">
        <span className="min-w-0 flex-1">
          <StatusBadge status={status} />
        </span>
        <span className="hidden text-[13px] text-subtle sm:block">
          {status.system
            ? 'Ставится при отмене'
            : status.usage > 0
              ? `Используется: ${status.usage} ${plural(status.usage, ['раз', 'раза', 'раз'])}`
              : 'Не используется'}
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          {!status.archived && (
            <Button
              variant="ghost"
              icon={Pencil}
              aria-label={`Изменить статус «${status.name}»`}
              title="Изменить"
              onClick={onEdit}
            />
          )}
          {!status.system && (
            <Button
              variant="ghost"
              icon={status.archived ? ArchiveRestore : Archive}
              aria-label={`${status.archived ? 'Восстановить' : 'В архив'}: «${status.name}»`}
              title={status.archived ? 'Восстановить' : 'В архив'}
              disabled={update.isPending}
              onClick={() => update.mutate({ archived: !status.archived })}
            />
          )}
          {!status.system && status.usage === 0 && (
            <Button
              variant="danger-ghost"
              icon={Trash2}
              aria-label={`Удалить статус «${status.name}»`}
              title="Удалить"
              onClick={() => setConfirmDelete(true)}
            />
          )}
        </div>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => {
          remove.reset();
          setConfirmDelete(false);
        }}
        onConfirm={() => remove.mutate(undefined, { onSuccess: () => setConfirmDelete(false) })}
        title={`Удалить статус «${status.name}»?`}
        confirmLabel="Удалить"
        tone="danger"
        pending={remove.isPending}
        error={remove.error?.message}
      />
    </li>
  );
}

function StatusDialog({ status, onClose }: { status: Status | null; onClose: () => void }) {
  const create = useCreateStatus();
  const update = useUpdateStatus(status?.id ?? 0);
  const mutation = status ? update : create;
  const [name, setName] = useState(status?.name ?? '');
  const [color, setColor] = useState<StatusColor>(status?.color ?? 'blue');
  const errors = isApiError(mutation.error, 422) ? mutation.error.fields : {};

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (mutation.isPending) return;
    const body = { name, color };
    if (status) update.mutate(body, { onSuccess: onClose });
    else create.mutate(body, { onSuccess: onClose });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={status ? 'Статус' : 'Новый статус'}
      actions={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" type="submit" form="status-form" disabled={mutation.isPending}>
            {status ? 'Сохранить' : 'Добавить'}
          </Button>
        </>
      }
    >
      <form id="status-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Field label="Название" error={errors.name}>
          {({ id, describedBy, invalid }) => (
            <TextInput
              id={id}
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoFocus
              aria-describedby={describedBy}
              aria-invalid={invalid}
            />
          )}
        </Field>
        <div role="radiogroup" aria-label="Цвет" className="flex flex-wrap items-center gap-2.5">
          {STATUS_COLORS.map((item) => (
            <button
              key={item}
              type="button"
              role="radio"
              aria-checked={color === item}
              aria-label={STATUS_COLOR_LABELS[item]}
              title={STATUS_COLOR_LABELS[item]}
              {...statusColorProps(item)}
              onClick={() => setColor(item)}
              className={cx(
                SWATCH,
                'bg-(--st-dot)',
                color === item ? 'ring-2 ring-(--st-dot)' : 'hover:ring-2 hover:ring-(--st-dot)/40',
              )}
            />
          ))}
          <CustomSwatch value={isPaletteColor(color) ? null : color} onChange={setColor} />
        </div>
        {mutation.isError && !isApiError(mutation.error, 422) && (
          <Notice tone="error">{mutation.error.message}</Notice>
        )}
      </form>
    </Dialog>
  );
}

const SWATCH =
  'size-7 shrink-0 cursor-pointer rounded-full ring-offset-2 ring-offset-surface outline-none ' +
  'transition-shadow duration-100 focus-visible:ring-2 focus-visible:ring-accent';

const RAINBOW = 'conic-gradient(#f43f5e, #f59e0b, #84cc16, #14b8a6, #3b82f6, #a855f7, #f43f5e)';

/** Свой цвет: кружок-радуга открывает системный выбор цвета; выбранный – залит этим цветом. */
function CustomSwatch({
  value,
  onChange,
}: {
  value: CustomColor | null;
  onChange: (color: CustomColor) => void;
}) {
  const props = value ? statusColorProps(value) : null;
  return (
    <label
      title="Свой цвет"
      {...props}
      style={props?.style ?? { background: RAINBOW }}
      className={cx(
        SWATCH,
        'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent',
        value ? 'bg-(--st-dot) ring-2 ring-(--st-dot)' : 'hover:ring-2 hover:ring-line-strong',
      )}
    >
      <input
        type="color"
        aria-label="Свой цвет"
        value={value ?? '#3b82f6'}
        onChange={(event) => onChange(event.target.value.toLowerCase() as CustomColor)}
        className="sr-only"
      />
    </label>
  );
}
