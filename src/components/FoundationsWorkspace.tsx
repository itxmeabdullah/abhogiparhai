import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from 'react';
import { ChevronDown, ChevronUp, FolderPlus, Search, Trash2 } from 'lucide-react';
import { useDocumentIngestion } from '../hooks/useDocumentIngestion';
import { apiFetch, ClientApiError } from '../lib/apiClient';
import type {
  Citation,
  Course,
  HealthResponse,
  StudyDocument,
  UsageSummary,
} from '../types/domain';
import { DocumentList } from './DocumentList';
import { DocumentUploader } from './DocumentUploader';
import { QaPanel } from './QaPanel';
import { useToast } from './ToastProvider';

const LazyQuizPanel = lazy(() =>
  import('./QuizPanel').then((m) => ({ default: m.QuizPanel })),
);

const LazyDocumentInspectionModal = lazy(() =>
  import('./DocumentInspectionModal').then((m) => ({
    default: m.DocumentInspectionModal,
  })),
);

const LazyCommandSearchModal = lazy(() =>
  import('./CommandSearchModal').then((m) => ({
    default: m.CommandSearchModal,
  })),
);

function PanelSkeleton() {
  return (
    <div aria-busy="true" className="space-y-3 py-2">
      <div className="h-24 animate-pulse rounded-xl border border-slate-200 bg-slate-50" />
      <div className="h-32 animate-pulse rounded-xl border border-slate-200 bg-slate-50" />
    </div>
  );
}

type WorkspaceTab = 'qa' | 'quiz' | 'documents';

interface FoundationsWorkspaceProps {
  userEmail: string;
  usage: UsageSummary | null;
  health: HealthResponse | null;
  onUsageChange: (usage: UsageSummary) => void;
  onNavigatePricing: () => void;
}

