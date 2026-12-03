import test from 'node:test';
import assert from 'node:assert/strict';
import { getConfiguredModelIds, MODEL_CONFIG } from '../src/config/models.ts';
import { classifyGeminiError } from './gemini.ts';
import { ApiHttpError, errorResponse } from './http.ts';
import { handleApiRequest } from './apiRouter.ts';

test('model config exposes verified non-deprecated Gemini model IDs', () => {
  const ids = getConfiguredModelIds();
  assert.ok(ids.includes(MODEL_CONFIG.qaModel));
  assert.ok(ids.includes(MODEL_CONFIG.embeddingModel));
  for (const id of ids) {
    assert.ok(!id.startsWith('gemini-1.5'), `Deprecated model found: ${id}`);
    assert.ok(!id.startsWith('gemini-2.0'), `Deprecated model found: ${id}`);
  }
});

test('classifyGeminiError distinguishes invalid key and rate limit honestly', () => {
  const invalid = classifyGeminiError(new Error('API_KEY_INVALID: bad key'));
  assert.equal(invalid.code, 'GEMINI_KEY_INVALID');
  assert.equal(invalid.status, 401);
  assert.equal(invalid.retryable, false);

  const rateLimited = classifyGeminiError(new Error('429 RESOURCE_EXHAUSTED'));
  assert.equal(rateLimited.code, 'RATE_LIMIT');
  assert.equal(rateLimited.status, 429);
  assert.equal(rateLimited.retryable, true);
});

test('protected /api/courses rejects unauthenticated requests with 401 or 503', async () => {
  const res = await handleApiRequest({
    method: 'GET',
    path: '/api/courses',
    query: new URLSearchParams(),
    headers: {},
    body: undefined,
  });
  assert.ok(res.status === 401 || res.status === 503);
  const payload = res.body as { error: { code: string } };
  assert.ok(
    payload.error.code === 'UNAUTHORIZED' ||
      payload.error.code === 'SUPABASE_NOT_CONFIGURED',
  );
});

test('errorResponse serializes ApiHttpError cleanly', () => {
  const err = new ApiHttpError(400, 'BAD_REQUEST', 'Invalid title', false);
  const res = errorResponse(err);
  assert.equal(res.status, 400);
  const body = res.body as { error: { code: string; message: string } };
  assert.equal(body.error.code, 'BAD_REQUEST');
  assert.equal(body.error.message, 'Invalid title');
});
