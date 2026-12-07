import test from 'node:test';
import assert from 'node:assert/strict';
import {
  batchPageNumbersForOcr,
  buildUploadBatches,
  checkUploadChunkBudget,
  chunkPageText,
  countChunksInBatches,
  isScannedPageText,
  MAX_UPLOAD_BATCH_BYTES,
} from './chunking.ts';

test('isScannedPageText flags blank and near-empty pages cleanly', () => {
  assert.equal(isScannedPageText(''), true);
  assert.equal(isScannedPageText('   \n\n  12  '), true);
  assert.equal(
    isScannedPageText(
      'Operating systems schedule processes across CPU cores using preemptive queues.',
    ),
    false,
  );
});

test('chunkPageText preserves page number and splits long text with overlap', () => {
  const paragraph =
    'Virtual memory maps virtual page numbers to physical frames using a page table and TLB cache. ';
  const longText = paragraph.repeat(30); // ~2800 chars
  const chunks = chunkPageText(7, longText, 950, 150);

  assert.ok(chunks.length >= 3);
  for (let i = 0; i < chunks.length; i += 1) {
    assert.equal(chunks[i]?.page, 7);
    assert.equal(chunks[i]?.chunkIndex, i);
    assert.ok((chunks[i]?.content.length ?? 0) <= 950);
  }
});

test('buildUploadBatches splits a 40-page PDF into compact sub-4MB requests', () => {
  const pages = Array.from({ length: 40 }, (_, idx) => ({
    page: idx + 1,
    text: `Slide ${idx + 1}: Deadlock avoidance uses the Banker algorithm to verify safe states before allocating resources. `.repeat(
      25,
    ),
  }));

  const batches = buildUploadBatches(pages);
  assert.ok(batches.length >= 4, '40-page PDF should split into multiple batches');

  const coveredPages = new Set<number>();
  for (const batch of batches) {
    const jsonSize = Buffer.byteLength(JSON.stringify(batch), 'utf8');
    assert.ok(
      jsonSize < MAX_UPLOAD_BATCH_BYTES * 1.25 && jsonSize < 3_500_000,
      `Batch JSON size ${jsonSize} must stay well under 4MB`,
    );
    for (const chunk of batch.chunks) {
      coveredPages.add(chunk.page);
    }
  }
  assert.equal(coveredPages.size, 40, 'All 40 pages must be covered');
});

test('batchPageNumbersForOcr deduplicates, sorts, and defaults to 1 page per Netlify request', () => {
  const defaultBatches = batchPageNumbersForOcr([9, 2, 5, 2]);
  assert.deepEqual(defaultBatches, [[2], [5], [9]]);

  const customBatches = batchPageNumbersForOcr([9, 2, 5, 2, 1, 7], 2);
  assert.deepEqual(customBatches, [
    [1, 2],
    [5, 7],
    [9],
  ]);
});

test('checkUploadChunkBudget returns ok/needed/remaining accurately', () => {
  assert.deepEqual(checkUploadChunkBudget(120, 800), {
    ok: true,
    needed: 120,
    remaining: 800,
  });
  assert.deepEqual(checkUploadChunkBudget(800, 800), {
    ok: true,
    needed: 800,
    remaining: 800,
  });
  assert.deepEqual(checkUploadChunkBudget(801, 800), {
    ok: false,
    needed: 801,
    remaining: 800,
  });
  assert.deepEqual(checkUploadChunkBudget(50, 0), {
    ok: false,
    needed: 50,
    remaining: 0,
  });
  assert.deepEqual(checkUploadChunkBudget(0, 0), {
    ok: true,
    needed: 0,
    remaining: 0,
  });
  assert.deepEqual(checkUploadChunkBudget(50, null), {
    ok: true,
    needed: 50,
    remaining: null,
  });

  const batches = buildUploadBatches([
    { page: 1, text: 'Operating systems manage processes, threads, and virtual memory cleanly.' },
    { page: 2, text: 'Deadlocks require four Coffman conditions to hold simultaneously.' },
  ]);
  assert.equal(countChunksInBatches(batches), 2);
});
