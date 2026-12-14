// Подзаказ: выбор статуса и создание выделения или хвоста – для блока «Заказ» и меню действий.
import type { Order, SubOrder } from '@webmotiv/shared';
import { type FormEvent, useState } from 'react';
import { isApiError } from '../../api/client.ts';
import { useCreateSubOrder, useSetStatus } from '../../api/orders.ts';
import { useStatuses } from '../../api/statuses.ts';
import { Button } from '../../components/button.tsx';
import { Dialog } from '../../components/dialog.tsx';
import { TextInput } from '../../components/input.tsx';
import { SaveStatus } from '../../components/section.tsx';
import { Select } from '../../components/select.tsx';
import { Field, Notice } from '../../components/ui.tsx';
import { StatusBadge } from '../statuses/status-badge.tsx';
import { defaultStageId } from './sub-order.ts';

/** Статус: меняет тот, кто работает на текущем этапе, или с правом управлять заказами. */
export function StatusField({ order, sub }: { order: Order; sub: SubOrder }) {
  const statuses = useStatuses();
  const setStatus = useSetStatus(sub.id);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const editable = sub.state === 'active' && (sub.canAct || order.canManage);

  if (!editable || !statuses.data) {
    return sub.status ? (
      <StatusBadge status={sub.status} />
    ) : (
      <span className="text-subtle">–</span>
    );
  }
  const options = statuses.data.filter(
    (status) => !status.system && (!status.archived || status.id === sub.status?.id),
  );
  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Select
            id={`status-${sub.id}`}
            aria-label="Статус"
            value={sub.status ? String(sub.status.id) : ''}
            options={[
              { value: '', label: 'Без статуса' },
              ...options.map((status) => ({ value: String(status.id), label: status.name })),
            ]}
            onChange={(value) =>
              setStatus.mutate(
                { version: sub.version, statusId: value === '' ? null : Number(value) },
                { onSuccess: () => setSavedAt(Date.now()) },
              )
            }
            className="h-9! pt-0! text-[13px]"
          />
        </div>
        <div className="absolute right-full mr-3 max-sm:sr-only">
          <SaveStatus savedAt={savedAt} pending={setStatus.isPending} />
        </div>
      </div>
      {setStatus.isError && <Notice tone="error">{setStatus.error.message}</Notice>}
    </div>
  );
}

/** Выделение части (буква) или хвост (номер по порядку) – с выбранного этапа. */
export function CreateSubOrderDialog({
  order,
  parent,
  kind,
  onClose,
  onCreated,
}: {
  order: Order;
  parent: SubOrder;
  kind: 'split' | 'tail';
  onClose: () => void;
  onCreated: (subId: number) => void;
}) {
  const create = useCreateSubOrder(order.id);
  const [letter, setLetter] = useState('');
  const [stageId, setStageId] = useState(String(defaultStageId(order, parent) ?? ''));
  const errors = isApiError(create.error, 422) ? create.error.fields : {};

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (create.isPending) return;
    const before = new Set(order.subOrders.map((item) => item.id));
    create.mutate(
      {
        parentId: parent.id,
        kind,
        ...(kind === 'split' ? { letter } : {}),
        startStageId: Number(stageId),
      },
      {
        onSuccess: (updated) => {
          const created = updated.subOrders.find((item) => !before.has(item.id));
          if (created) onCreated(created.id);
          else onClose();
        },
      },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={kind === 'split' ? `Выделить часть из ${parent.number}` : `Хвост для ${parent.number}`}
      description={
        kind === 'split'
          ? `Часть заказа для отправки от другого юрлица. Номер – ${order.number} и буква.`
          : `Досылка того, что не успели собрать. Номер – ${parent.number}-01, -02 и дальше по порядку.`
      }
      actions={
        <>
          <Button variant="primary" type="submit" form="sub-order-form" disabled={create.isPending}>
            {kind === 'split' ? 'Выделить' : 'Создать'}
          </Button>
          <Button onClick={onClose}>Отмена</Button>
        </>
      }
    >
      <form id="sub-order-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        {kind === 'split' && (
          <Field label="Буква" error={errors.letter}>
            {({ id, describedBy, invalid }) => (
              <TextInput
                id={id}
                value={letter}
                maxLength={1}
                onChange={(event) => setLetter(event.target.value.toUpperCase())}
                autoFocus
                aria-describedby={describedBy}
                aria-invalid={invalid}
              />
            )}
          </Field>
        )}
        <Field label="Начинает с этапа" error={errors.startStageId}>
          {({ id, describedBy, invalid }) => (
            <Select
              id={id}
              value={stageId}
              options={order.stages.map((stage, index) => ({
                value: String(stage.id),
                label: `${index + 1}. ${stage.name}`,
              }))}
              onChange={setStageId}
              aria-describedby={describedBy}
              aria-invalid={invalid}
            />
          )}
        </Field>
        {create.isError && !isApiError(create.error, 422) && (
          <Notice tone="error">{create.error.message}</Notice>
        )}
      </form>
    </Dialog>
  );
}
