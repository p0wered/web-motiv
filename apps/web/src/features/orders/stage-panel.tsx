import {
  type DirectoryUser,
  missingRequiredFields,
  type Order,
  type OrderFile,
  type OrderStage,
  type SubOrder,
} from '@webmotiv/shared';
import { CheckCheck, Save, Undo2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { isApiError } from '../../api/client.ts';
import { useForward, useOrder, useReturn, useSaveStage } from '../../api/orders.ts';
import { Button } from '../../components/button.tsx';
import { Dialog } from '../../components/dialog.tsx';
import { Radio } from '../../components/radio.tsx';
import { SaveBar } from '../../components/save-bar.tsx';
import { SaveStatus, Section } from '../../components/section.tsx';
import { TextArea } from '../../components/textarea.tsx';
import { cx, Field, Notice } from '../../components/ui.tsx';
import { formatDateTime, shortName } from '../../lib/format.ts';
import { type Draft, draftChanged, fromDraft, toDraft } from './field-draft.ts';
import { FieldInput } from './field-input.tsx';
import { FieldValueText } from './field-value.tsx';
import { FileField } from './file-field.tsx';
import { FilePreview } from './file-preview.tsx';
import { completedBy, documentsOf, nextOptions, stageState } from './sub-order.ts';

const VERSION_CONFLICT = 'version_conflict';

interface StagePanelProps {
  order: Order;
  sub: SubOrder;
  stage: OrderStage;
  users: DirectoryUser[];
  /** Подзаказ ушёл с этапа – карточка переключается на его новое положение. */
  onMoved: () => void;
  /** Просмотр – поля сеткой в две колонки, подпись над значением: для широкой колонки. */
  readGrid?: boolean;
}

/** Исполнители этапа заказа: ответственный – по имени. */
export function stageExecutorsText(order: Order, stage: OrderStage): string {
  return [
    ...(stage.executors.responsible
      ? [`ответственный (${shortName(order.responsible.fullName)})`]
      : []),
    ...stage.executors.roles.map((role) => role.name),
    ...stage.executors.users.map((user) => shortName(user.fullName)),
  ].join(', ');
}

function stageMeta(order: Order, sub: SubOrder, stage: OrderStage): string {
  const executors = stageExecutorsText(order, stage);
  const state = stageState(sub, stage.id);
  if (state === 'active') return `Сейчас: ${executors}`;
  const done = completedBy(sub, stage.id);
  if (state === 'done' && done) {
    return `Выполнено: ${done.user?.fullName ?? 'сотрудник'}, ${formatDateTime(done.at)}`;
  }
  return `Исполнители: ${executors}`;
}

/** Выбранный этап подзаказа: работа на нём (если он сейчас ваш) или просмотр. */
export function StagePanel({
  order,
  sub,
  stage,
  users,
  onMoved,
  readGrid = false,
}: StagePanelProps) {
  const values = sub.values[stage.id] ?? {};
  // В полях – последние версии документов; старые – в блоке «Документы».
  const files = documentsOf(sub.files.filter((file) => file.stageId === stage.id)).map(
    (document) => document.latest,
  );
  // key в родителе – по подзаказу и этапу: при переходе черновик начинается заново.
  const [draft, setDraft] = useState<Draft>(() => toDraft(stage.fields, values));
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [dialog, setDialog] = useState<'forward' | 'return' | null>(null);
  const [preview, setPreview] = useState<OrderFile | null>(null);
  const save = useSaveStage(sub.id, stage.id);
  const forward = useForward(sub.id);
  const back = useReturn(sub.id);
  const refetch = useOrder(order.id).refetch;

  const editable = sub.canAct && sub.currentStageId === stage.id;
  const dirty = editable && draftChanged(stage.fields, draft, values);
  const serverErrors = {
    ...(isApiError(save.error, 422) ? save.error.fields : {}),
    ...(isApiError(forward.error, 422) ? forward.error.fields : {}),
  };
  const errors = { ...serverErrors, ...clientErrors };
  const conflict = [save.error, forward.error, back.error].some(
    (error) => isApiError(error, 409) && error.code === VERSION_CONFLICT,
  );
  const returnTo = order.stages.find((item) => item.id === sub.returnToStageId);

  const fileCounts = new Map<string, number>();
  for (const file of files) {
    if (file.fieldId) fileCounts.set(file.fieldId, (fileCounts.get(file.fieldId) ?? 0) + 1);
  }
  const missing = missingRequiredFields(stage.fields, values, fileCounts);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const { values: next, errors: problems } = fromDraft(stage.fields, draft);
    setClientErrors(problems);
    if (Object.keys(problems).length > 0) return;
    save.mutate(
      { version: sub.version, values: next },
      {
        onSuccess: (updated) => {
          const fresh = updated.subOrders.find((item) => item.id === sub.id);
          setDraft(toDraft(stage.fields, fresh?.values[stage.id] ?? {}));
          setSavedAt(Date.now());
        },
      },
    );
  };

  /** После конфликта – свежий заказ с сервера, черновик этапа – по нему. */
  const reload = async () => {
    save.reset();
    forward.reset();
    back.reset();
    const fresh = (await refetch()).data?.subOrders.find((item) => item.id === sub.id);
    setDraft(toDraft(stage.fields, fresh?.values[stage.id] ?? {}));
  };

  const doneBlocked = dirty
    ? 'Сначала сохраните изменения'
    : missing.length > 0
      ? `Заполните: ${missing.map((field) => field.label).join(', ')}`
      : null;
  const moveError = [forward.error, back.error].find(
    (error) => error && !isApiError(error, 422) && !conflict,
  );

  return (
    <form onSubmit={submit} noValidate>
      <Section
        title={stage.name}
        description={stageMeta(order, sub, stage)}
        aside={
          editable ? (
            <div className="flex items-center gap-2">
              <SaveStatus savedAt={savedAt} pending={save.isPending} />
              {returnTo && (
                <Button
                  icon={Undo2}
                  disabled={dirty || back.isPending}
                  title={
                    dirty ? 'Сначала сохраните изменения' : `Вернуть на этап «${returnTo.name}»`
                  }
                  onClick={() => setDialog('return')}
                >
                  Вернуть
                </Button>
              )}
              <Button
                variant="primary"
                icon={CheckCheck}
                disabled={doneBlocked !== null || forward.isPending}
                title={doneBlocked ?? 'Отметить этап выполненным'}
                onClick={() => setDialog('forward')}
              >
                Готово
              </Button>
            </div>
          ) : undefined
        }
        bar={
          editable ? (
            <SaveBar
              open={dirty}
              error={
                Object.keys(errors).length > 0
                  ? 'Проверьте выделенные поля.'
                  : save.error && !conflict
                    ? save.error.message
                    : undefined
              }
              submitLabel="Сохранить"
              icon={Save}
              onReset={() => {
                save.reset();
                setClientErrors({});
                setDraft(toDraft(stage.fields, values));
              }}
            />
          ) : undefined
        }
      >
        <div className="flex flex-col gap-4">
          {stage.description && <p className="text-[13px] text-muted">{stage.description}</p>}
          {conflict && (
            <div className="flex flex-wrap items-center gap-3">
              <Notice tone="error">Заказ уже изменил другой сотрудник.</Notice>
              <Button onClick={() => void reload()}>Обновить</Button>
            </div>
          )}
          {moveError && <Notice tone="error">{moveError.message}</Notice>}
          {isApiError(forward.error, 422) && !forward.error.fields.toStageId && (
            <Notice tone="error">{forward.error.message}</Notice>
          )}

          {stage.fields.length === 0 && (
            <p className="text-[13px] text-subtle">
              {editable ? 'Полей нет – когда этап выполнен, нажмите «Готово».' : 'Полей нет.'}
            </p>
          )}

          {editable ? (
            stage.fields.map((field) =>
              field.type === 'file' ? (
                <FileField
                  key={field.id}
                  subOrderId={sub.id}
                  stageId={stage.id}
                  field={field}
                  files={files.filter((file) => file.fieldId === field.id)}
                  editable
                  onPreview={setPreview}
                  error={errors[field.id]}
                />
              ) : (
                <FieldInput
                  key={field.id}
                  field={field}
                  value={draft[field.id] ?? ''}
                  onChange={(value) => {
                    setClientErrors((current) =>
                      Object.fromEntries(
                        Object.entries(current).filter(([key]) => key !== field.id),
                      ),
                    );
                    setDraft((current) => ({ ...current, [field.id]: value }));
                  }}
                  error={errors[field.id]}
                  users={users}
                />
              ),
            )
          ) : (
            <dl
              className={readGrid ? 'grid gap-x-6 gap-y-3 sm:grid-cols-2' : 'flex flex-col gap-3'}
            >
              {stage.fields.map((field) => (
                <div
                  key={field.id}
                  className={
                    readGrid
                      ? cx(
                          'flex min-w-0 flex-col gap-0.5',
                          (field.type === 'textarea' || field.type === 'file') && 'sm:col-span-2',
                        )
                      : 'flex flex-wrap gap-x-6 gap-y-0.5'
                  }
                >
                  <dt className={cx('text-[13px] text-subtle', !readGrid && 'w-44 shrink-0')}>
                    {field.label}
                  </dt>
                  <dd className="min-w-0 flex-1 text-sm text-fg">
                    {field.type === 'file' ? (
                      <FileField
                        subOrderId={sub.id}
                        stageId={stage.id}
                        field={field}
                        files={files.filter((file) => file.fieldId === field.id)}
                        editable={false}
                        onPreview={setPreview}
                        hideLabel
                      />
                    ) : (
                      <FieldValueText field={field} value={values[field.id]} users={users} />
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </Section>

      {dialog === 'forward' && (
        <ForwardDialog
          order={order}
          stage={stage}
          pending={forward.isPending}
          error={isApiError(forward.error, 422) ? forward.error.fields.toStageId : undefined}
          onClose={() => setDialog(null)}
          onConfirm={(toStageId) =>
            forward.mutate(
              { version: sub.version, toStageId },
              {
                onSuccess: () => {
                  setDialog(null);
                  onMoved();
                },
                onError: (error) => {
                  if (!isApiError(error, 422) || !error.fields.toStageId) setDialog(null);
                },
              },
            )
          }
        />
      )}
      {dialog === 'return' && returnTo && (
        <ReturnDialog
          target={returnTo.name}
          pending={back.isPending}
          onClose={() => setDialog(null)}
          onConfirm={(comment) =>
            back.mutate(
              { version: sub.version, comment },
              {
                onSuccess: () => {
                  setDialog(null);
                  onMoved();
                },
                onError: () => setDialog(null),
              },
            )
          }
        />
      )}
      <FilePreview file={preview} onClose={() => setPreview(null)} />
    </form>
  );
}

/** «Готово»: один путь дальше – подтверждение; развилка – выбор, куда отправить. */
function ForwardDialog({
  order,
  stage,
  pending,
  error,
  onClose,
  onConfirm,
}: {
  order: Order;
  stage: OrderStage;
  pending: boolean;
  error: string | undefined;
  onClose: () => void;
  onConfirm: (toStageId: number | null) => void;
}) {
  const options = nextOptions(order, stage);
  const only = options.length === 1 ? options[0] : undefined;
  // undefined – ещё не выбрано; null – архив.
  const [choice, setChoice] = useState<number | null | undefined>(only?.id);

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Этап «${stage.name}» выполнен?`}
      description={
        only
          ? only.id === null
            ? 'Подзаказ уйдёт в архив – заказ по нему завершён.'
            : `Подзаказ перейдёт на этап «${only.name}». Вернуть его сюда сможет исполнитель того этапа.`
          : 'Куда отправить подзаказ дальше?'
      }
      actions={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            autoFocus={only !== undefined}
            disabled={pending || choice === undefined}
            onClick={() => choice !== undefined && onConfirm(choice)}
          >
            Готово
          </Button>
        </>
      }
    >
      {!only && (
        <div role="radiogroup" aria-label="Куда дальше" className="-m-1.5 flex flex-col">
          {options.map((option) => (
            <Radio
              key={option.id ?? 'archive'}
              name="next-stage"
              checked={choice === option.id}
              onSelect={() => setChoice(option.id)}
              label={option.name}
            />
          ))}
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </Dialog>
  );
}

function ReturnDialog({
  target,
  pending,
  onClose,
  onConfirm,
}: {
  target: string;
  pending: boolean;
  onClose: () => void;
  onConfirm: (comment: string) => void;
}) {
  const [comment, setComment] = useState('');
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Вернуть на этап «${target}»?`}
      description="Этап снова откроется у его исполнителя. Заполненное на обоих этапах сохранится."
      actions={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" disabled={pending} onClick={() => onConfirm(comment.trim())}>
            Вернуть
          </Button>
        </>
      }
    >
      <Field label="Причина">
        {({ id }) => (
          <TextArea
            id={id}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            autoFocus
          />
        )}
      </Field>
    </Dialog>
  );
}
