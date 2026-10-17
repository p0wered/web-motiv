import type { DirectoryUser, Order, SubOrder } from '@webmotiv/shared';
import { type ReactNode, useState } from 'react';
import { isApiError } from '../../api/client.ts';
import { useCancelOrder, useUpdateOrder } from '../../api/orders.ts';
import { Button } from '../../components/button.tsx';
import { Dialog } from '../../components/dialog.tsx';
import { TextInput } from '../../components/input.tsx';
import { Section } from '../../components/section.tsx';
import { Select } from '../../components/select.tsx';
import { TextArea } from '../../components/textarea.tsx';
import { Field, Notice } from '../../components/ui.tsx';
import { formatDateTime, shortName } from '../../lib/format.ts';
import { SubOrderStateBadge } from './order-status.tsx';
import { StatusField } from './sub-order-dialogs.tsx';
import { subOrderKind } from './sub-order.ts';

export function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-subtle">{label}</dt>
      <dd className="text-sm break-words text-fg">{children}</dd>
    </div>
  );
}

/** Шапка заказа и статус выбранного подзаказа; действия – в меню над карточкой. */
export function OrderInfo({ order, sub }: { order: Order; sub: SubOrder }) {
  const several = order.subOrders.length > 1;
  const parent = order.subOrders.find((item) => item.id === sub.parentId);
  return (
    <Section title="Заказ">
      <dl className="flex flex-col gap-3">
        <InfoRow label="Покупатель">{order.customer}</InfoRow>
        <InfoRow label="Номер · системный ID">
          <span className="tabular">{order.number}</span>
          <span className="tabular text-subtle"> · {order.systemId ?? 'при запуске'}</span>
        </InfoRow>
        {order.comment && (
          <InfoRow label="Комментарий">
            <span className="whitespace-pre-wrap">{order.comment}</span>
          </InfoRow>
        )}
        <InfoRow label="Ответственный">{order.responsible.fullName}</InfoRow>
        <InfoRow label="Схема">{order.template.name}</InfoRow>
        <InfoRow label="Создан">
          {formatDateTime(order.createdAt)} · {shortName(order.createdBy.fullName)}
        </InfoRow>
        {order.state !== 'draft' && (
          <>
            {several && (
              <InfoRow label={`Подзаказ ${sub.number}`}>
                {subOrderKind(order, sub)}
                {parent && <span className="text-subtle"> · от {parent.number}</span>}
              </InfoRow>
            )}
            {/* У завершённого и отменённого итог – в «Положении», статус ему противоречил бы. */}
            {sub.state !== 'archived' && (
              <InfoRow label={several ? `Статус ${sub.number}` : 'Статус'}>
                <StatusField order={order} sub={sub} />
              </InfoRow>
            )}
            {sub.state !== 'active' && (
              <InfoRow label="Положение">
                <SubOrderStateBadge sub={sub} />
              </InfoRow>
            )}
          </>
        )}
      </dl>
    </Section>
  );
}

export function HeaderDialog({ order, onClose }: { order: Order; onClose: () => void }) {
  const update = useUpdateOrder(order.id);
  const [form, setForm] = useState({
    number: order.number,
    customer: order.customer,
    comment: order.comment,
  });
  const errors = isApiError(update.error, 422) ? update.error.fields : {};
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Заказ ${order.number}`}
      actions={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            disabled={update.isPending}
            onClick={() =>
              update.mutate({ version: order.version, ...form }, { onSuccess: onClose })
            }
          >
            Сохранить
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label="Номер"
          error={errors.number}
          hint={
            order.subOrders.length > 1 ? 'Номера подзаказов поменяются вместе с ним' : undefined
          }
        >
          {({ id, describedBy, invalid }) => (
            <TextInput
              id={id}
              value={form.number}
              onChange={(event) => setForm({ ...form, number: event.target.value })}
              aria-describedby={describedBy}
              aria-invalid={invalid}
            />
          )}
        </Field>
        <Field label="Покупатель" error={errors.customer}>
          {({ id, describedBy, invalid }) => (
            <TextInput
              id={id}
              value={form.customer}
              onChange={(event) => setForm({ ...form, customer: event.target.value })}
              aria-describedby={describedBy}
              aria-invalid={invalid}
            />
          )}
        </Field>
        <Field label="Комментарий">
          {({ id }) => (
            <TextArea
              id={id}
              value={form.comment}
              onChange={(event) => setForm({ ...form, comment: event.target.value })}
            />
          )}
        </Field>
        {update.isError && !isApiError(update.error, 422) && (
          <Notice tone="error">{update.error.message}</Notice>
        )}
      </div>
    </Dialog>
  );
}

export function ResponsibleDialog({
  order,
  users,
  onClose,
}: {
  order: Order;
  users: DirectoryUser[];
  onClose: () => void;
}) {
  const update = useUpdateOrder(order.id);
  const [userId, setUserId] = useState(String(order.responsible.id));
  return (
    <Dialog
      open
      onClose={onClose}
      title="Сменить ответственного"
      description="Ответственный ведёт заказ: может работать на любом его этапе."
      actions={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            disabled={update.isPending || userId === String(order.responsible.id)}
            onClick={() =>
              update.mutate(
                { version: order.version, responsibleId: Number(userId) },
                { onSuccess: onClose },
              )
            }
          >
            Сохранить
          </Button>
        </>
      }
    >
      <Field label="Ответственный">
        {({ id }) => (
          <Select
            id={id}
            value={userId}
            options={users
              .filter((user) => user.isActive)
              .map((user) => ({ value: String(user.id), label: user.fullName }))}
            onChange={setUserId}
          />
        )}
      </Field>
      {update.isError && <Notice tone="error">{update.error.message}</Notice>}
    </Dialog>
  );
}

/** Отмена: весь заказ или (из блока подзаказа) один подзаказ. */
export function CancelDialog({
  order,
  subOrderId,
  onClose,
}: {
  order: Order;
  subOrderId?: number;
  onClose: () => void;
}) {
  const cancel = useCancelOrder(order.id);
  const [reason, setReason] = useState('');
  const sub = order.subOrders.find((item) => item.id === subOrderId);
  const active = order.subOrders.filter((item) => item.state === 'active');
  return (
    <Dialog
      open
      onClose={onClose}
      title={sub ? `Отменить подзаказ ${sub.number}?` : `Отменить заказ ${order.number}?`}
      description={
        sub || active.length <= 1
          ? 'Подзаказ уйдёт в архив со статусом «Отменён». Вернуть его сможет сотрудник с правом.'
          : `В архив со статусом «Отменён» уйдут все подзаказы в работе: ${active.map((item) => item.number).join(', ')}.`
      }
      actions={
        <>
          <Button onClick={onClose}>Не отменять</Button>
          <Button
            variant="danger-soft"
            disabled={cancel.isPending}
            onClick={() =>
              cancel.mutate(
                { version: order.version, reason, ...(sub ? { subOrderId: sub.id } : {}) },
                { onSuccess: onClose },
              )
            }
          >
            Отменить
          </Button>
        </>
      }
    >
      <Field label="Причина">
        {({ id }) => (
          <TextArea id={id} value={reason} onChange={(event) => setReason(event.target.value)} />
        )}
      </Field>
      {cancel.isError && <Notice tone="error">{cancel.error.message}</Notice>}
    </Dialog>
  );
}
