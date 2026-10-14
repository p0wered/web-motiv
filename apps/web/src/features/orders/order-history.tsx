import type { AuditEvent, Comment, Order } from '@webmotiv/shared';
import { Send } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useAddComment } from '../../api/orders.ts';
import { Button } from '../../components/button.tsx';
import { Section } from '../../components/section.tsx';
import { Segmented } from '../../components/segmented.tsx';
import { FilterSelect } from '../../components/filter-select.tsx';
import { TextArea } from '../../components/textarea.tsx';
import { cx, Field, Notice } from '../../components/ui.tsx';
import { formatDateTime, formatMoney, shortName } from '../../lib/format.ts';

type Payload = Record<string, unknown>;
const str = (value: unknown) => (typeof value === 'string' ? value : '');
const list = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);

/** «Оплата 12 500,00 ₽». */
function finance(payload: Payload): string {
  return `${str(payload.kind)} ${formatMoney(Number(payload.amount ?? 0), str(payload.currency))}`;
}

/** Событие заказа коротко: номер заказа здесь не нужен – мы и так в нём. */
function describe(event: AuditEvent): string {
  const payload = (event.payload ?? {}) as Payload;
  const sub = str(payload.subOrder);
  // Номер подзаказа – только если он не основной.
  const of = sub && sub !== str(payload.number) ? `${sub}: ` : '';
  switch (event.action) {
    case 'order.created':
      return 'Создан черновик';
    case 'order.started':
      return `Запущен в работу (${str(payload.systemId)})`;
    case 'order.updated': {
      const changes = (payload.changes ?? {}) as Payload;
      const responsible = changes.responsible as Payload | undefined;
      if (responsible) return `Ответственный: ${str(responsible.to)}`;
      const number = changes.number as Payload | undefined;
      if (number) return `Номер: ${str(number.from)} → ${str(number.to)}`;
      return 'Шапка заказа изменена';
    }
    case 'order.stage_saved':
      return `${of}«${str(payload.stage)}»: сохранено – ${list(payload.fields).join(', ')}`;
    case 'order.moved': {
      const where = (value: unknown) => (typeof value === 'string' ? `«${value}»` : 'архив');
      const comment = str(payload.comment);
      if (payload.kind === 'return') {
        return `${of}возвращён на ${where(payload.to)}${comment ? ` – ${comment}` : ''}`;
      }
      if (payload.kind === 'unarchive') return `${of}возвращён из архива на ${where(payload.to)}`;
      return `${of}${where(payload.from)} → ${where(payload.to)}`;
    }
    case 'order.sub_order_created':
      return `${payload.kind === 'split' ? 'Выделена часть' : 'Создан хвост'} ${sub} – с этапа «${str(payload.stage)}»`;
    case 'order.status_changed': {
      const name = (value: unknown) => (typeof value === 'string' ? `«${value}»` : 'нет');
      return `${of}статус ${name(payload.to)}`;
    }
    case 'order.cancelled':
      return `Отменено: ${list(payload.subOrders).join(', ')}${str(payload.reason) ? ` – ${str(payload.reason)}` : ''}`;
    case 'order.file_uploaded': {
      const version =
        Number(payload.version ?? 1) > 1 ? ` – версия ${String(payload.version)}` : '';
      if (payload.finance) return `Финансы: прикреплён файл ${str(payload.name)}`;
      return `${of}«${str(payload.stage)}»: прикреплён файл ${str(payload.name)}${version}`;
    }
    case 'order.file_deleted':
      if (payload.finance) return `Финансы: удалён файл ${str(payload.name)}`;
      return `${of}«${str(payload.stage)}»: удалён файл ${str(payload.name)}`;
    case 'order.finance_added':
      return `${finance(payload)} – внесено`;
    case 'order.finance_updated':
      return `${finance(payload)} – изменено`;
    case 'order.finance_deleted':
      return `${finance(payload)} – удалено`;
    case 'order.file_downloaded':
      return `${payload.inline ? 'Открыт' : 'Скачан'} файл ${str(payload.name)}`;
    default:
      return event.action;
  }
}

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase('ru') + text.slice(1);

type Item =
  | { kind: 'event'; at: string; event: AuditEvent }
  | { kind: 'comment'; at: string; comment: Comment };

type Filter = 'all' | 'comments';

/**
 * Лента заказа: события и комментарии вперемешку, от новых к старым. Просмотры файлов – тоже
 * здесь, приглушённо; о комментариях журнал помнит отдельно – в ленте они только раз.
 */
