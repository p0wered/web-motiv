import { FILE_ACCEPT, type Order, type OrderFile, type SubOrder } from '@webmotiv/shared';
import { ChevronDown, Download, FilePlus2, FileText, Loader2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { fileUrl, useUploadVersion } from '../../api/orders.ts';
import { Button, buttonClasses } from '../../components/button.tsx';
import { Section } from '../../components/section.tsx';
import { cx, Notice } from '../../components/ui.tsx';
import { formatDateTime, formatFileSize, shortName } from '../../lib/format.ts';
import { FilePreview } from './file-preview.tsx';
import { type DocumentVersions, documentsOf } from './sub-order.ts';

/**
 * Документы подзаказа (REWORK.md §4.7): последние версии со всех этапов, старые версии — только
 * для чтения. Новую версию загружает тот, кто сейчас работает с подзаказом, или ответственный.
 */
export function DocumentsSection({ order, sub }: { order: Order; sub: SubOrder }) {
  const [preview, setPreview] = useState<OrderFile | null>(null);
  const documents = documentsOf(sub.files);
  const stageName = (id: number | null) =>
    order.stages.find((stage) => stage.id === id)?.name ?? '—';

  return (
    <Section
      title="Документы"
      description={
        sub.canEditDocuments
          ? 'Новую версию можно загрузить, пока подзаказ на вашем этапе'
          : undefined
      }
    >
      {documents.length === 0 ? (
        <p className="text-[13px] text-subtle">Документов пока нет.</p>
      ) : (
        <ul className="-my-1 flex flex-col">
          {documents.map((document, index) => (
            <DocumentRow
              key={document.documentId}
              document={document}
              stage={stageName(document.latest.stageId)}
              editable={sub.canEditDocuments}
              divider={index > 0}
              onPreview={setPreview}
            />
          ))}
        </ul>
      )}
      <FilePreview file={preview} onClose={() => setPreview(null)} />
    </Section>
  );
}

function DocumentRow({
  document,
  stage,
  editable,
  divider,
  onPreview,
}: {
  document: DocumentVersions;
  stage: string;
  editable: boolean;
  divider: boolean;
  onPreview: (file: OrderFile) => void;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const upload = useUploadVersion(document.latest.id);
  const { latest, versions } = document;
  const older = versions.slice(1);

  return (
    <li
      className={cx(
        'relative flex flex-col gap-1 py-2',
        divider && 'before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-line',
      )}
    >
      <div className="flex items-start gap-2.5">
        <FileText
          aria-hidden
          size={16}
          strokeWidth={1.75}
          className="mt-0.5 shrink-0 text-subtle"
        />
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onPreview(latest)}
            className="block max-w-full cursor-pointer truncate text-left text-sm text-fg hover:text-accent"
          >
            {latest.name}
          </button>
          <p className="truncate text-xs text-subtle">
            {stage} · {latest.uploadedBy ? shortName(latest.uploadedBy.fullName) : '—'},{' '}
            {formatDateTime(latest.uploadedAt)}
            {latest.version > 1 && ` · версия ${latest.version}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {older.length > 0 && (
            <Button
              variant="ghost"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className="text-[13px] text-muted"
            >
              {older.length === 1 ? 'Прежняя' : `Прежние · ${older.length}`}
              <ChevronDown
                aria-hidden
                size={14}
                strokeWidth={1.75}
                className={cx('transition-transform', open && 'rotate-180')}
              />
            </Button>
          )}
          {editable && (
            <>
              <input
                ref={inputRef}
                type="file"
                accept={FILE_ACCEPT}
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) upload.mutate(file);
                  event.target.value = '';
                }}
              />
              <Button
                variant="ghost"
                icon={upload.isPending ? Loader2 : FilePlus2}
                aria-label={`Новая версия «${latest.name}»`}
                title="Новая версия"
                disabled={upload.isPending}
                className={cx(upload.isPending && '[&_svg]:animate-spin')}
                onClick={() => inputRef.current?.click()}
              />
            </>
          )}
          <a
            href={fileUrl(latest.id)}
            download
            aria-label={`Скачать «${latest.name}»`}
            title="Скачать"
            className={buttonClasses({ variant: 'ghost', square: true })}
          >
            <Download aria-hidden size={15} strokeWidth={1.75} />
          </a>
        </div>
      </div>
      {open && older.length > 0 && (
        <ul className="ml-6 flex flex-col gap-0.5 rounded-lg bg-sunken p-1.5">
          {older.map((file) => (
            <li key={file.id} className="flex items-center gap-2 px-1.5 py-1">
              <span className="tabular w-8 shrink-0 text-xs text-subtle">в. {file.version}</span>
              <button
                type="button"
                onClick={() => onPreview(file)}
                className="min-w-0 flex-1 cursor-pointer truncate text-left text-[13px] text-fg hover:text-accent"
              >
                {file.name}
              </button>
              <span className="hidden shrink-0 text-xs text-subtle sm:block">
                {formatFileSize(file.size)} · {formatDateTime(file.uploadedAt)}
              </span>
              <a
                href={fileUrl(file.id)}
                download
                aria-label={`Скачать версию ${file.version}`}
                title="Скачать"
                className="text-subtle hover:text-accent"
              >
                <Download aria-hidden size={14} strokeWidth={1.75} />
              </a>
            </li>
          ))}
        </ul>
      )}
      {upload.isError && <Notice tone="error">{upload.error.message}</Notice>}
    </li>
  );
}