export function FoundationsWorkspace({
  userEmail,
  usage,
  health,
  onUsageChange,
  onNavigatePricing,
}: FoundationsWorkspaceProps) {
  const { pushToast } = useToast();
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [documents, setDocuments] = useState<StudyDocument[]>([]);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('qa');
  const [activeCitation, setActiveCitation] = useState<Citation | null>(null);
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [mobileCoursesOpen, setMobileCoursesOpen] = useState<boolean>(false);
  const [loadingCourses, setLoadingCourses] = useState<boolean>(true);
  const [loadingDocs, setLoadingDocs] = useState<boolean>(false);
  const [submittingCourse, setSubmittingCourse] = useState<boolean>(false);
  const [title, setTitle] = useState<string>('');
  const [code, setCode] = useState<string>('');

  const loadCourses = useCallback(async () => {
    setLoadingCourses(true);
    try {
      const data = await apiFetch<{ courses: Course[] }>('/api/courses');
      setCourses(data.courses);
      setSelectedCourseId((prev) =>
        prev && data.courses.some((c) => c.id === prev)
          ? prev
          : data.courses[0]?.id ?? null,
      );
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Failed to load courses',
        description:
          err instanceof ClientApiError
            ? err.message
            : 'Could not load your courses.',
        onRetry: () => void loadCourses(),
      });
    } finally {
      setLoadingCourses(false);
    }
  }, [pushToast]);

  const loadDocuments = useCallback(
    async (courseId: string) => {
      setLoadingDocs(true);
      try {
        const data = await apiFetch<{ documents: StudyDocument[] }>(
          `/api/courses/${courseId}/documents`,
        );
        setDocuments(data.documents);
      } catch (err: unknown) {
        pushToast({
          tone: 'error',
          title: 'Failed to load documents',
          description:
            err instanceof ClientApiError
              ? err.message
              : 'Could not load course documents.',
          onRetry: () => void loadDocuments(courseId),
        });
      } finally {
        setLoadingDocs(false);
      }
    },
    [pushToast],
  );

  useEffect(() => {
    void loadCourses();
  }, [loadCourses]);

  useEffect(() => {
    if (!selectedCourseId) {
      setDocuments([]);
      return;
    }
    void loadDocuments(selectedCourseId);
  }, [selectedCourseId, loadDocuments]);

  // Global Ctrl+K / Cmd+K quick search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleDocumentMutated = useCallback((doc: StudyDocument) => {
    setDocuments((prev) => {
      const exists = prev.some((d) => d.id === doc.id);
      const next = exists
        ? prev.map((d) => (d.id === doc.id ? doc : d))
        : [doc, ...prev];
      if (!exists) {
        setCourses((courseList) =>
          courseList.map((c) =>
            c.id === doc.courseId
              ? { ...c, documentCount: (c.documentCount ?? 0) + 1 }
              : c,
          ),
        );
      }
      return next;
    });
  }, []);

  const ingestion = useDocumentIngestion({
    courseId: selectedCourseId,
    usage,
    onUsageChange,
    onDocumentMutated: handleDocumentMutated,
    onErrorToast: (toastTitle, description, onRetry) =>
      pushToast({ tone: 'error', title: toastTitle, description, onRetry }),
    onWarningToast: (toastTitle, description) =>
      pushToast({ tone: 'warning', title: toastTitle, description }),
    onInfoToast: (toastTitle, description) =>
      pushToast({ tone: 'success', title: toastTitle, description }),
  });

  const handleCreateCourse = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;

    setSubmittingCourse(true);
    try {
      const data = await apiFetch<{ course: Course }>('/api/courses', {
        method: 'POST',
        body: { title: trimmedTitle, code: code.trim() },
      });
      setCourses((prev) => [data.course, ...prev]);
      setSelectedCourseId(data.course.id);
      setActiveTab('documents');
      setMobileCoursesOpen(false);
      setTitle('');
      setCode('');
      pushToast({
        tone: 'success',
        title: 'Course created',
        description: `${data.course.title} is ready for your PDFs.`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Could not create course',
        description:
          err instanceof ClientApiError ? err.message : 'Unexpected error.',
        onRetry: () => void handleCreateCourse(e),
      });
    } finally {
      setSubmittingCourse(false);
    }
  };

  const handleDeleteCourse = useCallback(
    async (course: Course) => {
      try {
        await apiFetch<{ deleted: boolean }>(`/api/courses/${course.id}`, {
          method: 'DELETE',
        });
        setCourses((prev) => {
          const next = prev.filter((item) => item.id !== course.id);
          setSelectedCourseId((current) =>
            current === course.id ? next[0]?.id ?? null : current,
          );
          return next;
        });
        pushToast({
          tone: 'info',
          title: 'Course deleted',
          description: `${course.title} was removed.`,
        });
      } catch (err: unknown) {
        pushToast({
          tone: 'error',
          title: 'Delete failed',
          description:
            err instanceof ClientApiError ? err.message : 'Unexpected error.',
        });
      }
    },
    [pushToast],
  );

  const handleDeleteDocument = useCallback(
    async (doc: StudyDocument) => {
      try {
        await apiFetch<{ deleted: boolean }>(`/api/documents/${doc.id}`, {
          method: 'DELETE',
        });
        setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
        setCourses((prev) =>
          prev.map((c) =>
            c.id === doc.courseId
              ? { ...c, documentCount: Math.max(0, (c.documentCount ?? 1) - 1) }
              : c,
          ),
        );
        pushToast({
          tone: 'info',
          title: 'Document deleted',
          description: `${doc.title} and its indexed chunks were removed.`,
        });
      } catch (err: unknown) {
        pushToast({
          tone: 'error',
          title: 'Could not delete document',
          description:
            err instanceof ClientApiError ? err.message : 'Unexpected error.',
        });
      }
    },
    [pushToast],
  );

  const handleJumpToDocuments = useCallback(() => {
    setActiveTab('documents');
  }, []);

  const handleSelectCourseFromSearch = useCallback((courseId: string) => {
    setSelectedCourseId(courseId);
    setMobileCoursesOpen(false);
  }, []);

  const handleSelectDocumentFromSearch = useCallback((doc: StudyDocument) => {
    setSelectedCourseId(doc.courseId);
    setMobileCoursesOpen(false);
    if (doc.status === 'ready') {
      setActiveCitation({
        documentId: doc.id,
        documentTitle: doc.title,
        page: 1,
        quote: '',
      });
    } else {
      setActiveTab('documents');
    }
  }, []);

  const activeCourse = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) ?? null,
    [courses, selectedCourseId],
  );

  const readyDocCount = useMemo(
    () => documents.filter((d) => d.status === 'ready').length,
    [documents],
  );

  const needsOcrCount = useMemo(
    () => documents.filter((d) => d.scannedPages.length > 0).length,
    [documents],
  );

  return (
    <main className="mx-auto grid max-w-7xl gap-4 px-3 py-4 sm:gap-6 sm:px-6 sm:py-6 lg:grid-cols-[272px_1fr]">
      {/* Mobile-only compact course & search controls so study tabs stay above the fold */}
      <div className="flex items-center gap-2 lg:hidden">
        <button
          type="button"
          aria-expanded={mobileCoursesOpen}
          onClick={() => setMobileCoursesOpen((prev) => !prev)}
          className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-left text-sm font-medium text-slate-900"
        >
          <span className="truncate">
            {activeCourse ? activeCourse.title : `Courses (${courses.length})`}
          </span>
          {mobileCoursesOpen ? (
            <ChevronUp className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          aria-label="Search courses and PDFs"
          onClick={() => setSearchOpen(true)}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Search className="h-4 w-4" aria-hidden="true" />
          <span>Search</span>
        </button>
      </div>

      {/* Sidebar: Courses (collapsible on mobile, always visible on desktop) */}
      <aside
        className={`${
          mobileCoursesOpen ? 'block' : 'hidden'
        } rounded-xl border border-slate-200 bg-white p-4 lg:block`}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Your courses</h2>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {courses.length}
          </span>
        </div>

        {/* Desktop quick search trigger */}
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="mt-3 hidden min-h-[40px] w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-500 transition-colors hover:border-slate-300 hover:bg-white hover:text-slate-800 lg:flex"
        >
          <span className="inline-flex items-center gap-2">
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            Search courses &amp; PDFs
          </span>
          <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
            Ctrl K
          </kbd>
        </button>

        <form onSubmit={(e) => void handleCreateCourse(e)} className="mt-4 space-y-2.5">
          <div>
            <label htmlFor="course-title" className="sr-only">
              Course title
            </label>
            <input
              id="course-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Operating Systems"
              required
              maxLength={140}
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
            />
          </div>
          <div className="flex gap-2">
            <label htmlFor="course-code" className="sr-only">
              Course code (optional)
            </label>
            <input
              id="course-code"
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="CS-301 (optional)"
              maxLength={32}
              className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={submittingCourse || !title.trim()}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              Add
            </button>
          </div>
        </form>

        <div className="mt-5 border-t border-slate-100 pt-4">
          {loadingCourses ? (
            <div className="space-y-2">
              <div className="h-11 animate-pulse rounded-lg bg-slate-100" />
              <div className="h-11 animate-pulse rounded-lg bg-slate-100" />
            </div>
          ) : courses.length === 0 ? (
            <p className="text-xs leading-relaxed text-slate-500">
              No courses yet. Create your first course above to start uploading PDFs.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {courses.map((course) => {
                const selected = course.id === selectedCourseId;
                return (
                  <li key={course.id} className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCourseId(course.id);
                        setMobileCoursesOpen(false);
                      }}
                      className={`flex min-h-[44px] min-w-0 flex-1 flex-col justify-center rounded-lg px-3 py-2 text-left transition-colors ${
                        selected
                          ? 'bg-emerald-50 text-emerald-950'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate text-sm font-medium">{course.title}</span>
                      <span className="mt-0.5 text-xs text-slate-500">
                        {course.code ? `${course.code} · ` : ''}
                        <span className="font-mono tabular-nums">
                          {course.documentCount ?? 0}
                        </span>{' '}
                        {course.documentCount === 1 ? 'file' : 'files'}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete course ${course.title}`}
                      onClick={() => void handleDeleteCourse(course)}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* Main Course Panel */}
      <section className="min-w-0 space-y-5 rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
        {/* Single grounding status area + workspace tabs */}
        <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold text-slate-900 sm:text-xl">
              {activeCourse ? activeCourse.title : 'Select or create a course'}
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              {activeCourse ? (
                <>
                  Grounded on{' '}
                  <span className="font-mono font-medium text-slate-800 tabular-nums">
                    {readyDocCount}/{documents.length}
                  </span>{' '}
                  indexed PDFs
                  {needsOcrCount > 0 && (
                    <span className="text-amber-700">
                      {' · '}
                      {needsOcrCount} with scanned pages
                    </span>
                  )}
                </>
              ) : (
                `Signed in as ${userEmail}`
              )}
              {usage && (
                <>
                  {' · '}
                  <span className="font-mono tabular-nums">
                    {usage.remaining}/{usage.limit}
                  </span>{' '}
                  questions left today
                </>
              )}
            </p>
          </div>

          {activeCourse && (
            <div
              role="tablist"
              aria-label="Course study mode"
              className="grid w-full grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 sm:flex sm:w-auto sm:shrink-0"
            >
              {(
                [
                  { id: 'qa', label: 'Ask Q&A' },
                  { id: 'quiz', label: 'Quiz' },
                  { id: 'documents', label: `Docs (${documents.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={activeTab === tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`min-h-[40px] shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors sm:min-h-[36px] sm:px-3 ${
                    activeTab === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {!activeCourse ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-5 text-sm text-slate-600">
            <p>
              Create a course to upload your lecture slides, handouts, and past papers.
            </p>
            <button
              type="button"
              onClick={() => setMobileCoursesOpen(true)}
              className="mt-3 inline-flex min-h-[44px] items-center rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 lg:hidden"
            >
              Create your first course
            </button>
            {health && !health.geminiConfigured && (
              <p className="mt-2 text-xs text-amber-800">
                Note: Server GEMINI_API_KEY is not configured yet.
              </p>
            )}
          </div>
        ) : activeTab === 'qa' ? (
          <QaPanel
            key={`qa-${activeCourse.id}`}
            courseId={activeCourse.id}
            documents={documents}
            onInspectCitation={setActiveCitation}
            onJumpToDocuments={handleJumpToDocuments}
            onUsageChange={onUsageChange}
            onNavigatePricing={onNavigatePricing}
          />
        ) : activeTab === 'quiz' ? (
          <Suspense fallback={<PanelSkeleton />}>
            <LazyQuizPanel
              key={`quiz-${activeCourse.id}`}
              courseId={activeCourse.id}
              documents={documents}
              usage={usage}
              onInspectCitation={setActiveCitation}
              onJumpToDocuments={handleJumpToDocuments}
              onUsageChange={onUsageChange}
              onNavigatePricing={onNavigatePricing}
            />
          </Suspense>
        ) : (
          <div className="space-y-6">
            <DocumentUploader
              disabled={!activeCourse}
              tasks={ingestion.tasks}
              ocrLimitError={ingestion.ocrLimitError}
              onDismissOcrLimitError={ingestion.clearOcrLimitError}
              onFilesSelected={(files) => void ingestion.uploadFiles(files)}
              onDismissTask={ingestion.dismissTask}
              onNavigatePricing={onNavigatePricing}
            />

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Course material</h2>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {documents.length} {documents.length === 1 ? 'document' : 'documents'}
                </span>
              </div>

              <DocumentList
                documents={documents}
                loading={loadingDocs}
                ocrProgress={ingestion.ocrProgress}
                hasLocalFile={ingestion.hasLocalFile}
                onRunOcr={(doc, file) => void ingestion.runOcrForDocument(doc, file)}
                onDeleteDocument={(doc) => void handleDeleteDocument(doc)}
              />
            </div>
          </div>
        )}
      </section>

      {activeCitation && (
        <Suspense fallback={null}>
          <LazyDocumentInspectionModal
            citation={activeCitation}
            onClose={() => setActiveCitation(null)}
          />
        </Suspense>
      )}

      {searchOpen && (
        <Suspense fallback={null}>
          <LazyCommandSearchModal
            open={searchOpen}
            courses={courses}
            documents={documents}
            activeCourseId={selectedCourseId}
            onClose={() => setSearchOpen(false)}
            onSelectCourse={handleSelectCourseFromSearch}
            onSelectDocument={handleSelectDocumentFromSearch}
          />
        </Suspense>
      )}
    </main>
  );
}
