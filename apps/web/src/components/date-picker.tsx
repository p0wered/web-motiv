import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type KeyboardEvent, useRef, useState } from 'react';
import { POPOVER_ITEM_RADIUS, popoverPosition, popoverSurface, usePopover } from './popover.tsx';
import { focusOnClick, preventSpaceClick, TRIGGER, TriggerChevron } from './select.tsx';
import { cx } from './ui.tsx';

interface DatePickerProps {
  id: string;
  /** «ГГГГ-ММ-ДД» или '' – дата не выбрана. */
  value: string;
  onChange: (value: string) => void;
  /** Можно оставить пустой – в панели есть «Очистить». */
  clearable?: boolean;
  'aria-describedby'?: string | undefined;
  'aria-invalid'?: boolean;
  className?: string;
}

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] as const;
/** Колонки фиксированной ширины (size-9) – и у дней недели, и у чисел: одна сетка, всё по центру. */
const WEEK_ROW = 'grid grid-cols-[repeat(7,2.25rem)] gap-0.5';
const MONTH = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' });
const DAY_LABEL = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const pad = (n: number) => String(n).padStart(2, '0');
const toValue = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

function parse(value: string): Date | null {
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

const addDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/** Сдвиг на месяцы с тем же числом; 31 января + месяц – последний день февраля, а не 3 марта. */
function addMonths(date: Date, months: number) {
  const first = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return new Date(first.getFullYear(), first.getMonth(), Math.min(date.getDate(), last));
}

/** Шесть недель с понедельника – высота панели не прыгает от месяца к месяцу. */
function monthGrid(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = addDays(first, -((first.getDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}

/**
 * Выбор даты: поле как у Select и календарь месяца в выпадающей панели. Фокус остаётся на
 * поле (aria-activedescendant), поэтому подпись Field и клавиатура работают как у списков.
 * С клавиатуры: стрелки – по дням и неделям, PageUp/PageDown – месяц (с Shift – год),
 * Home/End – начало и конец недели, Enter – выбрать, Esc – закрыть.
 */
export function DatePicker({
  id,
  value,
  onChange,
  clearable = false,
  className,
  ...aria
}: DatePickerProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const popover = usePopover(triggerRef, panelRef);
  const selected = parse(value);
  const todayValue = toValue(new Date());
  // Курсор клавиатуры; месяц на экране – его месяц.
  const [active, setActive] = useState(() => selected ?? new Date());
  const activeValue = toValue(active);
  const days = monthGrid(active);
  const cellId = (date: Date) => `${id}-${toValue(date)}`;

  const open = () => {
    setActive(selected ?? new Date());
    popover.show();
  };

  const choose = (date: Date | null) => {
    const next = date ? toValue(date) : '';
    if (next !== value) onChange(next);
    popover.hide();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!popover.open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault();
        open();
      }
      return;
    }
    const move = (date: Date) => {
      event.preventDefault();
      setActive(date);
    };
    const weekday = (active.getDay() + 6) % 7;
    switch (event.key) {
      case 'ArrowLeft':
        return move(addDays(active, -1));
      case 'ArrowRight':
        return move(addDays(active, 1));
      case 'ArrowUp':
        return move(addDays(active, -7));
      case 'ArrowDown':
        return move(addDays(active, 7));
      case 'PageUp':
        return move(addMonths(active, event.shiftKey ? -12 : -1));
      case 'PageDown':
        return move(addMonths(active, event.shiftKey ? 12 : 1));
      case 'Home':
        return move(addDays(active, -weekday));
      case 'End':
        return move(addDays(active, 6 - weekday));
      case 'Enter':
      case ' ':
        event.preventDefault();
        return choose(active);
      case 'Escape':
        event.preventDefault();
        return popover.hide();
      case 'Tab':
        return popover.hide();
    }
  };

  const monthLabel = MONTH.format(active).replace(' г.', '');

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="grid"
        aria-expanded={popover.open}
        aria-controls={`${id}-grid`}
        aria-activedescendant={popover.open ? cellId(active) : undefined}
        {...aria}
        onClick={(event) => {
          focusOnClick(event);
          if (popover.open) popover.hide();
          else open();
        }}
        onKeyDown={onKeyDown}
        onKeyUp={preventSpaceClick}
        onBlur={popover.hide}
        className={cx(TRIGGER, 'tabular', className)}
      >
        {selected ? value.split('-').reverse().join('.') : <span className="text-subtle">–</span>}
        <TriggerChevron />
      </button>

      <div
        ref={panelRef}
        // Клик по дню или стрелке месяца не должен забирать фокус у поля.
        onMouseDown={(event) => event.preventDefault()}
        // Календарь своей ширины, а не во всё поле: popoverClasses растянул бы его (min-w-full).
        className={cx(
          popoverSurface(popover.open),
          popoverPosition(popover.placement, popover.align),
        )}
      >
        <div className="flex items-center justify-between gap-2 pb-1 pl-2.5">
          <span aria-live="polite" className="text-sm font-medium text-fg first-letter:uppercase">
            {monthLabel}
          </span>
          <span className="flex">
            <MonthButton
              label="Предыдущий месяц"
              icon={ChevronLeft}
              onClick={() => setActive(addMonths(active, -1))}
            />
            <MonthButton
              label="Следующий месяц"
              icon={ChevronRight}
              onClick={() => setActive(addMonths(active, 1))}
            />
          </span>
        </div>

        <div id={`${id}-grid`} role="grid" aria-label={monthLabel} className="grid gap-0.5">
          <div role="row" className={WEEK_ROW}>
            {WEEKDAYS.map((day) => (
              <div
                key={day}
                role="columnheader"
                className="grid h-7 place-items-center text-[11px] font-medium text-subtle"
              >
                {day}
              </div>
            ))}
          </div>
          {Array.from({ length: 6 }, (_, week) => (
            <div key={week} role="row" className={WEEK_ROW}>
              {days.slice(week * 7, week * 7 + 7).map((date) => {
                const dateValue = toValue(date);
                const isSelected = dateValue === value;
                const isActive = dateValue === activeValue;
                const isToday = dateValue === todayValue;
                const outside = date.getMonth() !== active.getMonth();
                return (
                  <div
                    key={dateValue}
                    id={cellId(date)}
                    role="gridcell"
                    aria-selected={isSelected}
                    aria-label={DAY_LABEL.format(date)}
                    onMouseMove={() => !isActive && !outside && setActive(date)}
                    onClick={() => choose(date)}
                    className={cx(
                      'tabular relative grid size-9 cursor-pointer place-items-center text-sm transition-colors duration-100',
                      POPOVER_ITEM_RADIUS,
                      isSelected
                        ? 'bg-accent font-medium text-accent-fg'
                        : cx(
                            outside ? 'text-subtle/60' : 'text-fg',
                            isActive && 'bg-row-hover',
                            isToday && 'font-medium text-accent-text',
                          ),
                    )}
                  >
                    {date.getDate()}
                    {/* Сегодня – точкой под числом: видно и на выбранном дне. */}
                    {isToday && (
                      <span
                        aria-hidden
                        className={cx(
                          'absolute bottom-1 size-1 rounded-full',
                          isSelected ? 'bg-accent-fg' : 'bg-accent',
                        )}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        {clearable && value && (
          <div className="mt-1 flex justify-end border-t border-line px-1 pt-1.5">
            <PanelAction onClick={() => choose(null)}>Очистить</PanelAction>
          </div>
        )}
      </div>
    </>
  );
}

/** Кнопки внутри панели не в порядке Tab: фокус на поле, с клавиатуры месяц листают PageUp/PageDown. */
function MonthButton({
  label,
  icon: Icon,
  onClick,
}: {
  label: string;
  icon: typeof ChevronLeft;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      title={label}
      onClick={onClick}
      className="grid size-8 cursor-pointer place-items-center rounded-lg text-subtle transition-colors duration-100 hover:bg-row-hover hover:text-fg"
    >
      <Icon aria-hidden size={16} strokeWidth={1.75} />
    </button>
  );
}

function PanelAction({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      onClick={onClick}
      className="h-8 cursor-pointer rounded-lg px-1.5 text-[13px] font-medium text-accent-text transition-colors duration-100 hover:text-accent"
    >
      {children}
    </button>
  );
}
