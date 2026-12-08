import { useRef, useState, type DragEvent } from 'react';
import { AlertTriangle, CheckCircle2, FileUp, Loader2, X } from 'lucide-react';
import type { UploadTaskItem } from '../hooks/useDocumentIngestion';

interface DocumentUploaderProps {
  disabled: boolean;
  tasks: UploadTaskItem[];
  ocrLimitError?: string | null;
  onDismissOcrLimitError?: () => void;
  onFilesSelected: (files: FileList | File[]) => void;
  onDismissTask: (localId: string) => void;
  onNavigatePricing: () => void;
}

export function DocumentUploader({
  disabled,
  tasks,
  ocrLimitError,
  onDismissOcrLimitError,
  onFilesSelected,
  onDismissTask,
  onNavigatePricing,
}: DocumentUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (disabled) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFilesSelected(e.dataTransfer.files);
    }
  };

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`rounded-xl border border-dashed p-5 transition-colors ${
          disabled
            ? 'border-slate-200 bg-slate-50 opacity-70'
            : dragging
              ? 'border-emerald-600 bg-emerald-50/50'
              : 'border-slate-300 bg-slate-50/60 hover:border-emerald-500 hover:bg-white'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          disabled={disabled}
          aria-label="Upload PDF slides, notes, or past papers"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onFilesSelected(e.target.files);
              e.target.value = '';
            }
          }}
          className="sr-only"
        />

        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
              <FileUp className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-medium text-slate-900">
                Upload PDF slides, lecture notes, or past papers
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
                Extracted per page in your browser and indexed in compact batches so 40+
                page decks upload cleanly. Scanned pages are detected automatically.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
          >
            Choose PDFs
          </button>
        </div>
      </div>

      {ocrLimitError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <span>{ocrLimitError}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onNavigatePricing}
              className="inline-flex min-h-[36px] items-center rounded-md bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700"
            >
              Upgrade to Pro
            </button>
            {onDismissOcrLimitError && (
              <button
                type="button"
                aria-label="Dismiss OCR limit notice"
                onClick={onDismissOcrLimitError}
                className="flex h-7 w-7 items-center justify-center rounded text-amber-700 hover:bg-amber-100"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {tasks.length > 0 && (
        <ul aria-label="Upload progress" className="space-y-2">
          {tasks.map((task) => {
            const isWorking =
              task.phase === 'extracting' ||
              task.phase === 'uploading' ||
              task.phase === 'ocr';
            const isLimit = Boolean(task.limitReached);
            return (
              <li
                key={task.localId}
                className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                  isLimit
                    ? 'border-amber-200 bg-amber-50/70 text-amber-950'
                    : task.phase === 'error'
                      ? 'border-red-200 bg-red-50/50 text-red-900'
                      : task.phase === 'needs_ocr'
                        ? 'border-amber-200 bg-amber-50/60 text-amber-950'
                        : 'border-slate-200 bg-white text-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    {isWorking ? (
                      <Loader2
                        className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-600"
                        aria-hidden="true"
                      />
                    ) : task.phase === 'error' || task.phase === 'needs_ocr' ? (
                      <AlertTriangle
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isLimit || task.phase === 'needs_ocr'
                            ? 'text-amber-600'
                            : 'text-red-600'
                        }`}
                        aria-hidden="true"
                      />
                    ) : (
                      <CheckCircle2
                        className="h-3.5 w-3.5 shrink-0 text-emerald-600"
                        aria-hidden="true"
                      />
                    )}
                    <span className="truncate font-medium">{task.fileName}</span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {task.percent}%
                    </span>
                    {!isWorking && (
                      <button
                        type="button"
                        aria-label={`Dismiss ${task.fileName} status`}
                        onClick={() => onDismissTask(task.localId)}
                        className="flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                  <p className={isLimit ? 'text-amber-950' : 'text-slate-600'}>
                    {task.error ?? task.detail}
                  </p>
                  {isLimit && (
                    <button
                      type="button"
                      onClick={onNavigatePricing}
                      className="inline-flex min-h-[34px] shrink-0 items-center rounded-md bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700"
                    >
                      Upgrade to Pro
                    </button>
                  )}
                </div>

                {isWorking && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full bg-emerald-600 transition-all duration-150"
                      style={{ width: `${Math.min(100, Math.max(4, task.percent))}%` }}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
