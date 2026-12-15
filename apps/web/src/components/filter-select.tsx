import { Check, ChevronDown } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef } from 'react';
import { POPOVER_ITEM_RADIUS, popoverPosition, popoverSurface, usePopover } from './popover.tsx';
import { cx } from './ui.tsx';

export interface FilterOption {
  value: string;
  label: string;
}

interface FilterSelectProps {
  /** «Этап», «Статус» – подпись таблетки, пока ничего не выбрано. */
  label: string;
  value: string;
  /** Первый вариант – «все» (пустое значение): сбрасывает фильтр. */
  options: FilterOption[];
  onChange: (value: string) => void;
  /** Внутри блока (белая карточка) – серый фон, а не белый, как на странице. */
  onCard?: boolean;
}

/** Таблетка фильтра на странице списка: и кнопка, и выбранное значение. */
const FILTER_PILL =
  'flex h-9 max-w-64 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-[13px] ' +
  'whitespace-nowrap transition-colors duration-100 select-none';

const filterPillTone = (active: boolean, onCard: boolean) =>
  active
    ? 'border-accent/40 bg-accent-soft text-accent-text hover:border-accent/60'
    : cx(
        'border-transparent text-muted hover:text-fg aria-expanded:text-fg',
        onCard ? 'bg-sunken' : 'bg-surface',
      );

/**
 * Фильтр списка: узкая кнопка с подписью («Этап ▾»), выбранное – в ней же («Этап: Счёт»).
 * Широкий только выпадающий список. Клавиатура – как у меню: стрелки, Home/End, Esc.
 */
export function FilterSelect({
  label,
  value,
  options,
  onChange,
  onCard = false,
}: FilterSelectProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { open, placement, align, show, hide: close } = usePopover(triggerRef, menuRef);
  const menuId = useId();
  const selected = value === '' ? undefined : options.find((option) => option.value === value);

  const hide = (returnFocus = false) => {
    close();
    if (returnFocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    const menu = menuRef.current;
    if (!open || !menu) return;
    (
      menu.querySelector<HTMLElement>('[aria-checked="true"]') ??
      menu.querySelector<HTMLElement>('[role="menuitemradio"]')
    )?.focus();
    const onPointerDown = (event: Event) => {
      const target = event.target as Node;
      if (!menu.contains(target) && !triggerRef.current?.contains(target)) close();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, close]);

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    const index = items.indexOf(document.activeElement as HTMLElement);
    const focus = (to: number) => {
      event.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    };
    switch (event.key) {
      case 'ArrowDown':
        return focus(index + 1);
      case 'ArrowUp':
        return focus(index - 1);
      case 'Home':
        return focus(0);
      case 'End':
        return focus(items.length - 1);
      case 'Escape':
        event.preventDefault();
        return hide(true);
      case 'Tab':
        return hide();
    }
  };

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => (open ? hide() : show())}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            show();
          }
        }}
        className={cx(FILTER_PILL, filterPillTone(selected !== undefined, onCard))}
      >
        <span className="truncate">
          {label}
          {selected && <span className="font-medium">: {selected.label}</span>}
        </span>
        <ChevronDown
          aria-hidden
          size={14}
          strokeWidth={1.75}
          className={cx(
            'inline-arrow shrink-0 transition-transform duration-150',
            open && 'rotate-180',
          )}
        />
      </button>
      <div
        ref={menuRef}
        id={menuId}
        role="menu"
        aria-label={label}
        inert={!open}
        onKeyDown={onMenuKeyDown}
        className={cx(
          popoverSurface(open),
          'max-h-80 w-64 overflow-y-auto',
          popoverPosition(placement, align),
        )}
      >
        {options.map((option) => {
          const checked = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="menuitemradio"
              aria-checked={checked}
              tabIndex={-1}
              onPointerMove={(event) => {
                if (document.activeElement !== event.currentTarget) event.currentTarget.focus();
              }}
              onClick={() => {
                hide(true);
                onChange(option.value);
              }}
              className={cx(
                POPOVER_ITEM_RADIUS,
                'flex w-full cursor-pointer items-center gap-2 px-2.5 py-2 text-left text-sm text-fg outline-none transition-colors duration-100 hover:bg-row-hover focus-visible:bg-row-hover',
              )}
            >
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {checked && (
                <Check aria-hidden size={14} strokeWidth={2} className="shrink-0 text-accent" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
