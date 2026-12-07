import test from 'node:test';
import assert from 'node:assert/strict';
import { getConfiguredModelIds, MODEL_CONFIG } from '../src/config/models.ts';
import {
  DEFAULT_API_DEADLINE_MS,
  MAX_API_DEADLINE_MS,
  MIN_API_DEADLINE_MS,
  parseApiDeadlineMs,
  RequestDeadline,
  runWithValidationRetry,
} from './deadline.ts';
import { classifyGeminiError, runWithDeadline } from './gemini.ts';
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

test('classifyGeminiError distinguishes invalid key, 429 rate limits, and raw JSON 503 errors honestly', () => {
  const invalid = classifyGeminiError(new Error('API_KEY_INVALID: bad key'));
  assert.equal(invalid.code, 'GEMINI_KEY_INVALID');
  assert.equal(invalid.status, 401);
  assert.equal(invalid.retryable, false);

  const rateLimited = classifyGeminiError(
    new Error('{"error":{"code":429,"message":"Quota exceeded","status":"RESOURCE_EXHAUSTED"}}'),
  );
  assert.equal(rateLimited.code, 'RATE_LIMIT');
  assert.equal(rateLimited.status, 429);
  assert.equal(rateLimited.retryable, true);
  assert.ok(!rateLimited.message.includes('{"error"'));

  const busy503 = classifyGeminiError(
    new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'),
  );
  assert.equal(busy503.code, 'UPSTREAM_ERROR');
  assert.equal(busy503.status, 503);
  assert.equal(busy503.retryable, true);
  assert.ok(!busy503.message.includes('{"error"'));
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

test('parseApiDeadlineMs defaults to 25s and clamps to [5s, 55s]', () => {
  assert.equal(parseApiDeadlineMs(undefined), DEFAULT_API_DEADLINE_MS);
  assert.equal(parseApiDeadlineMs(''), DEFAULT_API_DEADLINE_MS);
  assert.equal(parseApiDeadlineMs('not-a-number'), DEFAULT_API_DEADLINE_MS);
  assert.equal(parseApiDeadlineMs('1000'), MIN_API_DEADLINE_MS);
  assert.equal(parseApiDeadlineMs('8500'), 8500);
  assert.equal(parseApiDeadlineMs('999999'), MAX_API_DEADLINE_MS);
});

test('runWithValidationRetry skips retry and throws 504 UPSTREAM_TIMEOUT when remaining budget <= 6s', async () => {
  let fakeNow = 10_000;
  const deadline = new RequestDeadline(25_000, () => fakeNow);
  let attempts = 0;

  await assert.rejects(
    async () =>
      runWithValidationRetry(
        deadline,
        async () => {
          attempts += 1;
          // Simulate attempt 0 taking 20s → only 5s left (< 6s retry threshold)
          fakeNow += 20_000;
          return { ok: false as const, reason: 'Invalid JSON' };
        },
        'Initial',
        (r) => `Failed: ${r}`,
      ),
    (err: unknown) => {
      assert.ok(err instanceof ApiHttpError);
      assert.equal(err.status, 504);
      assert.equal(err.code, 'UPSTREAM_TIMEOUT');
      assert.equal(err.retryable, true);
      return true;
    },
  );
  assert.equal(attempts, 1, 'Retry must be skipped when remainingMs <= 6000');
});

test('runWithValidationRetry performs retry when remaining budget > 6s', async () => {
  let fakeNow = 10_000;
  const deadline = new RequestDeadline(25_000, () => fakeNow);
  let attempts = 0;

  const value = await runWithValidationRetry(
    deadline,
    async (attempt) => {
      attempts += 1;
      fakeNow += 5_000;
      if (attempt === 0) {
        return { ok: false as const, reason: 'Invalid citation' };
      }
      return { ok: true as const, value: 'verified-answer' };
    },
    'Initial',
    (r) => `Failed: ${r}`,
  );

  assert.equal(attempts, 2);
  assert.equal(value, 'verified-answer');
});

test('runWithDeadline aborts signal and rejects with 504 UPSTREAM_TIMEOUT when budget expires', async () => {
  // 1_540ms total - 1_500ms refund safety margin = 40ms call budget
  const deadline = new RequestDeadline(1_540);
  let aborted = false;

  await assert.rejects(
    async () =>
      runWithDeadline(deadline, (signal) => {
        signal.addEventListener('abort', () => {
          aborted = true;
        });
        return new Promise<string>(() => {
          // Intentionally never resolves
        });
      }),
    (err: unknown) => {
      assert.ok(err instanceof ApiHttpError);
      assert.equal(err.status, 504);
      assert.equal(err.code, 'UPSTREAM_TIMEOUT');
      assert.equal(err.retryable, true);
      return true;
    },
  );

  assert.equal(aborted, true, 'AbortSignal must be triggered when call budget expires');
});

test('GET /api/diag/sleep is 404 when disabled or wrong token, and 200 with right token', async () => {
  const prevToken = process.env.DIAG_TOKEN;
  try {
    delete process.env.DIAG_TOKEN;
    const disabledRes = await handleApiRequest({
      method: 'GET',
      path: '/api/diag/sleep',
      query: new URLSearchParams({ ms: '10', token: 'anything' }),
      headers: {},
      body: undefined,
    });
    assert.equal(disabledRes.status, 404);
    assert.equal(
      (disabledRes.body as { error: { code: string } }).error.code,
      'NOT_FOUND',
    );

    process.env.DIAG_TOKEN = 'secret-diag-token-123';

    const wrongLenRes = await handleApiRequest({
      method: 'GET',
      path: '/api/diag/sleep',
      query: new URLSearchParams({ ms: '10', token: 'short' }),
      headers: {},
      body: undefined,
    });
    assert.equal(wrongLenRes.status, 404);

    const wrongSameLenRes = await handleApiRequest({
      method: 'GET',
      path: '/api/diag/sleep',
      query: new URLSearchParams({ ms: '10', token: 'secret-diag-token-999' }),
      headers: {},
      body: undefined,
    });
    assert.equal(wrongSameLenRes.status, 404);

    const okRes = await handleApiRequest({
      method: 'GET',
      path: '/api/diag/sleep',
      query: new URLSearchParams({ ms: '10', token: 'secret-diag-token-123' }),
      headers: {},
      body: undefined,
    });
    assert.equal(okRes.status, 200);
    const body = okRes.body as {
      ok: boolean;
      sleptMs: number;
      startedAt: string;
      finishedAt: string;
    };
    assert.equal(body.ok, true);
    assert.equal(body.sleptMs, 10);
    assert.ok(typeof body.startedAt === 'string' && body.startedAt.length > 0);
    assert.ok(typeof body.finishedAt === 'string' && body.finishedAt.length > 0);
  } finally {
    if (prevToken === undefined) {
      delete process.env.DIAG_TOKEN;
    } else {
      process.env.DIAG_TOKEN = prevToken;
    }
  }
});
