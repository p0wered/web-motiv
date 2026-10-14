import { plural, type Stage, type Template } from '@webmotiv/shared';
import { Plus, Save } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { isApiError } from '../../api/client.ts';
import { useStages } from '../../api/stages.ts';
import {
  useCreateTemplate,
  useDeleteTemplate,
  useTemplates,
  useUpdateTemplate,
} from '../../api/templates.ts';
import { Badge } from '../../components/badge.tsx';
import { TextInput } from '../../components/input.tsx';
import { Page } from '../../components/page.tsx';
import { SaveBar } from '../../components/save-bar.tsx';
import { SaveStatus, Section } from '../../components/section.tsx';
import { LoadError, Loading } from '../../components/status.tsx';
import { TextArea } from '../../components/textarea.tsx';
import { Field, Notice } from '../../components/ui.tsx';
import { ArchiveSection } from '../catalog/archive-section.tsx';
import {
  rowsFromTemplate,
  rowsProblem,
  rowsToInput,
  type SchemeRow,
  TemplateStagesEditor,
} from './template-stages-editor.tsx';

const BACK = { to: '/templates', label: 'Схемы' };

const barError = (error: Error | null) =>
  !error ? undefined : isApiError(error, 422) ? 'Проверьте выделенные поля.' : error.message;

const formErrors = (error: Error | null) => (isApiError(error, 422) ? error.fields : {});

const STAGES_DESCRIPTION =
  'По порядку – как обычно идёт заказ. Где путь разветвляется, укажите, куда можно перейти дальше';

interface Info {
  name: string;
  description: string;
}

function InfoFields({
  value,
  onChange,
  errors,
  autoFocus = false,
}: {
  value: Info;
  onChange: (value: Info) => void;
  errors: Record<string, string>;
  autoFocus?: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Field label="Название" error={errors.name}>
        {({ id, describedBy, invalid }) => (
          <TextInput
            id={id}
            value={value.name}
            onChange={(event) => onChange({ ...value, name: event.target.value })}
            autoFocus={autoFocus}
            aria-describedby={describedBy}
            aria-invalid={invalid}
          />
        )}
      </Field>
      <Field label="Описание" error={errors.description}>
        {({ id, describedBy, invalid }) => (
          <TextArea
            id={id}
            value={value.description}
            onChange={(event) => onChange({ ...value, description: event.target.value })}
            aria-describedby={describedBy}
            aria-invalid={invalid}
          />
        )}
      </Field>
    </div>
  );
}

/** Библиотека этапов нужна редактору для названий и исполнителей. */
function WithLibrary({ children }: { children: (library: Stage[]) => ReactNode }) {
  const stages = useStages();
  if (stages.isPending) return <Loading />;
  if (stages.isError)
    return <LoadError error={stages.error} onRetry={() => void stages.refetch()} />;
  return children(stages.data);
}

export function TemplateNewPage() {
  const navigate = useNavigate();
  const create = useCreateTemplate();
  const [info, setInfo] = useState<Info>({ name: '', description: '' });
  const [rows, setRows] = useState<SchemeRow[]>([]);
  const errors = formErrors(create.error);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (create.isPending) return;
    create.mutate(
      { ...info, stages: rowsToInput(rows) },
      { onSuccess: (template) => navigate(`/templates/${template.id}`, { replace: true }) },
    );
  };

  return (
    <Page title="Новая схема" width="narrow" back={BACK}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-8">
        <Section title="Схема">
          <InfoFields value={info} onChange={setInfo} errors={errors} autoFocus />
        </Section>
        <Section
          title="Этапы"
          description={STAGES_DESCRIPTION}
          bar={
            <SaveBar
              open
              error={errors.stages ?? barError(create.error)}
              submitLabel="Создать схему"
              message="По схеме можно будет создавать заказы"
              icon={Plus}
              onReset={() => navigate('/templates')}
            />
          }
        >
          <WithLibrary>
            {(library) => <TemplateStagesEditor rows={rows} onChange={setRows} library={library} />}
          </WithLibrary>
        </Section>
      </form>
    </Page>
  );
}

