import assert from 'node:assert/strict';
import test from 'node:test';
import type { Course, StudyDocument } from '../types/domain';
import { filterWorkspaceItems } from './searchFilter';

const COURSES: Course[] = [
  {
    id: 'c-os',
    userId: 'u-1',
    title: 'Operating Systems',
    code: 'CS-301',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    documentCount: 2,
  },
  {
    id: 'c-db',
    userId: 'u-1',
    title: 'Database Systems',
    code: 'CS-304',
    createdAt: '2026-01-02T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z',
    documentCount: 1,
  },
];

const DOCS: StudyDocument[] = [
  {
    id: 'd-deadlocks',
    courseId: 'c-os',
    userId: 'u-1',
    title: 'Lecture 07 Deadlocks and Semaphores.pdf',
    fileName: 'Lecture 07 Deadlocks and Semaphores.pdf',
    pageCount: 42,
    status: 'ready',
    scannedPages: [],
    errorMessage: null,
    createdAt: '2026-01-03T00:00:00Z',
    updatedAt: '2026-01-03T00:00:00Z',
  },
  {
    id: 'd-midterm',
    courseId: 'c-os',
    userId: 'u-1',
    title: 'Past Paper Midterm 2024 Scanned.pdf',
    fileName: 'Past Paper Midterm 2024 Scanned.pdf',
    pageCount: 6,
    status: 'needs_ocr',
    scannedPages: [1, 2, 3, 4, 5, 6],
    errorMessage: null,
    createdAt: '2026-01-04T00:00:00Z',
    updatedAt: '2026-01-04T00:00:00Z',
  },
];

test('filterWorkspaceItems returns active course first when query is empty', () => {
  const results = filterWorkspaceItems(COURSES, DOCS, 'c-os', '');
  assert.equal(results.length, 4);
  assert.equal(results[0]?.id, 'c-os');
  assert.equal(results[0]?.kind, 'course');
});

test('filterWorkspaceItems matches course by code and prioritizes exact match', () => {
  const results = filterWorkspaceItems(COURSES, DOCS, 'c-os', 'cs-304');
  assert.equal(results.length, 1);
  assert.equal(results[0]?.id, 'c-db');
  assert.equal(results[0]?.kind, 'course');
});

test('filterWorkspaceItems matches multi-token document titles regardless of punctuation', () => {
  const results = filterWorkspaceItems(COURSES, DOCS, 'c-os', 'deadlocks semaphores');
  assert.equal(results.length, 1);
  assert.equal(results[0]?.id, 'd-deadlocks');
  assert.equal(results[0]?.kind, 'document');
});

test('filterWorkspaceItems returns empty array when nothing matches', () => {
  const results = filterWorkspaceItems(COURSES, DOCS, 'c-os', 'quantum mechanics');
  assert.equal(results.length, 0);
});
