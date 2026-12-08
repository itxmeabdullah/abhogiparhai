import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleChunksPerDocument, type SampleableChunkRow } from './quizApi.ts';

function makeDocChunks(docId: string, pageCount: number): SampleableChunkRow[] {
  return Array.from({ length: pageCount }, (_, i) => ({
    id: `${docId}-p${i + 1}`,
    documentId: docId,
    page: i + 1,
    chunkIndex: 0,
  }));
}

test('sampleChunksPerDocument covers every document and both early & late pages across multi-doc decks', () => {
  const rows: SampleableChunkRow[] = [
    ...makeDocChunks('doc-a', 100),
    ...makeDocChunks('doc-b', 100),
    ...makeDocChunks('doc-c', 100),
  ];

  const sampled = sampleChunksPerDocument(rows, 14);
  assert.equal(sampled.length, 14);

  const byDoc = new Map<string, SampleableChunkRow[]>();
  for (const row of sampled) {
    const list = byDoc.get(row.documentId) ?? [];
    list.push(row);
    byDoc.set(row.documentId, list);
  }

  // Every selected document must be represented
  assert.deepEqual(Array.from(byDoc.keys()).sort(), ['doc-a', 'doc-b', 'doc-c']);

  // Every document must include both early (page 1) and late (page 100) pages
  for (const [docId, items] of byDoc.entries()) {
    assert.ok(items.length >= 4, `Expected >=4 chunks for ${docId}, got ${items.length}`);
    const pages = items.map((r) => r.page);
    assert.equal(Math.min(...pages), 1, `Expected page 1 in ${docId}`);
    assert.equal(Math.max(...pages), 100, `Expected page 100 in ${docId}`);
  }
});

test('sampleChunksPerDocument spans full range of a single long deck beyond page 120', () => {
  const rows = makeDocChunks('doc-long', 250);
  const sampled = sampleChunksPerDocument(rows, 14);

  assert.equal(sampled.length, 14);
  assert.equal(sampled[0]?.page, 1);
  assert.equal(sampled[sampled.length - 1]?.page, 250);

  // Strictly increasing pages with no duplicates
  for (let i = 1; i < sampled.length; i += 1) {
    assert.ok((sampled[i]?.page ?? 0) > (sampled[i - 1]?.page ?? 0));
  }
});

test('sampleChunksPerDocument redistributes leftover budget from tiny docs to larger docs', () => {
  const rows: SampleableChunkRow[] = [
    ...makeDocChunks('doc-tiny', 2),
    ...makeDocChunks('doc-big-1', 80),
    ...makeDocChunks('doc-big-2', 80),
  ];

  const sampled = sampleChunksPerDocument(rows, 14);
  assert.equal(sampled.length, 14);

  const countFor = (id: string) => sampled.filter((r) => r.documentId === id).length;
  assert.equal(countFor('doc-tiny'), 2);
  assert.equal(countFor('doc-big-1'), 6);
  assert.equal(countFor('doc-big-2'), 6);
});

test('sampleChunksPerDocument returns all rows when total is within limit and samples evenly when >14 docs', () => {
  const small = [...makeDocChunks('doc-1', 3), ...makeDocChunks('doc-2', 4)];
  assert.equal(sampleChunksPerDocument(small, 14).length, 7);

  const manyDocs: SampleableChunkRow[] = [];
  for (let i = 1; i <= 20; i += 1) {
    manyDocs.push(...makeDocChunks(`doc-${String(i).padStart(2, '0')}`, 5));
  }
  const sampledMany = sampleChunksPerDocument(manyDocs, 14);
  assert.equal(sampledMany.length, 14);
  const distinctDocs = new Set(sampledMany.map((r) => r.documentId));
  assert.equal(distinctDocs.size, 14);
  assert.ok(distinctDocs.has('doc-01'));
  assert.ok(distinctDocs.has('doc-20'));
});
