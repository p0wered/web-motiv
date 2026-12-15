import { type ReactNode, useEffect, useId, useRef } from 'react';
import { Button } from './button.tsx';
import { cx, Notice } from './ui.tsx';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  headerAside?: ReactNode;
  children?: ReactNode;
  /**
   * Кнопки внизу: сначала основная (действие), потом «Отмена». Делят строку поровну;
   * кнопка с mr-auto («Удалить», «Скачать») идёт первой и остаётся своей ширины.
   */
  actions: ReactNode;
  /**
   * `sm` – вопрос без полей («Удалить роль?»): по содержимому, от 20rem до 440px.
   * `md` – окно с полями. `lg` – просмотр документа: почти на весь экран.
   */
  size?: 'sm' | 'md' | 'lg';
}

/**
 * Модальное окно на системном <dialog>: фокус внутри, Esc и клик мимо закрывают, фон
 * недоступен. Для подтверждения действий и разовых сообщений (временный пароль).
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  headerAside,
  children,
  actions,
  size = 'md',
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      // В предпросмотре оставляем начальный фокус на самом окне.
      dialog.toggleAttribute('autofocus', size === 'lg');
      dialog.showModal();
      // showModal ставит фокус на первый элемент; поле с data-autofocus важнее (сумма, а не вид).
      dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open, size]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className={cx(
        'm-auto rounded-2xl bg-surface p-0 text-fg shadow-popover backdrop:bg-black/35 backdrop:backdrop-blur-sm',
        size === 'lg'
          ? 'h-[min(900px,calc(100vh-32px))] w-[min(1000px,calc(100vw-32px))]'
          : // У модального <dialog> по умолчанию overflow: auto – выпадающий список поля
            // обрезался бы краем окна. Обычное окно короткое, прокрутка ему не нужна.
            cx(
              'overflow-visible',
              size === 'sm'
                ? 'w-fit max-w-[min(440px,calc(100vw-32px))] min-w-[min(20rem,calc(100vw-32px))]'
                : 'w-[min(440px,calc(100vw-32px))]',
            ),
      )}
    >
      <div className={cx('flex flex-col gap-4 p-5', size === 'lg' && 'h-full')}>
        <div className={headerAside ? 'flex flex-wrap items-start gap-3' : undefined}>
          <div
            className={cx(
              'flex flex-col gap-1.5',
              Boolean(headerAside) && 'min-w-0 flex-[1_1_14rem] wrap-anywhere',
            )}
          >
            <h2 id={titleId} className="text-[15px] font-semibold tracking-[-0.01em]">
              {title}
            </h2>
            {description && (
              <div className="text-[13px] leading-relaxed text-muted">{description}</div>
            )}
          </div>
          {headerAside}
        </div>
        {children}
        {size === 'lg' ? (
          // У просмотра документа кнопки справа, «Скачать» (mr-auto) – слева.
          <div className="flex flex-wrap justify-end gap-2 [&>:not(.mr-auto)]:min-w-28">
            {actions}
          </div>
        ) : (
          // Сетка, а не flex-1: у «Отмены» есть рамка, во flex она вышла бы на 2px шире основной.
          // Кнопка с mr-auto – первая колонка по своей ширине, остальные делят строку поровну.
          <div className="grid auto-cols-[minmax(0,1fr)] grid-flow-col gap-2 has-[>.mr-auto]:grid-cols-[auto]">
            {actions}
          </div>
        )}
      </div>
    </dialog>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  /** `danger` – необратимое или опасное действие. */
  tone?: 'primary' | 'danger';
  pending?: boolean;
  error?: string | undefined;
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  tone = 'primary',
  pending = false,
  error,
}: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      actions={
        <>
          <Button
            variant={tone === 'danger' ? 'danger-soft' : 'primary'}
            disabled={pending}
            onClick={onConfirm}
            autoFocus
          >
            {confirmLabel}
          </Button>
          <Button onClick={onClose}>Отмена</Button>
        </>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
    </Dialog>
  );
}
