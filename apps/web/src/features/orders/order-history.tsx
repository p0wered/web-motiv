import type { AuditEvent } from '@webmotiv/shared';
import { Section } from '../../components/section.tsx';
import { cx } from '../../components/ui.tsx';
import { formatDateTime } from '../../lib/format.ts';

type Payload = Record<string, unknown>;
const str = (value: unknown) => (typeof value === 'string' ? value : '');
const list = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);

/** Событие заказа коротко: номер заказа здесь не нужен — мы и так в нём. */
function describe(event: AuditEvent): string {
  const payload = (event.payload ?? {}) as Payload;
  const sub = str(payload.subOrder);
  // Номер подзаказа — только если он не основной.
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
      return `${of}«${str(payload.stage)}»: сохранено — ${list(payload.fields).join(', ')}`;
    case 'order.moved': {
      const where = (value: unknown) => (typeof value === 'string' ? `«${value}»` : 'архив');
      const comment = str(payload.comment);
      if (payload.kind === 'return') {
        return `${of}возвращён на ${where(payload.to)}${comment ? ` — ${comment}` : ''}`;
      }
      if (payload.kind === 'unarchive') return `${of}возвращён из архива на ${where(payload.to)}`;
      return `${of}${where(payload.from)} → ${where(payload.to)}`;
    }
    case 'order.sub_order_created':
      return `${payload.kind === 'split' ? 'Выделена часть' : 'Создан хвост'} ${sub} — с этапа «${str(payload.stage)}»`;
    case 'order.status_changed': {
      const name = (value: unknown) => (typeof value === 'string' ? `«${value}»` : 'нет');
      return `${of}статус ${name(payload.to)}`;
    }
    case 'order.cancelled':
      return `Отменено: ${list(payload.subOrders).join(', ')}${str(payload.reason) ? ` — ${str(payload.reason)}` : ''}`;
    case 'order.file_uploaded':
      return `${of}«${str(payload.stage)}»: прикреплён файл ${str(payload.name)}`;
    case 'order.file_deleted':
      return `${of}«${str(payload.stage)}»: удалён файл ${str(payload.name)}`;
    case 'order.file_downloaded':
      return `${payload.inline ? 'Открыт' : 'Скачан'} файл ${str(payload.name)}`;
    default:
      return event.action;
  }
}

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase('ru') + text.slice(1);

/** История заказа: кто и что делал, от новых к старым. Просмотры файлов — тоже здесь. */
export function OrderHistory({ events }: { events: AuditEvent[] }) {
  return (
    <Section title="История">
      {events.length === 0 ? (
        <p className="text-[13px] text-subtle">Пока пусто.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {events.map((event) => (
            <li key={event.id} className="flex flex-col gap-0.5">
              <span
                className={cx(
                  'text-sm',
                  event.action === 'order.file_downloaded' ? 'text-muted' : 'text-fg',
                )}
              >
                {capitalize(describe(event))}
              </span>
              <span className="text-xs text-subtle">
                {event.actor?.fullName ?? 'Система'} · {formatDateTime(event.at)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
