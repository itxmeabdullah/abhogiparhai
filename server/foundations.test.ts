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
import {
  BUSY_FRIENDLY_MESSAGE,
  classifyGeminiError,
  decideGeminiRetry,
  executeWithRetryAndFallback,
  extractRetryHintMs,
  runWithDeadline,
  selectFallbackModel,
} from './gemini.ts';
import { ApiHttpError, errorResponse } from './http.ts';
import { buildApiLogPayload, type ApiLogContext } from './logger.ts';
import { decideQaCharge } from './rag.ts';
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
  assert.equal(rateLimited.message, BUSY_FRIENDLY_MESSAGE);
  assert.ok(!rateLimited.message.includes('{"error"'));

  const busy503 = classifyGeminiError(
    new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'),
  );
  assert.equal(busy503.code, 'UPSTREAM_ERROR');
  assert.equal(busy503.status, 503);
  assert.equal(busy503.retryable, true);
  assert.equal(busy503.message, BUSY_FRIENDLY_MESSAGE);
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

test('parseApiDeadlineMs defaults to 20s and clamps to [5s, 55s]', () => {
  assert.equal(DEFAULT_API_DEADLINE_MS, 20_000);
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

test('decideQaCharge charges qa when found=true and qa_miss when found=false', () => {
  assert.equal(decideQaCharge(true), 'qa');
  assert.equal(decideQaCharge(false), 'qa_miss');
});

test('buildApiLogPayload rounds topSimilarity to 3 decimals and includes found, model, and attempt without PII', () => {
  const payload = buildApiLogPayload({
    route: '/api/courses/11111111-1111-4111-8111-111111111111/ask',
    method: 'post',
    status: 200,
    ms: 1423.7,
    kind: 'qa_miss',
    topSimilarity: 0.456789,
    found: false,
    model: 'gemini-3.5-flash-lite',
    attempt: 3,
  });

  assert.deepEqual(payload, {
    route: '/api/courses/:id/ask',
    method: 'POST',
    status: 200,
    ms: 1424,
    kind: 'qa_miss',
    topSimilarity: 0.457,
    found: false,
    model: 'gemini-3.5-flash-lite',
    attempt: 3,
  });
});

test('decideGeminiRetry retries 429/503 with jittered backoff within budget and never retries 400/401/403/404', () => {
  // Non-retryable client/auth errors must stop immediately
  for (const status of [400, 401, 403, 404, 504, null]) {
    assert.deepEqual(
      decideGeminiRetry({ status, remainingMs: 20_000, attempt: 0, jitterRandom: 0.5 }),
      { action: 'stop', reason: 'non_retryable' },
    );
  }

  // Attempt 0 -> ~600ms backoff (jitterRandom=0.5 gives exact base 600ms)
  assert.deepEqual(
    decideGeminiRetry({ status: 429, remainingMs: 15_000, attempt: 0, jitterRandom: 0.5 }),
    { action: 'retry', delayMs: 600 },
  );

  // Attempt 1 -> ~1500ms backoff
  assert.deepEqual(
    decideGeminiRetry({ status: 503, remainingMs: 15_000, attempt: 1, jitterRandom: 0.5 }),
    { action: 'retry', delayMs: 1500 },
  );

  // Attempt 2 -> max retries reached
  assert.deepEqual(
    decideGeminiRetry({ status: 503, remainingMs: 15_000, attempt: 2, jitterRandom: 0.5 }),
    { action: 'stop', reason: 'max_attempts' },
  );

  // Insufficient budget: remaining <= delay + 4000ms
  assert.deepEqual(
    decideGeminiRetry({ status: 429, remainingMs: 4_600, attempt: 0, jitterRandom: 0.5 }),
    { action: 'stop', reason: 'insufficient_budget' },
  );

  // Respects Retry-After / retryDelay hint when it fits budget, stops when it doesn't
  assert.deepEqual(
    decideGeminiRetry({
      status: 429,
      remainingMs: 10_000,
      attempt: 0,
      retryHintMs: 2_500,
      jitterRandom: 0.5,
    }),
    { action: 'retry', delayMs: 2_500 },
  );
  assert.deepEqual(
    decideGeminiRetry({
      status: 429,
      remainingMs: 6_000,
      attempt: 0,
      retryHintMs: 2_500,
      jitterRandom: 0.5,
    }),
    { action: 'stop', reason: 'insufficient_budget' },
  );
});

test('extractRetryHintMs parses Retry-After headers and Gemini retryDelay JSON hints', () => {
  assert.equal(
    extractRetryHintMs({
      headers: { get: (k: string) => (k === 'retry-after' ? '2' : null) },
    }),
    2000,
  );
  assert.equal(
    extractRetryHintMs(
      new Error('{"error":{"code":429,"details":[{"retryDelay":"1.5s"}]}}'),
    ),
    1500,
  );
  assert.equal(extractRetryHintMs(new Error('Plain 503 error')), null);
});

test('selectFallbackModel enables fallback only after two primary 503s when verified and within budget', () => {
  assert.equal(
    selectFallbackModel({
      primaryModel: MODEL_CONFIG.qaModel,
      verifiedFallbackModel: MODEL_CONFIG.qaFallbackModel,
      primary503Count: 1,
      fallbackAlreadyTried: false,
      remainingMs: 12_000,
    }),
    null,
  );
  assert.equal(
    selectFallbackModel({
      primaryModel: MODEL_CONFIG.qaModel,
      verifiedFallbackModel: null,
      primary503Count: 2,
      fallbackAlreadyTried: false,
      remainingMs: 12_000,
    }),
    null,
  );
  assert.equal(
    selectFallbackModel({
      primaryModel: MODEL_CONFIG.qaModel,
      verifiedFallbackModel: MODEL_CONFIG.qaFallbackModel,
      primary503Count: 2,
      fallbackAlreadyTried: true,
      remainingMs: 12_000,
    }),
    null,
  );
  assert.equal(
    selectFallbackModel({
      primaryModel: MODEL_CONFIG.qaModel,
      verifiedFallbackModel: MODEL_CONFIG.qaFallbackModel,
      primary503Count: 2,
      fallbackAlreadyTried: false,
      remainingMs: 3_500,
    }),
    null,
  );
  assert.equal(
    selectFallbackModel({
      primaryModel: MODEL_CONFIG.qaModel,
      verifiedFallbackModel: MODEL_CONFIG.qaFallbackModel,
      primary503Count: 2,
      fallbackAlreadyTried: false,
      remainingMs: 10_000,
    }),
    MODEL_CONFIG.qaFallbackModel,
  );
});

test('executeWithRetryAndFallback switches to fallback once after two primary 503s and logs model/attempt', async () => {
  const deadline = new RequestDeadline(20_000);
  const logCtx: ApiLogContext = {};
  const calledModels: string[] = [];
  const sleeps: number[] = [];

  const result = await executeWithRetryAndFallback({
    primaryModel: MODEL_CONFIG.qaModel,
    deadline,
    logCtx,
    jitterRandom: 0.5,
    sleepFn: async (ms) => {
      sleeps.push(ms);
    },
    resolveFallback: async () => MODEL_CONFIG.qaFallbackModel,
    invoke: async (model) => {
      calledModels.push(model);
      if (model === MODEL_CONFIG.qaModel) {
        throw new Error('{"error":{"code":503,"status":"UNAVAILABLE","message":"High demand"}}');
      }
      return 'fallback-ok';
    },
  });

  assert.equal(result, 'fallback-ok');
  assert.deepEqual(calledModels, [
    MODEL_CONFIG.qaModel,
    MODEL_CONFIG.qaModel,
    MODEL_CONFIG.qaFallbackModel,
  ]);
  assert.deepEqual(sleeps, [600]);
  assert.equal(logCtx.model, MODEL_CONFIG.qaFallbackModel);
  assert.equal(logCtx.attempt, 3);
});

test('executeWithRetryAndFallback retries 429 twice then fails with friendly busy message', async () => {
  const deadline = new RequestDeadline(20_000);
  const logCtx: ApiLogContext = {};
  const sleeps: number[] = [];

  await assert.rejects(
    async () =>
      executeWithRetryAndFallback({
        primaryModel: MODEL_CONFIG.qaModel,
        deadline,
        logCtx,
        jitterRandom: 0.5,
        sleepFn: async (ms) => {
          sleeps.push(ms);
        },
        resolveFallback: async () => MODEL_CONFIG.qaFallbackModel,
        invoke: async () => {
          throw new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Quota"}}');
        },
      }),
    (err: unknown) => {
      assert.ok(err instanceof ApiHttpError);
      assert.equal(err.status, 429);
      assert.equal(err.code, 'RATE_LIMIT');
      assert.equal(err.retryable, true);
      assert.equal(err.message, BUSY_FRIENDLY_MESSAGE);
      return true;
    },
  );

  assert.deepEqual(sleeps, [600, 1500]);
  assert.equal(logCtx.model, MODEL_CONFIG.qaModel);
  assert.equal(logCtx.attempt, 3);
});