const FEED_PAGE = 15;

export function OrderFeed({ order }: { order: Order }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [limit, setLimit] = useState(FEED_PAGE);
  const subNumber = (id: number | null) =>
    order.subOrders.length > 1 ? order.subOrders.find((sub) => sub.id === id)?.number : undefined;
  const items: Item[] = [
    ...order.comments.map((comment): Item => ({ kind: 'comment', at: comment.createdAt, comment })),
    ...(filter === 'all'
      ? order.history
          .filter((event) => event.action !== 'order.comment_added')
          .map((event): Item => ({ kind: 'event', at: event.at, event }))
      : []),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  return (
    <Section
      title="Лента"
      aside={
        <Segmented
          label="Что показать в ленте"
          value={filter}
          onChange={setFilter}
          segments={[
            { value: 'all', label: 'Всё' },
            { value: 'comments', label: 'Комментарии', count: order.comments.length },
          ]}
        />
      }
    >
      <div className="flex flex-col gap-4">
        {order.state !== 'draft' || order.canStart ? <Composer order={order} /> : null}
        {items.length === 0 ? (
          <p className="text-[13px] text-subtle">Пока пусто.</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {items.slice(0, limit).map((item) =>
              item.kind === 'comment' ? (
                <li
                  key={`c${item.comment.id}`}
                  className="flex flex-col gap-1 rounded-lg bg-sunken px-3 py-2"
                >
                  <span className="flex items-baseline justify-between gap-2 text-xs text-subtle">
                    <span className="truncate font-medium text-fg">
                      {item.comment.author ? shortName(item.comment.author.fullName) : 'Сотрудник'}
                      {subNumber(item.comment.subOrderId) && (
                        <span className="font-normal text-subtle">
                          {' '}
                          · {subNumber(item.comment.subOrderId)}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0">{formatDateTime(item.comment.createdAt)}</span>
                  </span>
                  <span className="text-sm break-words whitespace-pre-wrap text-fg">
                    {item.comment.text}
                  </span>
                </li>
              ) : (
                <li key={`e${item.event.id}`} className="flex flex-col gap-0.5 px-1">
                  <span
                    className={cx(
                      'text-sm',
                      item.event.action === 'order.file_downloaded' ? 'text-muted' : 'text-fg',
                    )}
                  >
                    {capitalize(describe(item.event))}
                  </span>
                  <span className="text-xs text-subtle">
                    {item.event.actor?.fullName ?? 'Система'} · {formatDateTime(item.event.at)}
                  </span>
                </li>
              ),
            )}
          </ol>
        )}
        {items.length > limit && (
          <Button
            variant="ghost"
            className="self-start"
            onClick={() => setLimit(limit + FEED_PAGE * 2)}
          >
            Показать ещё · {items.length - limit}
          </Button>
        )}
      </div>
    </Section>
  );
}

/** Новый комментарий: к заказу целиком или к одному подзаказу. */
function Composer({ order }: { order: Order }) {
  const add = useAddComment(order.id);
  const [text, setText] = useState('');
  const [subOrderId, setSubOrderId] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (add.isPending || text.trim() === '') return;
    add.mutate(
      { text: text.trim(), subOrderId: subOrderId ? Number(subOrderId) : null },
      { onSuccess: () => setText('') },
    );
  };

  const empty = text.trim() === '';
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-2">
      <Field label="Комментарий">
        {({ id }) => (
          <>
            <TextArea
              id={id}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                // Ctrl/⌘ + Enter – отправить, как в мессенджерах.
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit(event);
              }}
              className="pr-12"
            />
            {/* Отправка – внутри поля, в правом нижнем углу: под полем не остаётся пустой строки. */}
            <Button
              variant={empty ? 'ghost' : 'primary'}
              type="submit"
              icon={Send}
              aria-label="Отправить"
              title="Отправить (Ctrl/⌘ + Enter)"
              disabled={add.isPending || empty}
              className="absolute right-1.5 bottom-1.5 size-9"
            />
          </>
        )}
      </Field>
      {order.subOrders.length > 1 && (
        <div className="flex">
          <FilterSelect
            label="Про подзаказ"
            value={subOrderId}
            onChange={setSubOrderId}
            onCard
            options={[
              { value: '', label: 'Про заказ целиком' },
              ...order.subOrders.map((sub) => ({ value: String(sub.id), label: sub.number })),
            ]}
          />
        </div>
      )}
      {add.isError && <Notice tone="error">{add.error.message}</Notice>}
    </form>
  );
}
