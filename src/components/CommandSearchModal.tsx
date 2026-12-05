import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, FolderOpen, Search, X } from 'lucide-react';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { filterWorkspaceItems, type WorkspaceSearchItem } from '../lib/searchFilter';
import type { Course, StudyDocument } from '../types/domain';

interface CommandSearchModalProps {
  open: boolean;
  courses: readonly Course[];
  documents: readonly StudyDocument[];
  activeCourseId: string | null;
  onClose: () => void;
  onSelectCourse: (courseId: string) => void;
  onSelectDocument: (doc: StudyDocument) => void;
}

export function CommandSearchModal({
  open,
  courses,
  documents,
  activeCourseId,
  onClose,
  onSelectCourse,
  onSelectDocument,
}: CommandSearchModalProps) {
  const [query, setQuery] = useState<string>('');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const debouncedQuery = useDebouncedValue(query, 180);

  const items = useMemo(
    () => filterWorkspaceItems(courses, documents, activeCourseId, debouncedQuery, 12),
    [courses, documents, activeCourseId, debouncedQuery],
  );

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [debouncedQuery]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (items.length === 0 ? 0 : (prev + 1) % items.length));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          items.length === 0 ? 0 : (prev - 1 + items.length) % items.length,
        );
        return;
      }
      if (e.key === 'Enter' && items.length > 0) {
        e.preventDefault();
        const chosen = items[activeIndex] ?? items[0];
        if (chosen) {
          handlePick(chosen);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handlePick = (item: WorkspaceSearchItem) => {
    if (item.kind === 'course') {
      onSelectCourse(item.courseId);
    } else if (item.document) {
      onSelectDocument(item.document);
    }
    onClose();
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Search courses and documents"
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/45 px-3 pt-16 backdrop-blur-[1px] sm:px-4 sm:pt-24"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <label htmlFor="workspace-command-search" className="sr-only">
            Search your courses and PDFs
          </label>
          <input
            ref={inputRef}
            id="workspace-command-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search courses or uploaded PDFs..."
            className="min-h-[40px] w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            aria-label="Close search"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {items.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-slate-500">
              No matching courses or documents in the current course.
            </p>
          ) : (
            <ul role="listbox" aria-label="Search results" className="space-y-1">
              {items.map((item, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <li key={`${item.kind}-${item.id}`} role="option" aria-selected={isActive}>
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handlePick(item)}
                      className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                        isActive ? 'bg-emerald-50 text-emerald-950' : 'text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <div
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${
                          isActive
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {item.kind === 'course' ? (
                          <FolderOpen className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <FileText className="h-4 w-4" aria-hidden="true" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{item.title}</p>
                        <p className="truncate text-xs text-slate-500">{item.subtitle}</p>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-slate-400">
                        {item.kind === 'course' ? 'Course' : 'PDF'}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50 px-3.5 py-2 text-[11px] text-slate-500">
          <span>Use ↑ ↓ and Enter to jump</span>
          <span className="font-mono">Esc to close</span>
        </div>
      </div>
    </div>
  );
}
