import { type Currency, plural } from '@webmotiv/shared';
import { Archive, ArchiveRestore, Pencil, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { isApiError } from '../../api/client.ts';
import {
  useCreateCurrency,
  useCurrencies,
  useDeleteCurrency,
  useUpdateCurrency,
} from '../../api/currencies.ts';
import { Button } from '../../components/button.tsx';
import { ConfirmDialog, Dialog } from '../../components/dialog.tsx';
import { TextInput } from '../../components/input.tsx';
import { Page } from '../../components/page.tsx';
import { Segmented } from '../../components/segmented.tsx';
import { EmptyState, LoadError, Loading } from '../../components/status.tsx';
import { CARD, cx, Field, Notice } from '../../components/ui.tsx';

type View = 'active' | 'archived';

/** Валюты финансовых записей заказа. */
export function CurrenciesPage() {
  const currencies = useCurrencies();
  const [view, setView] = useState<View>('active');
  const [editing, setEditing] = useState<Currency | 'new' | null>(null);
  const archivedCount = currencies.data?.filter((item) => item.archived).length ?? 0;
  const rows = currencies.data?.filter((item) => item.archived === (view === 'archived')) ?? [];

  return (
    <Page
      title="Валюты"
      description="В чём записывают оплаты и отгрузки"
      actions={
        <>
          <Segmented
            label="Какие валюты показать"
            value={view}
            onChange={setView}
            segments={[
              { value: 'active', label: 'Активные' },
              { value: 'archived', label: 'Архив', count: archivedCount },
            ]}
          />
          <Button variant="primary" rounded="xl" icon={Plus} onClick={() => setEditing('new')}>
            Добавить валюту
          </Button>
        </>
      }
    >
      {currencies.isPending && <Loading />}
      {currencies.isError && (
        <LoadError error={currencies.error} onRetry={() => void currencies.refetch()} />
      )}
      {currencies.data && rows.length === 0 && (
        <EmptyState title={view === 'archived' ? 'Архив пуст' : 'Валют пока нет'} />
      )}
      {rows.length > 0 && (
        <ul className={cx(CARD, 'flex flex-col pl-2')}>
          {rows.map((currency, index) => (
            <CurrencyRow
              key={currency.id}
              currency={currency}
              divider={index > 0}
              onEdit={() => setEditing(currency)}
            />
          ))}
        </ul>
      )}
      {editing && (
        <CurrencyDialog
          currency={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Page>
  );
}

function CurrencyRow({
  currency,
  divider,
  onEdit,
}: {
  currency: Currency;
  divider: boolean;
  onEdit: () => void;
}) {
  const update = useUpdateCurrency(currency.id);
  const remove = useDeleteCurrency(currency.id);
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
        <span className="tabular w-12 shrink-0 text-sm font-semibold text-fg">{currency.code}</span>
        <span className="min-w-0 flex-1 truncate text-sm text-fg">{currency.name}</span>
        <span className="hidden text-[13px] text-subtle sm:block">
          {currency.usage > 0
            ? `${currency.usage} ${plural(currency.usage, ['запись', 'записи', 'записей'])}`
            : 'Не используется'}
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          {!currency.archived && (
            <Button
              variant="ghost"
              icon={Pencil}
              aria-label={`Изменить валюту ${currency.code}`}
              title="Изменить"
              onClick={onEdit}
            />
          )}
          <Button
            variant="ghost"
            icon={currency.archived ? ArchiveRestore : Archive}
            aria-label={`${currency.archived ? 'Восстановить' : 'В архив'}: ${currency.code}`}
            title={currency.archived ? 'Восстановить' : 'В архив'}
            disabled={update.isPending}
            onClick={() => update.mutate({ archived: !currency.archived })}
          />
          {currency.usage === 0 && (
            <Button
              variant="danger-ghost"
              icon={Trash2}
              aria-label={`Удалить валюту ${currency.code}`}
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
        title={`Удалить валюту ${currency.code}?`}
        confirmLabel="Удалить"
        tone="danger"
        pending={remove.isPending}
        error={remove.error?.message}
      />
    </li>
  );
}

function CurrencyDialog({ currency, onClose }: { currency: Currency | null; onClose: () => void }) {
  const create = useCreateCurrency();
  const update = useUpdateCurrency(currency?.id ?? 0);
  const mutation = currency ? update : create;
  const [code, setCode] = useState(currency?.code ?? '');
  const [name, setName] = useState(currency?.name ?? '');
  const errors = isApiError(mutation.error, 422) ? mutation.error.fields : {};

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (mutation.isPending) return;
    if (currency) update.mutate({ name }, { onSuccess: onClose });
    else create.mutate({ code, name }, { onSuccess: onClose });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={currency ? `Валюта ${currency.code}` : 'Новая валюта'}
      actions={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            type="submit"
            form="currency-form"
            disabled={mutation.isPending}
          >
            {currency ? 'Сохранить' : 'Добавить'}
          </Button>
        </>
      }
    >
      <form id="currency-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        {!currency && (
          <Field label="Код" error={errors.code}>
            {({ id, describedBy, invalid }) => (
              <TextInput
                id={id}
                value={code}
                maxLength={3}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                autoFocus
                aria-describedby={describedBy}
                aria-invalid={invalid}
              />
            )}
          </Field>
        )}
        <Field label="Название" error={errors.name}>
          {({ id, describedBy, invalid }) => (
            <TextInput
              id={id}
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoFocus={Boolean(currency)}
              aria-describedby={describedBy}
              aria-invalid={invalid}
            />
          )}
        </Field>
        {mutation.isError && !isApiError(mutation.error, 422) && (
          <Notice tone="error">{mutation.error.message}</Notice>
        )}
      </form>
    </Dialog>
  );
}
