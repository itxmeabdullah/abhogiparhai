import type { Course, StudyDocument } from '../types/domain';

export interface WorkspaceSearchItem {
  kind: 'course' | 'document';
  id: string;
  courseId: string;
  title: string;
  subtitle: string;
  score: number;
  document?: StudyDocument;
  course?: Course;
}

function normalizeQuery(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreField(text: string, normalizedQuery: string, tokens: readonly string[]): number {
  const hay = normalizeQuery(text);
  if (!hay) return 0;
  if (hay === normalizedQuery) return 100;
  if (hay.startsWith(normalizedQuery)) return 85;
  if (hay.includes(normalizedQuery)) return 65;

  if (tokens.length > 1 && tokens.every((tok) => hay.includes(tok))) {
    return 45;
  }

  return 0;
}

export function filterWorkspaceItems(
  courses: readonly Course[],
  documents: readonly StudyDocument[],
  activeCourseId: string | null,
  rawQuery: string,
  limit = 12,
): WorkspaceSearchItem[] {
  const query = normalizeQuery(rawQuery);
  const tokens = query ? query.split(' ').filter(Boolean) : [];
  const activeCourse = courses.find((c) => c.id === activeCourseId) ?? null;

  const results: WorkspaceSearchItem[] = [];

  for (const course of courses) {
    const subtitleParts: string[] = [];
    if (course.code) subtitleParts.push(course.code);
    const count = course.documentCount ?? 0;
    subtitleParts.push(`${count} ${count === 1 ? 'PDF' : 'PDFs'}`);

    if (!query) {
      results.push({
        kind: 'course',
        id: course.id,
        courseId: course.id,
        title: course.title,
        subtitle: subtitleParts.join(' · '),
        score: course.id === activeCourseId ? 90 : 70,
        course,
      });
      continue;
    }

    const titleScore = scoreField(course.title, query, tokens);
    const codeScore = course.code ? scoreField(course.code, query, tokens) : 0;
    const best = Math.max(titleScore, codeScore);
    if (best > 0) {
      results.push({
        kind: 'course',
        id: course.id,
        courseId: course.id,
        title: course.title,
        subtitle: subtitleParts.join(' · '),
        score: best + 5,
        course,
      });
    }
  }

  for (const doc of documents) {
    const statusLabel =
      doc.status === 'ready'
        ? 'Indexed'
        : doc.status === 'needs_ocr'
          ? 'Scanned (needs OCR)'
          : doc.status === 'error'
            ? 'Error'
            : 'Indexing';
    const coursePrefix = activeCourse ? `${activeCourse.title} · ` : '';
    const subtitle = `${coursePrefix}${doc.pageCount} ${doc.pageCount === 1 ? 'page' : 'pages'} · ${statusLabel}`;

    if (!query) {
      results.push({
        kind: 'document',
        id: doc.id,
        courseId: doc.courseId,
        title: doc.title,
        subtitle,
        score: 50,
        document: doc,
      });
      continue;
    }

    const docScore = Math.max(
      scoreField(doc.title, query, tokens),
      scoreField(statusLabel, query, tokens),
    );
    if (docScore > 0) {
      results.push({
        kind: 'document',
        id: doc.id,
        courseId: doc.courseId,
        title: doc.title,
        subtitle,
        score: docScore,
        document: doc,
      });
    }
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.title.localeCompare(b.title);
  });

  return results.slice(0, limit);
}
