import type { OrderFile } from '@webmotiv/shared';
import { Download, FileText } from 'lucide-react';
import type { ReactNode } from 'react';
import { fileUrl } from '../../api/orders.ts';
import { buttonClasses } from '../../components/button.tsx';
import { formatDateTime, formatFileSize } from '../../lib/format.ts';

export function DocumentFile({
  file,
  onPreview,
  actions,
  showVersion = file.version > 1,
}: {
  file: OrderFile;
  onPreview: (file: OrderFile) => void;
  actions?: ReactNode;
  showVersion?: boolean;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg bg-sunken py-1 pr-1 pl-2.5">
      <FileText aria-hidden size={16} strokeWidth={1.75} className="shrink-0 text-subtle" />
      <button
        type="button"
        onClick={() => onPreview(file)}
        className="min-w-0 flex-1 cursor-pointer truncate text-left text-sm text-fg hover:text-accent"
        title={[file.name, file.uploadedBy?.fullName, formatDateTime(file.uploadedAt)]
          .filter(Boolean)
          .join(' · ')}
      >
        {file.name}
      </button>
      <span className="tabular shrink-0 text-xs text-subtle">
        {showVersion ? `в. ${file.version}` : formatFileSize(file.size)}
      </span>
      <a
        href={fileUrl(file.id)}
        download
        aria-label={`Скачать «${file.name}»`}
        title="Скачать"
        className={buttonClasses({ variant: 'ghost', square: true })}
      >
        <Download aria-hidden size={15} strokeWidth={1.75} />
      </a>
      {actions}
    </div>
  );
}
