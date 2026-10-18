import type { StatusRef } from '@webmotiv/shared';
import { statusColorProps } from './status-color.ts';

/** Метка статуса подзаказа: приглушённый фон и точка цвета статуса. */
export function StatusBadge({ status }: { status: Pick<StatusRef, 'name' | 'color'> }) {
  return (
    <span
      {...statusColorProps(status.color)}
      className="inline-flex h-5.5 max-w-full shrink-0 items-center gap-1.5 rounded-full bg-(--st-bg) px-2 text-xs font-medium whitespace-nowrap text-(--st-fg)"
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-(--st-dot)" />
      <span className="truncate">{status.name}</span>
    </span>
  );
}
