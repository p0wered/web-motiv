import { useLayoutEffect, useRef, useState } from 'react';
import { cx } from './ui.tsx';

export interface Segment<T extends string> {
  value: T;
  label: string;
  /** Число справа от подписи (например, сколько записей в архиве). */
  count?: number;
}

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  segments: readonly Segment<T>[];
  onChange: (value: T) => void;
  /** text – без дорожки и подложки: выбранный пункт акцентным цветом, высотой в строку. */
  variant?: 'pill' | 'text';
  /**
   * Переключатель в карточке или диалоге: их фон – surface, как у дорожки, и она сливается.
   * Тогда дорожка – sunken, а подложка выбранного – светлее неё.
   */
  onCard?: boolean;
  /** Дорожка во всю ширину контейнера, пункты делят её поровну – как в диалоге финансов. */
  fullWidth?: boolean;
}

interface Thumb {
  left: number;
  width: number;
}

/** Переключатель видов списка: «Активные · Архив». Подложка переезжает к выбранному. */
export function Segmented<T extends string>({
  label,
  value,
  segments,
  onChange,
  variant = 'pill',
  onCard = false,
  fullWidth = false,
}: SegmentedProps<T>) {
  const pill = variant === 'pill';
  const buttons = useRef(new Map<T, HTMLButtonElement>());
  const [thumb, setThumb] = useState<Thumb | null>(null);
  // Первое появление подложки – без перелёта из нулевой позиции.
  const [animated, setAnimated] = useState(false);

  useLayoutEffect(() => {
    const button = buttons.current.get(value);
    if (!button) return;
    // Ширина кнопок меняется вместе с числом в архиве, поэтому подложку пересчитываем и при ресайзе.
    // offsetLeft/offsetWidth округляются до целых пикселей, а ширина подписи дробная –
    // из-за этого подложка недотягивала до края на долю пикселя. Берём точные размеры.
    const measure = () => {
      const rect = button.getBoundingClientRect();
      const track = button.parentElement;
      // Подложка позиционируется от внутреннего края рамки, поэтому вычитаем её толщину.
      const left = track ? rect.left - track.getBoundingClientRect().left - track.clientLeft : 0;
      setThumb({ left, width: rect.width });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(button);
    return () => observer.disconnect();
  }, [value, segments]);

  useLayoutEffect(() => {
    if (thumb && !animated) {
      const frame = requestAnimationFrame(() => setAnimated(true));
      return () => cancelAnimationFrame(frame);
    }
  }, [thumb, animated]);

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx(
        'relative flex shrink-0',
        pill
          ? cx(
              'h-9 items-stretch rounded-xl p-0.75',
              // self-start – в колонке формы дорожка по ширине пунктов, а не растянута.
              onCard ? 'bg-sunken' : 'bg-surface',
              onCard && !fullWidth && 'self-start',
            )
          : 'items-center gap-3',
      )}
    >
      {pill && thumb && (
        <span
          aria-hidden
          style={{ width: thumb.width, transform: `translateX(${thumb.left}px)` }}
          className={cx(
            // Скругление – радиус дорожки (12px) минус её отступ (3px): углы идут параллельно.
            'pointer-events-none absolute inset-y-0.75 left-0 rounded-[9px] dark:bg-line',
            onCard ? 'bg-surface' : 'bg-sunken',
            animated &&
              'transition-[transform,width] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none',
          )}
        />
      )}
      {segments.map((segment) => {
        const active = segment.value === value;
        return (
          <button
            key={segment.value}
            ref={(node) => {
              if (node) buttons.current.set(segment.value, node);
              else buttons.current.delete(segment.value);
            }}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(segment.value)}
            className={cx(
              'relative flex cursor-pointer gap-1.5 text-sm transition-colors duration-150',
              // В text число стоит на одной базовой линии с подписью: по центру мелкие цифры
              // садятся выше слова.
              pill ? 'items-center rounded-[9px] px-3' : 'items-baseline rounded-sm',
              fullWidth && 'flex-1 basis-0 justify-center',
              active
                ? pill
                  ? 'text-fg'
                  : 'text-accent-text'
                : cx(pill ? 'text-muted' : 'text-subtle', 'hover:text-fg'),
            )}
          >
            {/* Под подписью – невидимая копия жирным: ширина кнопки не меняется
                при выборе, и соседние элементы не сдвигаются. */}
            <span className="grid justify-items-center">
              <span aria-hidden className="invisible col-start-1 row-start-1 font-medium">
                {segment.label}
              </span>
              <span className={cx('col-start-1 row-start-1', active && 'font-medium')}>
                {segment.label}
              </span>
            </span>
            {segment.count !== undefined && segment.count > 0 && (
              // В text число – цветом и жирностью подписи; ширину держит та же невидимая копия.
              <span className={cx('tabular text-xs', pill ? 'text-subtle' : 'grid')}>
                {!pill && (
                  <span aria-hidden className="invisible col-start-1 row-start-1 font-medium">
                    {segment.count}
                  </span>
                )}
                <span className={cx('col-start-1 row-start-1', !pill && active && 'font-medium')}>
                  {segment.count}
                </span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
