import {
  schemeProblem,
  type Stage,
  type TemplateStage,
  type TemplateStageInput,
} from '@webmotiv/shared';
import { ChevronRight, GitBranch, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../../components/button.tsx';
import { Checkbox, CHECKLIST } from '../../components/checkbox.tsx';
import { Dialog } from '../../components/dialog.tsx';
import { GripHandle, SortableList } from '../../components/sortable.tsx';
import { cx } from '../../components/ui.tsx';
import { executorsLabel } from '../stages/executor-picker.tsx';
import { StagePickerDialog } from './stage-picker-dialog.tsx';

interface Transition {
  next: number[];
  toArchive: boolean;
}

/** Этап схемы в редакторе: переходы «по порядку» пересчитываются при перестановке. */
export interface SchemeRow {
  stageId: number;
  transition: 'auto' | Transition;
}

/** Переход «по порядку»: на следующий этап списка, с последнего – в архив. */
function linear(rows: SchemeRow[], index: number): Transition {
  const following = rows[index + 1];
  return following
    ? { next: [following.stageId], toArchive: false }
    : { next: [], toArchive: true };
}

const sameTransition = (a: Transition, b: Transition) =>
  a.toArchive === b.toArchive && [...a.next].sort().join() === [...b.next].sort().join();

function resolved(rows: SchemeRow[], index: number): Transition {
  const row = rows[index];
  return !row || row.transition === 'auto' ? linear(rows, index) : row.transition;
}

/** Схема с сервера – в строки редактора: совпадающие с порядком переходы – «по порядку». */
export function rowsFromTemplate(stages: TemplateStage[]): SchemeRow[] {
  const rows: SchemeRow[] = stages.map((stage) => ({
    stageId: stage.id,
    transition: { next: stage.next, toArchive: stage.toArchive },
  }));
  return rows.map((row, index) =>
    row.transition !== 'auto' && sameTransition(row.transition, linear(rows, index))
      ? { ...row, transition: 'auto' }
      : row,
  );
}

/** Строки редактора – в запрос: переходы «по порядку» раскрываются. */
export function rowsToInput(rows: SchemeRow[]): TemplateStageInput[] {
  return rows.map((row, index) => ({ stageId: row.stageId, ...resolved(rows, index) }));
}

/** Что не так со схемой – те же правила, что на сервере. */
export function rowsProblem(rows: SchemeRow[], library: Stage[]): string | null {
  if (rows.length === 0) return null;
  const names = new Map(library.map((stage) => [stage.id, stage.name]));
  return schemeProblem(
    rowsToInput(rows).map((row) => ({ id: row.stageId, next: row.next, toArchive: row.toArchive })),
    (id) => names.get(id) ?? '',
  );
}

interface TemplateStagesEditorProps {
  rows: SchemeRow[];
  onChange: (rows: SchemeRow[]) => void;
  /** Библиотека этапов – для названий и исполнителей. */
  library: Stage[];
}

/**
 * Этапы схемы: порядок – перетаскиванием, у каждого – куда можно перейти дальше. Несколько
 * переходов – развилка: исполнитель выберет, куда отправить заказ.
 */
export function TemplateStagesEditor({ rows, onChange, library }: TemplateStagesEditorProps) {
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const byId = new Map(library.map((stage) => [stage.id, stage]));
  const items = rows.map((row, index) => ({
    key: String(row.stageId),
    row,
    stage: byId.get(row.stageId),
    transition: resolved(rows, index),
  }));
  const problem = rowsProblem(rows, library);
  const editingIndex = rows.findIndex((row) => row.stageId === editing);

  const remove = (stageId: number) =>
    onChange(
      rows
        .filter((row) => row.stageId !== stageId)
        .map((row) =>
          row.transition === 'auto'
            ? row
            : {
                ...row,
                transition: {
                  ...row.transition,
                  next: row.transition.next.filter((id) => id !== stageId),
                },
              },
        ),
    );

  return (
    <div className="flex flex-col gap-2">
      {items.length === 0 ? (
        <p className="px-1 py-2 text-[13px] text-subtle">
          Добавьте этапы в том порядке, в каком идёт заказ.
        </p>
      ) : (
        <SortableList
          items={items}
          getId={(item) => item.key}
          onReorder={(next) => onChange(next.map((item) => item.row))}
          className="-my-1.5"
          itemClassName={(dragging, index) =>
            cx(
              'rounded-xl',
              index > 0 &&
                !dragging &&
                'before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-line',
              dragging && 'bg-surface px-2 shadow-[0_0_24px_#0000006e]',
            )
          }
        >
          {(item, index, handle) => (
            <div className="flex items-start gap-1.5 py-2.5">
              <GripHandle handle={handle} label={`Переместить этап «${item.stage?.name ?? ''}»`} />
              <span className="tabular grid size-8 shrink-0 place-items-center rounded-lg bg-sunken text-[13px] font-medium text-muted">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 px-1.5">
                <span className="flex min-w-0 items-end gap-0.5">
                  {item.stage ? (
                    <Link
                      to={`/stages/${item.row.stageId}`}
                      className="truncate text-sm font-medium text-fg hover:text-accent"
                    >
                      {item.stage.name}
                    </Link>
                  ) : (
                    <span className="text-sm text-danger">Этап удалён</span>
                  )}
                  <TransitionText
                    transition={item.transition}
                    auto={item.row.transition === 'auto'}
                    nameOf={(id) => byId.get(id)?.name ?? 'этап удалён'}
                  />
                </span>
                {item.stage && (
                  <span className="block truncate text-xs text-subtle">
                    {executorsLabel(item.stage.executors)}
                  </span>
                )}
              </span>
              <Button
                variant="ghost"
                icon={GitBranch}
                aria-label={`Куда дальше после «${item.stage?.name ?? ''}»`}
                title="Куда дальше"
                onClick={() => setEditing(item.row.stageId)}
              />
              <Button
                variant="ghost"
                icon={X}
                aria-label={`Убрать этап «${item.stage?.name ?? ''}» из схемы`}
                title="Убрать из схемы"
                onClick={() => remove(item.row.stageId)}
              />
            </div>
          )}
        </SortableList>
      )}
      {problem && <p className="px-1 text-[13px] text-danger">{problem}</p>}
      <div className={cx(items.length > 0 && 'pt-1')}>
        <Button variant="ghost" icon={Plus} onClick={() => setPicking(true)}>
          Добавить этапы
        </Button>
      </div>
      <StagePickerDialog
        open={picking}
        onClose={() => setPicking(false)}
        selected={rows.map((row) => row.stageId)}
        onAdd={(stage) => onChange([...rows, { stageId: stage.id, transition: 'auto' }])}
      />
      {editingIndex >= 0 && (
        <TransitionDialog
          rows={rows}
          index={editingIndex}
          nameOf={(id) => byId.get(id)?.name ?? 'Этап удалён'}
          onClose={() => setEditing(null)}
          onSave={(transition) => {
            onChange(
              rows.map((row, index) =>
                index === editingIndex
                  ? {
                      ...row,
                      transition: sameTransition(transition, linear(rows, index))
                        ? 'auto'
                        : transition,
                    }
                  : row,
              ),
            );
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

/** «› Оплата», «› Развилка», «› В архив». */
function TransitionText({
  transition,
  auto,
  nameOf,
}: {
  transition: Transition;
  auto: boolean;
  nameOf: (id: number) => string;
}) {
  const targets = [...transition.next.map(nameOf), ...(transition.toArchive ? ['В архив'] : [])];
  const fork = targets.length > 1;
  return (
    <span
      title={fork ? targets.join(' или ') : undefined}
      className={cx(
        'flex min-w-0 shrink items-center pb-px text-xs',
        auto ? 'text-subtle' : 'text-accent-text',
      )}
    >
      <ChevronRight aria-hidden size={14} strokeWidth={1.75} className="inline-arrow shrink-0" />
      <span className="truncate">
        {targets.length === 0 ? 'некуда' : fork ? 'Развилка' : targets[0]}
      </span>
    </span>
  );
}

function TransitionDialog({
  rows,
  index,
  nameOf,
  onClose,
  onSave,
}: {
  rows: SchemeRow[];
  index: number;
  nameOf: (id: number) => string;
  onClose: () => void;
  onSave: (transition: Transition) => void;
}) {
  const current = rows[index];
  const [value, setValue] = useState<Transition>(() => resolved(rows, index));
  const toggle = (id: number, on: boolean) =>
    setValue({
      ...value,
      next: on ? [...value.next, id] : value.next.filter((item) => item !== id),
    });
  const empty = value.next.length === 0 && !value.toArchive;

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Куда дальше после «${current ? nameOf(current.stageId) : ''}»`}
      description="Если выбрать несколько – исполнитель решит, куда отправить заказ, когда нажмёт «Готово»."
      actions={
        <>
          <Button className="mr-auto" variant="ghost" onClick={() => setValue(linear(rows, index))}>
            По порядку
          </Button>
          <Button variant="primary" disabled={empty} onClick={() => onSave(value)}>
            Готово
          </Button>
          <Button onClick={onClose}>Отмена</Button>
        </>
      }
    >
      <div className={cx(CHECKLIST, 'max-h-80 overflow-y-auto')}>
        {rows.map((row, position) =>
          position === index ? null : (
            <Checkbox
              key={row.stageId}
              checked={value.next.includes(row.stageId)}
              onChange={(on) => toggle(row.stageId, on)}
              label={`${position + 1}. ${nameOf(row.stageId)}`}
            />
          ),
        )}
        <Checkbox
          checked={value.toArchive}
          onChange={(toArchive) => setValue({ ...value, toArchive })}
          label="В архив"
          description="Заказ завершён"
        />
      </div>
    </Dialog>
  );
}
