import {
  FILE_ACCEPT,
  FINANCE_KIND_LABELS,
  type FinanceEntry,
  type FinanceKind,
  type Order,
  type OrderFile,
} from '@webmotiv/shared';
import { ChevronDown, Paperclip, Plus, Trash2, X } from 'lucide-react';
import { type FormEvent, useId, useRef, useState } from 'react';
import { isApiError } from '../../api/client.ts';
import { useCurrencies } from '../../api/currencies.ts';
import {
  useAddFinance,
  useDeleteFile,
  useDeleteFinance,
  useUpdateFinance,
  useUploadFinanceFile,
} from '../../api/orders.ts';
import { Button } from '../../components/button.tsx';
import { ConfirmDialog, Dialog } from '../../components/dialog.tsx';
import { TextInput } from '../../components/input.tsx';
import { Reveal } from '../../components/reveal.tsx';
import { Section } from '../../components/section.tsx';
import { DatePicker } from '../../components/date-picker.tsx';
import { Segmented } from '../../components/segmented.tsx';
import { Select } from '../../components/select.tsx';
import { TextArea } from '../../components/textarea.tsx';
import { cx, Field, Notice } from '../../components/ui.tsx';
import { formatMoney, parseAmount } from '../../lib/format.ts';
import { FilePreview } from './file-preview.tsx';

const KINDS: { value: FinanceKind; label: string }[] = [
  { value: 'payment', label: FINANCE_KIND_LABELS.payment },
  { value: 'shipment', label: FINANCE_KIND_LABELS.shipment },
];

/** «13.10.2026» – коротко, чтобы строка записи не переносилась. */
const shortDate = (value: string) => value.split('-').reverse().join('.');

const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

/**
 * Финансы заказа (REWORK.md §4.8): оплаты и отгрузки с документами, итоги по валютам. С этапами
 * не связаны – вносит и правит сотрудник с правом при любом положении заказа.
 */
