import type { LucideIcon } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from './button.tsx';
import { Reveal } from './reveal.tsx';
import { CARD, cx } from './ui.tsx';

interface SaveBarProps {
  /** Есть несохранённые изменения – строка раскрыта. */
  open: boolean;
  disabled?: boolean;
  error?: string | undefined;
  submitLabel: string;
  icon: LucideIcon;
  onReset: () => void;
  /** Текст слева, пока нет ошибки. */
  message?: string;
  /** Строка всей формы (страницы создания): прижата к низу экрана, пока форма прокручивается. */
  pinned?: boolean;
}

/**
 * Строка несохранённых изменений под блоком раздела: раскрывается, пока поля отличаются
 * от сохранённого. Кнопки внутри неё – поэтому их радиус не спорит с радиусом блоков.
 * Стоит внутри формы: «Сохранить» – её кнопка отправки.
 * На страницах создания строка одна на всю форму – после разделов, а не в `bar`
 * последнего, и закреплена у низа экрана (`pinned`).
 */
export function SaveBar({
  open,
  disabled,
  error,
  submitLabel,
  icon,
  onReset,
  message = 'Есть несохранённые изменения',
  pinned = false,
}: SaveBarProps) {
  const ref = useRef<HTMLDivElement>(null);

  // Строка свернулась с фокусом внутри (отменили или сохранили) – фокус переходит
  // на раздел, а не теряется вместе со скрытой кнопкой: Tab продолжит с его полей.
  useLayoutEffect(() => {
    const bar = ref.current;
    if (open || !bar?.contains(document.activeElement)) return;
    bar.closest<HTMLElement>('section')?.focus({ preventScroll: true });
  }, [open]);

  // Тень у закреплённой – только пока под ней прокручивается форма: дочитали до конца –
  // строка встала на своё место после разделов, и тень плавно гаснет.
  const [floating, setFloating] = useState(false);
  useLayoutEffect(() => {
    const area = pinned ? ref.current?.closest('main') : null;
    if (!area) return;
    const measure = () => setFloating(area.scrollHeight - area.scrollTop - area.clientHeight > 1);
    measure();
    area.addEventListener('scroll', measure, { passive: true });
    // Высота формы меняется (добавили поле, раскрылась ошибка) – пересчёт и без прокрутки.
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    if (area.firstElementChild) observer.observe(area.firstElementChild);
    return () => {
      area.removeEventListener('scroll', measure);
      observer.disconnect();
    };
  }, [pinned]);

  return (
    // -mt-2 гасит отступ раздела между блоком и свёрнутой строкой; pt-2 возвращает его раскрытой.
    // Закреплённая: mt-auto опускает её к низу экрана и при короткой форме, -mb-8 вместе с
    // pb-12 страницы оставляет под ней те же 16px, что и bottom-4 при прокрутке.
    <Reveal
      ref={ref}
      open={open}
      className={pinned ? 'sticky bottom-4 z-10 mt-auto -mb-8' : '-mt-2'}
    >
      <div className="pt-2">
        <div
          className={cx(
            CARD,
            'flex flex-wrap items-center justify-end gap-2 p-3 pl-4',
            // Рамка и тень – только у строки всей формы: она парит над разделами. Строка
            // раздела – продолжение его блока, без них.
            pinned && 'border border-sunken transition-shadow duration-200',
            pinned && floating && 'shadow-popover',
          )}
        >
          <p
            role={error ? 'alert' : 'status'}
            className={cx(
              // text-balance – перенесённые строки ровные и не упираются в кнопки.
              'min-w-0 flex-1 pr-4 text-[13px] text-balance',
              // На узком экране без ошибки текст только для чтения с экрана – кнопкам нужно место.
              error ? 'text-danger' : 'text-muted max-sm:sr-only',
            )}
          >
            {error ?? message}
          </p>
          <Button onClick={onReset}>Отменить</Button>
          {/* Кнопка не меняется во время сохранения – ход показывает надпись над блоком. */}
          <Button disabled={disabled ?? false} type="submit" variant="primary" icon={icon}>
            {submitLabel}
          </Button>
        </div>
      </div>
    </Reveal>
  );
}
