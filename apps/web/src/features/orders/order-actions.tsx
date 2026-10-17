import type { DirectoryUser, Order, SubOrder } from '@webmotiv/shared';
import {
  ArchiveRestore,
  Ban,
  GitFork,
  MoreHorizontal,
  PackagePlus,
  Pencil,
  UserRoundCog,
} from 'lucide-react';
import { useState } from 'react';
import { useUnarchive } from '../../api/orders.ts';
import { ConfirmDialog } from '../../components/dialog.tsx';
import { type MenuItem, MenuButton } from '../../components/menu.tsx';
import { CancelDialog, HeaderDialog, ResponsibleDialog } from './order-info.tsx';
import { CreateSubOrderDialog } from './sub-order-dialogs.tsx';

type DialogKind =
  'header' | 'responsible' | 'split' | 'tail' | 'unarchive' | 'cancel-sub' | 'cancel-order' | null;

/**
 * Действия над заказом и выбранным подзаказом – одним меню над карточкой: что доступно,
 * решает сервер (флаги can*), меню показывает только это.
 */
export function OrderActions({
  order,
  sub,
  users,
  onSubCreated,
}: {
  order: Order;
  sub: SubOrder;
  users: DirectoryUser[];
  onSubCreated: (subId: number) => void;
}) {
  const [dialog, setDialog] = useState<DialogKind>(null);
  const unarchive = useUnarchive(sub.id);
  const several = order.subOrders.length > 1;
  const returnTo = order.stages.find((stage) => stage.id === sub.returnToStageId);
  const open = (kind: DialogKind) => () => setDialog(kind);

  const items: MenuItem[] = [
    ...(order.canEditHeader
      ? [{ id: 'header', label: 'Изменить шапку', icon: Pencil, onSelect: open('header') }]
      : []),
    ...(order.canManage
      ? [
          {
            id: 'responsible',
            label: 'Сменить ответственного',
            icon: UserRoundCog,
            onSelect: open('responsible'),
          },
        ]
      : []),
    ...(sub.canCreateChild && sub.kind === 'main'
      ? [
          {
            id: 'split',
            label: 'Выделить часть',
            description: 'Для отправки от другого юрлица',
            icon: GitFork,
            onSelect: open('split'),
          },
        ]
      : []),
    ...(sub.canCreateChild
      ? [
          {
            id: 'tail',
            label: `Создать хвост ${sub.number}`,
            description: 'Досылка того, что не успели собрать',
            icon: PackagePlus,
            onSelect: open('tail'),
          },
        ]
      : []),
    ...(sub.canUnarchive
      ? [
          {
            id: 'unarchive',
            label: `Вернуть ${sub.number} из архива`,
            icon: ArchiveRestore,
            onSelect: open('unarchive'),
          },
        ]
      : []),
    ...(order.canManage && several && sub.state === 'active'
      ? [
          {
            id: 'cancel-sub',
            label: `Отменить ${sub.number}`,
            icon: Ban,
            onSelect: open('cancel-sub'),
          },
        ]
      : []),
    ...(order.canManage
      ? [{ id: 'cancel', label: 'Отменить заказ', icon: Ban, onSelect: open('cancel-order') }]
      : []),
  ];
  if (items.length === 0) return null;
  const close = () => setDialog(null);

  return (
    <>
      <MenuButton
        label="Действия"
        icon={MoreHorizontal}
        variant="outline"
        rounded="xl"
        items={items}
        menuLabel="Действия с заказом"
      />
      {dialog === 'header' && <HeaderDialog order={order} onClose={close} />}
      {dialog === 'responsible' && (
        <ResponsibleDialog order={order} users={users} onClose={close} />
      )}
      {(dialog === 'split' || dialog === 'tail') && (
        <CreateSubOrderDialog
          order={order}
          parent={sub}
          kind={dialog}
          onClose={close}
          onCreated={(id) => {
            close();
            onSubCreated(id);
          }}
        />
      )}
      {dialog === 'cancel-sub' && (
        <CancelDialog order={order} subOrderId={sub.id} onClose={close} />
      )}
      {dialog === 'cancel-order' && <CancelDialog order={order} onClose={close} />}
      <ConfirmDialog
        open={dialog === 'unarchive'}
        onClose={close}
        onConfirm={() =>
          unarchive.mutate({ version: sub.version }, { onSuccess: close, onError: close })
        }
        title={`Вернуть ${sub.number} из архива?`}
        description={
          returnTo
            ? `Подзаказ вернётся на этап «${returnTo.name}», с которого ушёл в архив.`
            : undefined
        }
        confirmLabel="Вернуть"
        pending={unarchive.isPending}
        error={unarchive.error?.message}
      />
    </>
  );
}
