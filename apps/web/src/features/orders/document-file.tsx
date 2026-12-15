import { fileExtension, type OrderFile } from '@webmotiv/shared';
import { Download, FileText } from 'lucide-react';
import type { ReactNode } from 'react';
import { fileUrl } from '../../api/orders.ts';
import { buttonClasses } from '../../components/button.tsx';
import { formatDateTime, formatFileSize } from '../../lib/format.ts';

function documentIconColor(name: string) {
  switch (fileExtension(name)) {
    case 'pdf':
      return 'text-red-600 dark:text-red-400';
    case 'doc':
    case 'docx':
      return 'text-[#185abd] dark:text-[#69b4ff]';
    case 'xls':
    case 'xlsx':
      return 'text-green-700 dark:text-green-400';
    default:
      return 'text-subtle';
  }
}

export function DocumentFile({
  file,
  onPreview,
  actions,
  versionCount,
}: {
  file: OrderFile;
  onPreview: (file: OrderFile) => void;
  actions?: ReactNode;
  versionCount: number;
}) {
  return (
    <div className="relative min-w-0">
      <div className="flex min-w-0 items-center gap-2 rounded-lg bg-sunken py-1 pr-1 pl-2.5">
        <FileText
          aria-hidden
          size={16}
          strokeWidth={1.75}
          className={`shrink-0 ${documentIconColor(file.name)}`}
        />
        <button
          type="button"
          onClick={() => onPreview(file)}
          className="min-w-0 flex-1 cursor-pointer truncate text-left text-sm text-fg transition-colors duration-120 ease-out after:absolute after:inset-0 hover:text-accent motion-reduce:transition-none"
          title={[file.name, file.uploadedBy?.fullName, formatDateTime(file.uploadedAt)]
            .filter(Boolean)
            .join(' · ')}
        >
          {file.name}
          {versionCount > 1 && <span className="sr-only">, доступно версий: {versionCount}</span>}
        </button>
        <span className="tabular shrink-0 text-xs text-subtle">{formatFileSize(file.size)}</span>
        <div className="relative flex shrink-0 items-center gap-1">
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
      </div>
      {versionCount > 1 && <div aria-hidden className="mx-2 h-2 rounded-b-[6px] bg-[#1c1c1c]" />}
    </div>
  );
}