function InfoSection({ template }: { template: Template }) {
  const saved = { name: template.name, description: template.description };
  const [info, setInfo] = useState(saved);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const update = useUpdateTemplate(template.id);
  const dirty = info.name !== saved.name || info.description !== saved.description;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (update.isPending) return;
    update.mutate(info, {
      onSuccess: (updated) => {
        setInfo({ name: updated.name, description: updated.description });
        setSavedAt(Date.now());
      },
    });
  };

  return (
    <form onSubmit={submit} noValidate>
      <Section
        title="Схема"
        aside={<SaveStatus savedAt={savedAt} pending={update.isPending} />}
        bar={
          <SaveBar
            open={dirty}
            error={barError(update.error)}
            submitLabel="Сохранить"
            icon={Save}
            onReset={() => {
              update.reset();
              setInfo(saved);
            }}
          />
        }
      >
        <InfoFields value={info} onChange={setInfo} errors={formErrors(update.error)} />
      </Section>
    </form>
  );
}

function StagesSection({ template, library }: { template: Template; library: Stage[] }) {
  const saved = rowsFromTemplate(template.stages);
  const [rows, setRows] = useState(saved);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const update = useUpdateTemplate(template.id);
  const dirty = JSON.stringify(rowsToInput(rows)) !== JSON.stringify(rowsToInput(saved));
  const problem = rowsProblem(rows, library);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (update.isPending || problem) return;
    update.mutate(
      { stages: rowsToInput(rows) },
      {
        onSuccess: (updated) => {
          setRows(rowsFromTemplate(updated.stages));
          setSavedAt(Date.now());
        },
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate>
      <Section
        title="Этапы"
        description={
          template.orderCount > 0
            ? `${STAGES_DESCRIPTION}. Правки действуют на новые заказы – в ${template.orderCount} ${plural(template.orderCount, ['созданном', 'созданных', 'созданных'])} останется прежняя схема`
            : STAGES_DESCRIPTION
        }
        aside={<SaveStatus savedAt={savedAt} pending={update.isPending} />}
        bar={
          <SaveBar
            open={dirty}
            error={problem ?? formErrors(update.error).stages ?? barError(update.error)}
            submitLabel="Сохранить"
            icon={Save}
            onReset={() => {
              update.reset();
              setRows(saved);
            }}
          />
        }
      >
        <TemplateStagesEditor rows={rows} onChange={setRows} library={library} />
      </Section>
    </form>
  );
}

function TemplateArchive({ template }: { template: Template }) {
  const navigate = useNavigate();
  const update = useUpdateTemplate(template.id);
  const remove = useDeleteTemplate(template.id);

  return (
    <ArchiveSection
      noun="схему"
      feminine
      name={template.name}
      archived={template.archived}
      archiveBlocked={null}
      deleteBlocked={
        template.orderCount > 0
          ? 'По схеме уже есть заказы, поэтому удалить её нельзя – только отправить в архив.'
          : null
      }
      onArchive={(archived) => update.mutate({ archived })}
      onDelete={() => remove.mutate(undefined, { onSuccess: () => navigate(BACK.to) })}
      pending={update.isPending || remove.isPending}
      error={update.error?.message ?? remove.error?.message}
    />
  );
}

export function TemplatePage() {
  const id = Number(useParams().id);
  const templates = useTemplates();
  const template = templates.data?.find((item) => item.id === id);

  return (
    <Page
      title={template?.name ?? 'Схема'}
      description={template?.archived && <Badge>В архиве</Badge>}
      width="narrow"
      back={BACK}
    >
      {templates.isPending && <Loading />}
      {templates.isError && (
        <LoadError error={templates.error} onRetry={() => void templates.refetch()} />
      )}
      {templates.data && !template && (
        <Notice tone="error">Схема не найдена – возможно, её удалили.</Notice>
      )}
      {template && (
        <div key={String(template.archived)} className="flex flex-col gap-8">
          <fieldset disabled={template.archived} className="flex min-w-0 flex-col gap-8">
            <InfoSection template={template} />
            <WithLibrary>
              {(library) => <StagesSection template={template} library={library} />}
            </WithLibrary>
          </fieldset>
          <TemplateArchive template={template} />
        </div>
      )}
    </Page>
  );
}
