import type { Order, SubOrder } from '@webmotiv/shared';
import { ArchiveRestore, Ban, GitFork, PackagePlus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { isApiError } from '../../api/client.ts';
import { useCreateSubOrder, useSetStatus, useUnarchive } from '../../api/orders.ts';
import { useStatuses } from '../../api/statuses.ts';
import { Button } from '../../components/button.tsx';
import { ConfirmDialog, Dialog } from '../../components/dialog.tsx';
import { TextInput } from '../../components/input.tsx';
import { SaveStatus, Section } from '../../components/section.tsx';
import { Select } from '../../components/select.tsx';
import { Field, Notice } from '../../components/ui.tsx';
import { StatusBadge } from '../statuses/status-badge.tsx';
import { CancelDialog, InfoRow } from './order-info.tsx';
import { SubOrderStateBadge } from './order-status.tsx';
import { defaultStageId, subOrderKind } from './sub-order.ts';

type DialogKind = 'split' | 'tail' | 'unarchive' | 'cancel' | null;

/** Выбранный подзаказ: статус, выделение части и хвост, отмена и возврат из архива. */
export function SubOrderPanel({
  order,
  sub,
  onCreated,
}: {
  order: Order;
  sub: SubOrder;
  /** Создан новый подзаказ — карточка переключается на него. */
  onCreated: (subId: number) => void;
}) {
  const [dialog, setDialog] = useState<DialogKind>(null);
  const unarchive = useUnarchive(sub.id);
  const several = order.subOrders.length > 1;
  const parent = order.subOrders.find((item) => item.id === sub.parentId);
  const returnTo = order.stages.find((stage) => stage.id === sub.returnToStageId);
  const canCancel = order.canManage && sub.state === 'active' && several;

  return (
    <Section title={several ? `Подзаказ ${sub.number}` : 'Ход заказа'}>
      <dl className="flex flex-col gap-3">
        {several && (
          <InfoRow label="Вид">
            {subOrderKind(order, sub)}
            {parent && <span className="text-subtle"> · от {parent.number}</span>}
          </InfoRow>
        )}
        <InfoRow label="Статус">
          <StatusField order={order} sub={sub} />
        </InfoRow>
        {sub.state !== 'active' && (
          <InfoRow label="Положение">
            <SubOrderStateBadge sub={sub} />
          </InfoRow>
        )}
      </dl>
      {(sub.canCreateChild || sub.canUnarchive || canCancel) && (
        <div className="mt-4 flex flex-wrap gap-2">
          {sub.canCreateChild && sub.kind === 'main' && (
            <Button icon={GitFork} onClick={() => setDialog('split')}>
              Выделить часть
            </Button>
          )}
          {sub.canCreateChild && (
            <Button icon={PackagePlus} onClick={() => setDialog('tail')}>
              Создать хвост
            </Button>
          )}
          {sub.canUnarchive && (
            <Button icon={ArchiveRestore} onClick={() => setDialog('unarchive')}>
              Вернуть из архива
            </Button>
          )}
          {canCancel && (
            <Button variant="danger-ghost" icon={Ban} onClick={() => setDialog('cancel')}>
              Отменить подзаказ
            </Button>
          )}
        </div>
      )}
      {unarchive.isError && <Notice tone="error">{unarchive.error.message}</Notice>}

      {(dialog === 'split' || dialog === 'tail') && (
        <CreateSubOrderDialog
          order={order}
          parent={sub}
          kind={dialog}
          onClose={() => setDialog(null)}
          onCreated={(id) => {
            setDialog(null);
            onCreated(id);
          }}
        />
      )}
      <ConfirmDialog
        open={dialog === 'unarchive'}
        onClose={() => setDialog(null)}
        onConfirm={() =>
          unarchive.mutate(
            { version: sub.version },
            { onSuccess: () => setDialog(null), onError: () => setDialog(null) },
          )
        }
        title={`Вернуть ${sub.number} из архива?`}
        description={
          returnTo
            ? `Подзаказ вернётся на этап «${returnTo.name}», с которого ушёл в архив.`
            : undefined
        }
        confirmLabel="Вернуть"
        pending={unarchive.isPending}
      />
      {dialog === 'cancel' && (
        <CancelDialog order={order} subOrderId={sub.id} onClose={() => setDialog(null)} />
      )}
    </Section>
  );
}

/** Статус: меняет тот, кто работает на текущем этапе, или с правом управлять заказами. */
function StatusField({ order, sub }: { order: Order; sub: SubOrder }) {
  const statuses = useStatuses();
  const setStatus = useSetStatus(sub.id);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const editable = sub.state === 'active' && (sub.canAct || order.canManage);

  if (!editable || !statuses.data) {
    return sub.status ? (
      <StatusBadge status={sub.status} />
    ) : (
      <span className="text-subtle">—</span>
    );
  }
  const options = statuses.data.filter(
    (status) => !status.system && (!status.archived || status.id === sub.status?.id),
  );
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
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
        <SaveStatus savedAt={savedAt} pending={setStatus.isPending} />
      </div>
      {setStatus.isError && <Notice tone="error">{setStatus.error.message}</Notice>}
    </div>
  );
}

function CreateSubOrderDialog({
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
          ? `Часть заказа для отправки от другого юрлица. Номер — ${order.number} и буква.`
          : `Досылка того, что не успели собрать. Номер — ${parent.number}-01, -02 и дальше по порядку.`
      }
      actions={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" type="submit" form="sub-order-form" disabled={create.isPending}>
            {kind === 'split' ? 'Выделить' : 'Создать'}
          </Button>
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
