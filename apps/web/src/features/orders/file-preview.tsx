import { fileExtension, type OrderFile } from '@webmotiv/shared';
import { Download } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { fileUrl } from '../../api/orders.ts';
import { Button, buttonClasses } from '../../components/button.tsx';
import { Dialog } from '../../components/dialog.tsx';
import { Select } from '../../components/select.tsx';
import { Field } from '../../components/ui.tsx';
import { Loading } from '../../components/status.tsx';
import { formatDateTime, formatFileSize } from '../../lib/format.ts';

const DocxView = lazy(() =>
  import('./docx-view.tsx').then((module) => ({ default: module.DocxView })),
);

type PreviewKind = 'pdf' | 'image' | 'docx' | null;

export function previewKind(file: OrderFile): PreviewKind {
  const extension = fileExtension(file.name);
  if (extension === 'pdf') return 'pdf';
  if (['jpg', 'jpeg', 'png'].includes(extension)) return 'image';
  if (extension === 'docx') return 'docx';
  return null;
}

/** Просмотр документа во весь экран; DOC и таблицы браузер не покажет – их только скачать. */
export function FilePreview({
  file,
  onClose,
  versionPicker,
}: {
  file: OrderFile | null;
  onClose: () => void;
  versionPicker?: { versions: OrderFile[]; onSelect: (file: OrderFile) => void } | undefined;
}) {
  const kind = file ? previewKind(file) : null;
  const versionOptions =
    versionPicker?.versions.map((item) => ({
      value: String(item.id),
      label: `№${item.version} · ${formatDateTime(item.uploadedAt)}`,
    })) ?? [];
  return (
    <Dialog
      open={file !== null}
      onClose={onClose}
      size="lg"
      title={file?.name ?? ''}
      description={file ? formatFileSize(file.size) : undefined}
      headerAside={
        file &&
        versionPicker && (
          <div className="ml-auto w-max max-w-full">
            {/* Ширина по самой длинной версии с запасом на отступы и галочку списка. */}
            <span
              aria-hidden
              className="block h-0 overflow-hidden pr-18 text-sm font-medium whitespace-pre"
            >
              {versionOptions.map((option) => option.label).join('\n')}
            </span>
            <Field label="Версия документа">
              {({ id }) => (
                <Select
                  id={id}
                  value={String(file.id)}
                  options={versionOptions}
                  onChange={(id) => {
                    const selected = versionPicker.versions.find((item) => String(item.id) === id);
                    if (selected) versionPicker.onSelect(selected);
                  }}
                />
              )}
            </Field>
          </div>
        )
      }
      actions={
        <>
          {file && (
            <a href={fileUrl(file.id)} download className={buttonClasses({ className: 'mr-auto' })}>
              <Download aria-hidden size={15} strokeWidth={1.75} />
              Скачать
            </a>
          )}
          <Button variant="primary" onClick={onClose}>
            Закрыть
          </Button>
        </>
      }
    >
      <div key={file?.id} className="min-h-0 flex-1">
        {file && kind === 'pdf' && (
          <iframe
            title={file.name}
            src={fileUrl(file.id, true)}
            className="h-full w-full rounded-xl bg-sunken"
          />
        )}
        {file && kind === 'image' && (
          <div className="grid h-full place-items-center overflow-auto rounded-xl bg-sunken p-4">
            <img
              src={fileUrl(file.id, true)}
              alt={file.name}
              className="max-h-full max-w-full object-contain"
            />
          </div>
        )}
        {file && kind === 'docx' && (
          <Suspense fallback={<Loading label="Открываем документ…" />}>
            <DocxView url={fileUrl(file.id, true)} />
          </Suspense>
        )}
        {file && kind === null && (
          <div className="grid h-full place-items-center rounded-xl bg-sunken p-6 text-center text-[13px] text-subtle">
            Этот формат браузер не показывает – скачайте файл.
          </div>
        )}
      </div>
    </Dialog>
  );
}
