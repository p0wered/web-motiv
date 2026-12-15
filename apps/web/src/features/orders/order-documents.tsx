import { FILE_ACCEPT, type Order, type OrderFile } from '@webmotiv/shared';
import { ChevronRight, Ellipsis, Loader2, Paperclip, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { useDeleteFile, useUploadOrderFile, useUploadVersion } from '../../api/orders.ts';
import { Button } from '../../components/button.tsx';
import { ConfirmDialog } from '../../components/dialog.tsx';
import { MenuButton } from '../../components/menu.tsx';
import { Section } from '../../components/section.tsx';
import { Notice } from '../../components/ui.tsx';
import { DocumentFile } from './document-file.tsx';
import { FilePreview } from './file-preview.tsx';
import { documentsOf, type DocumentVersions } from './sub-order.ts';

export function OrderDocuments({ order }: { order: Order }) {
  const upload = useUploadOrderFile(order.id);
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<OrderFile | null>(null);
  const documents = documentsOf(order.files);

  return (
    <Section
      title="Документы заказа"
      aside={
        order.canEditDocuments ? (
          <>
            <input
              ref={inputRef}
              type="file"
              accept={FILE_ACCEPT}
              aria-label="Выбрать документ заказа"
              hidden
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) upload.mutate(file);
              }}
            />
            <Button
              variant="text"
              icon={upload.isPending ? Loader2 : Paperclip}
              disabled={upload.isPending}
              className={upload.isPending ? '[&_svg]:animate-spin' : undefined}
              onClick={() => inputRef.current?.click()}
            >
              {upload.isPending ? 'Загрузка…' : 'Загрузить'}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-2">
        {documents.length === 0 ? (
          <p className="text-[13px] text-subtle">Документов пока нет.</p>
        ) : (
          <ul className="flex min-w-0 flex-col gap-2">
            {documents.map((document) => (
              <li key={document.documentId} className="min-w-0">
                <OrderDocument
                  document={document}
                  editable={order.canEditDocuments}
                  onPreview={setPreview}
                />
              </li>
            ))}
          </ul>
        )}
        {upload.isError && <Notice tone="error">{upload.error.message}</Notice>}
      </div>
      <FilePreview file={preview} onClose={() => setPreview(null)} />
    </Section>
  );
}

function OrderDocument({
  document: { latest, versions },
  editable,
  onPreview,
}: {
  document: DocumentVersions;
  editable: boolean;
  onPreview: (file: OrderFile) => void;
}) {
  const upload = useUploadVersion(latest.id);
  const remove = useDeleteFile();
  const inputRef = useRef<HTMLInputElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <div className="flex flex-col gap-1.5">
      <DocumentFile
        file={latest}
        onPreview={onPreview}
        actions={
          editable &&
          !upload.isPending && (
            <MenuButton
              square
              variant="ghost"
              label={
                <>
                  <Ellipsis aria-hidden size={16} />
                  <span className="sr-only">Действия с документом «{latest.name}»</span>
                </>
              }
              menuLabel={`Действия с документом «${latest.name}»`}
              items={[
                {
                  id: 'version',
                  label: 'Загрузить новую версию',
                  icon: Upload,
                  onSelect: () => inputRef.current?.click(),
                },
                {
                  id: 'delete',
                  label: 'Удалить документ',
                  icon: Trash2,
                  onSelect: () => setConfirmDelete(true),
                },
              ]}
            />
          )
        }
      />
      {editable && (
        <input
          ref={inputRef}
          type="file"
          accept={FILE_ACCEPT}
          aria-label={`Выбрать новую версию «${latest.name}»`}
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) upload.mutate(file);
          }}
        />
      )}
      {versions.length > 1 && (
        <details className="group/versions px-1 text-xs text-subtle">
          <summary className="flex cursor-pointer list-none items-center gap-1">
            <ChevronRight
              aria-hidden
              size={13}
              className="inline-arrow group-open/versions:rotate-90"
            />
            Предыдущие версии
          </summary>
          <ul className="mt-1 flex flex-col gap-1">
            {versions.slice(1).map((file) => (
              <li key={file.id}>
                <DocumentFile file={file} showVersion onPreview={onPreview} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {upload.isPending && (
        <p className="text-xs text-subtle" role="status">
          Загрузка новой версии…
        </p>
      )}
      {upload.isError && <Notice tone="error">{upload.error.message}</Notice>}
      {remove.isError && <Notice tone="error">{remove.error.message}</Notice>}
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Удалить «${latest.name}»?`}
        description="Будут удалены все версии документа."
        confirmLabel="Удалить"
        tone="danger"
        pending={remove.isPending}
        onConfirm={() => remove.mutate(latest.id, { onSettled: () => setConfirmDelete(false) })}
      />
    </div>
  );
}
