import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { FolderPlus, Trash2 } from 'lucide-react';
import { apiFetch, ClientApiError } from '../lib/apiClient';
import { useToast } from './ToastProvider';
import type { Course, HealthResponse, UsageSummary } from '../types/domain';

interface FoundationsWorkspaceProps {
  userEmail: string;
  usage: UsageSummary | null;
  health: HealthResponse | null;
}

export function FoundationsWorkspace({
  userEmail,
  usage,
  health,
}: FoundationsWorkspaceProps) {
  const { pushToast } = useToast();
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [title, setTitle] = useState<string>('');
  const [code, setCode] = useState<string>('');

  const loadCourses = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ courses: Course[] }>('/api/courses');
      setCourses(data.courses);
      setSelectedCourseId((prev) =>
        prev && data.courses.some((c) => c.id === prev)
          ? prev
          : data.courses[0]?.id ?? null,
      );
    } catch (err: unknown) {
      const message =
        err instanceof ClientApiError
          ? err.message
          : 'Could not load your courses.';
      pushToast({
        tone: 'error',
        title: 'Failed to load courses',
        description: message,
        onRetry: () => void loadCourses(),
      });
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadCourses();
  }, [loadCourses]);

  const handleCreateCourse = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;

    setSubmitting(true);
    try {
      const data = await apiFetch<{ course: Course }>('/api/courses', {
        method: 'POST',
        body: { title: trimmedTitle, code: code.trim() },
      });
      setCourses((prev) => [data.course, ...prev]);
      setSelectedCourseId(data.course.id);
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
        onRetry: () => {
          void handleCreateCourse(e);
        },
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteCourse = async (course: Course) => {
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
  };

  const activeCourse = courses.find((c) => c.id === selectedCourseId) ?? null;

  return (
    <main className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[280px_1fr]">
      {/* Sidebar: Courses */}
      <aside className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Your courses</h2>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {courses.length}
          </span>
        </div>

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
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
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
              className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={submitting || !title.trim()}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              Add
            </button>
          </div>
        </form>

        <div className="mt-5 border-t border-slate-100 pt-4">
          {loading ? (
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
                      onClick={() => setSelectedCourseId(course.id)}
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
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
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

      {/* Main Workspace Panel (Batch 1 foundation) */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              {activeCourse ? activeCourse.title : 'Select or create a course'}
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              Signed in as {userEmail}
              {usage && (
                <>
                  {' · '}
                  <span className="font-mono tabular-nums">
                    {usage.remaining}/{usage.limit}
                  </span>{' '}
                  questions left today ({usage.plan})
                </>
              )}
            </p>
          </div>
        </div>

        <div className="mt-6 space-y-4">
          <p className="text-sm leading-relaxed text-slate-600">
            Batch 1 foundations are active: Supabase Google Auth, server-side JWT
            verification, Postgres Row-Level Security, and course management are wired
            end to end. PDF upload &amp; scanned-page OCR arrive in Batch 2, followed by
            grounded Q&amp;A and quizzes in Batch 3.
          </p>

          {health && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
              <p className="font-medium text-slate-900">Server model check</p>
              <p className="mt-1">
                Active embedding model:{' '}
                <code className="font-mono text-slate-900">
                  {health.models.activeEmbeddingModel}
                </code>
              </p>
              {health.models.missingModels.length > 0 && (
                <p className="mt-1 text-amber-700">
                  Missing from models.list(): {health.models.missingModels.join(', ')}
                </p>
              )}
              {health.models.error && (
                <p className="mt-1 text-red-700">{health.models.error}</p>
              )}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