export function FinanceSection({ order }: { order: Order }) {
  const { finance } = order;
  const [editing, setEditing] = useState<FinanceEntry | 'new' | null>(null);
  const [preview, setPreview] = useState<OrderFile | null>(null);
  const [entriesOpen, setEntriesOpen] = useState(false);
  const entriesId = useId();
  const subNumber = (id: number | null) =>
    order.subOrders.length > 1 ? order.subOrders.find((sub) => sub.id === id)?.number : undefined;

  return (
    <Section
      title="Финансы"
      aside={
        finance.canEdit && (
          <Button variant="text" icon={Plus} onClick={() => setEditing('new')}>
            Добавить
          </Button>
        )
      }
    >
      {finance.entries.length === 0 ? (
        <p className="text-[13px] text-subtle">Оплат и отгрузок пока нет.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {finance.totals.map((total) => (
            <dl
              key={total.currency.id}
              className="flex flex-col gap-1 rounded-lg bg-sunken px-3 py-2"
            >
              <Total label="Оплачено" value={formatMoney(total.paid, total.currency.code)} />
              <Total label="Отгружено" value={formatMoney(total.shipped, total.currency.code)} />
              <Total
                label="Баланс"
                value={formatMoney(total.balance, total.currency.code)}
                title="Оплачено минус отгружено: больше нуля – аванс покупателя, меньше – его долг"
                tone={total.balance < 0 ? 'danger' : total.balance > 0 ? 'success' : undefined}
              />
            </dl>
          ))}
          {/* Записи свёрнуты: обычно хватает итогов, история – по кнопке. */}
          {/* -mb-2 – у свёрнутого списка кнопка отстоит от края карточки на те же 8px, что и от
              итогов; у раскрытого pb-2 внутри Reveal возвращает обычный отступ карточки. */}
          <div className="-mb-2 flex flex-col">
            <Button
              variant="text"
              aria-expanded={entriesOpen}
              aria-controls={entriesId}
              onClick={() => setEntriesOpen(!entriesOpen)}
              // Серая: второстепенное действие. «!» – cx не сливает классы, цвет варианта иначе
              // мог бы перебить этот.
              className="self-center text-[13px] text-subtle! hover:text-fg!"
            >
              Оплаты и отгрузки
              <ChevronDown
                aria-hidden
                size={14}
                strokeWidth={1.75}
                className={cx('transition-transform', entriesOpen && 'rotate-180')}
              />
            </Button>
            <Reveal open={entriesOpen}>
              {/* Отступ – внутри Reveal: у свёрнутого блока он сжимается вместе с ним. */}
              <div className="py-2">
                <ul id={entriesId} className="flex flex-col rounded-lg bg-sunken px-3 py-1">
                  {finance.entries.map((entry, index) => (
                    <li
                      key={entry.id}
                      className={cx(
                        'relative py-2',
                        index > 0 &&
                          'before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-line',
                      )}
                    >
                      <EntryRow
                        entry={entry}
                        sub={subNumber(entry.subOrderId)}
                        onEdit={finance.canEdit ? () => setEditing(entry) : undefined}
                        onPreview={setPreview}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            </Reveal>
          </div>
        </div>
      )}
      {editing && (
        <EntryDialog
          order={order}
          entry={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onPreview={setPreview}
        />
      )}
      <FilePreview file={preview} onClose={() => setPreview(null)} />
    </Section>
  );
}

function Total({
  label,
  value,
  title,
  tone,
}: {
  label: string;
  value: string;
  title?: string;
  tone?: 'success' | 'danger' | undefined;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3" title={title}>
      <dt className="text-[13px] text-subtle">{label}</dt>
      <dd
        className={cx(
          'tabular truncate text-sm font-medium',
          tone === 'success' ? 'text-success' : tone === 'danger' ? 'text-danger' : 'text-fg',
        )}
      >
        {value}
      </dd>
    </div>
  );
}

function EntryRow({
  entry,
  sub,
  onEdit,
  onPreview,
}: {
  entry: FinanceEntry;
  sub: string | undefined;
  onEdit: (() => void) | undefined;
  onPreview: (file: OrderFile) => void;
}) {
  const latest = entry.files.filter(
    (file) =>
      !entry.files.some(
        (other) => other.documentId === file.documentId && other.version > file.version,
      ),
  );
  const heading = (
    <>
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-sm text-fg">
          {FINANCE_KIND_LABELS[entry.kind]}
          <span className="tabular text-[13px] text-subtle"> · {shortDate(entry.date)}</span>
        </span>
        <span
          className={cx(
            'tabular shrink-0 text-sm font-medium',
            entry.kind === 'payment' ? 'text-success' : 'text-fg',
          )}
        >
          {entry.kind === 'payment' ? '+' : '−'}
          {formatMoney(entry.amount, entry.currency.code)}
        </span>
      </span>
      {(entry.comment || sub) && (
        <span className="block truncate text-xs text-subtle">
          {[sub, entry.comment].filter(Boolean).join(' · ')}
        </span>
      )}
    </>
  );
  return (
    <div className="flex flex-col gap-1">
      {onEdit ? (
        <button
          type="button"
          onClick={onEdit}
          title="Изменить запись"
          className="-mx-1.5 cursor-pointer rounded-lg px-1.5 py-0.5 text-left transition-colors hover:bg-row-hover"
        >
          {heading}
        </button>
      ) : (
        <div>{heading}</div>
      )}
      {latest.map((file) => (
        <button
          key={file.id}
          type="button"
          onClick={() => onPreview(file)}
          className="flex max-w-full cursor-pointer items-center gap-1.5 text-left text-xs text-muted hover:text-accent"
        >
          <Paperclip aria-hidden size={12} strokeWidth={1.75} className="shrink-0" />
          <span className="truncate">{file.name}</span>
        </button>
      ))}
    </div>
  );
}

function EntryDialog({
  order,
  entry,
  onClose,
  onPreview,
}: {
  order: Order;
  entry: FinanceEntry | null;
  onClose: () => void;
  onPreview: (file: OrderFile) => void;
}) {
  const currencies = useCurrencies();
  const add = useAddFinance(order.id);
  const update = useUpdateFinance(entry?.id ?? 0);
  const remove = useDeleteFinance(entry?.id ?? 0);
  const upload = useUploadFinanceFile(entry?.id ?? 0);
  const removeFile = useDeleteFile();
  const mutation = entry ? update : add;
  const inputRef = useRef<HTMLInputElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [form, setForm] = useState({
    kind: entry?.kind ?? ('payment' as FinanceKind),
    amount: entry ? String(entry.amount).replace('.', ',') : '',
    currencyId: String(entry?.currency.id ?? ''),
    date: entry?.date ?? today(),
    subOrderId: entry?.subOrderId ? String(entry.subOrderId) : '',
    comment: entry?.comment ?? '',
  });
  const [amountError, setAmountError] = useState<string | null>(null);
  const errors = isApiError(mutation.error, 422) ? mutation.error.fields : {};
  const activeCurrencies = (currencies.data ?? []).filter(
    (currency) => !currency.archived || String(currency.id) === form.currencyId,
  );
  const currencyId = form.currencyId || String(activeCurrencies[0]?.id ?? '');
  // Свежая версия записи – после загрузки файла версия у неё та же, но список файлов новый.
  const current = order.finance.entries.find((item) => item.id === entry?.id) ?? entry;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (mutation.isPending) return;
    const amount = parseAmount(form.amount);
    setAmountError(amount === null ? 'Укажите сумму' : null);
    if (amount === null) return;
    const body = {
      kind: form.kind,
      amount,
      currencyId: Number(currencyId),
      date: form.date,
      comment: form.comment,
      subOrderId: form.subOrderId ? Number(form.subOrderId) : null,
    };
    if (entry)
      update.mutate(
        { ...body, version: current?.version ?? entry.version },
        { onSuccess: onClose },
      );
    else add.mutate(body, { onSuccess: onClose });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={entry ? 'Запись' : 'Новая запись'}
      actions={
        <>
          {entry && (
            <Button
              variant="danger-ghost"
              icon={Trash2}
              className="mr-auto"
              onClick={() => setConfirmDelete(true)}
            >
              Удалить
            </Button>
          )}
          <Button variant="primary" type="submit" form="finance-form" disabled={mutation.isPending}>
            {entry ? 'Сохранить' : 'Добавить'}
          </Button>
          <Button onClick={onClose}>Отмена</Button>
        </>
      }
    >
      <form id="finance-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Segmented
          onCard
          fullWidth
          label="Вид записи"
          value={form.kind}
          onChange={(kind) => setForm({ ...form, kind })}
          segments={KINDS}
        />
        <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
          <Field label="Сумма" error={amountError ?? errors.amount}>
            {({ id, describedBy, invalid }) => (
              <TextInput
                id={id}
                inputMode="decimal"
                value={form.amount}
                onChange={(event) => setForm({ ...form, amount: event.target.value })}
                data-autofocus
                aria-describedby={describedBy}
                aria-invalid={invalid}
              />
            )}
          </Field>
          <Field label="Валюта" error={errors.currencyId}>
            {({ id, describedBy, invalid }) => (
              <Select
                id={id}
                value={currencyId}
                options={activeCurrencies.map((currency) => ({
                  value: String(currency.id),
                  label: currency.code,
                }))}
                onChange={(value) => setForm({ ...form, currencyId: value })}
                aria-describedby={describedBy}
                aria-invalid={invalid}
              />
            )}
          </Field>
        </div>
        <Field label="Дата" error={errors.date}>
          {({ id, describedBy, invalid }) => (
            <DatePicker
              id={id}
              value={form.date}
              onChange={(date) => setForm({ ...form, date })}
              aria-describedby={describedBy}
              aria-invalid={invalid}
            />
          )}
        </Field>
        {order.subOrders.length > 1 && (
          <Field label="Подзаказ" error={errors.subOrderId}>
            {({ id }) => (
              <Select
                id={id}
                value={form.subOrderId}
                options={[
                  { value: '', label: 'Весь заказ' },
                  ...order.subOrders.map((sub) => ({ value: String(sub.id), label: sub.number })),
                ]}
                onChange={(value) => setForm({ ...form, subOrderId: value })}
              />
            )}
          </Field>
        )}
        <Field label="Комментарий">
          {({ id }) => (
            <TextArea
              id={id}
              value={form.comment}
              onChange={(event) => setForm({ ...form, comment: event.target.value })}
            />
          )}
        </Field>
        {current && (
          <div className="flex flex-col gap-1.5">
            <p className="px-1 text-[13px] text-subtle">Документы</p>
            {current.files.map((file) => (
              <div
                key={file.id}
                className="flex items-center gap-2 rounded-lg bg-sunken py-1 pr-1 pl-2.5"
              >
                <Paperclip
                  aria-hidden
                  size={14}
                  strokeWidth={1.75}
                  className="shrink-0 text-subtle"
                />
                <button
                  type="button"
                  onClick={() => onPreview(file)}
                  className="min-w-0 flex-1 cursor-pointer truncate text-left text-sm hover:text-accent"
                >
                  {file.name}
                </button>
                <Button
                  variant="danger-ghost"
                  icon={X}
                  aria-label={`Удалить «${file.name}»`}
                  title="Удалить"
                  disabled={removeFile.isPending}
                  onClick={() => removeFile.mutate(file.id)}
                />
              </div>
            ))}
            <input
              ref={inputRef}
              type="file"
              accept={FILE_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) upload.mutate(file);
                event.target.value = '';
              }}
            />
            <div>
              <Button
                variant="ghost"
                icon={Paperclip}
                disabled={upload.isPending}
                onClick={() => inputRef.current?.click()}
              >
                {upload.isPending ? 'Загрузка…' : 'Прикрепить файл'}
              </Button>
            </div>
            {upload.isError && <Notice tone="error">{upload.error.message}</Notice>}
            {removeFile.isError && <Notice tone="error">{removeFile.error.message}</Notice>}
          </div>
        )}
        {mutation.isError && !isApiError(mutation.error, 422) && (
          <Notice tone="error">{mutation.error.message}</Notice>
        )}
      </form>
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => remove.mutate(undefined, { onSuccess: onClose })}
        title="Удалить запись?"
        description="Вместе с её документами. Отменить нельзя."
        confirmLabel="Удалить"
        tone="danger"
        pending={remove.isPending}
        error={remove.error?.message}
      />
    </Dialog>
  );
}
