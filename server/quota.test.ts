import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FREE_DAILY_LIMIT,
  getLimit,
  PLAN_DAILY_LIMITS,
  PRO_DAILY_LIMIT,
  USAGE_KINDS,
} from './limits.ts';
import {
  buildUsageSummary,
  formatLimitReachedMessage,
  todayPktDate,
} from './quota.ts';
import { validateReceiptPathForUser } from './paymentsApi.ts';

test('todayPktDate uses Asia/Karachi (UTC+5) day boundary', () => {
  // 20:30Z + 5h = 01:30 PKT next day
  assert.equal(todayPktDate(new Date('2026-12-08T20:30:00.000Z')), '2026-12-09');
  // 18:59:59Z + 5h = 23:59:59 PKT same day
  assert.equal(todayPktDate(new Date('2026-12-08T18:59:59.000Z')), '2026-12-08');
  // 19:00:00Z + 5h = 00:00:00 PKT exact midnight boundary
  assert.equal(todayPktDate(new Date('2026-12-08T19:00:00.000Z')), '2026-12-09');
});

test('getLimit returns expected daily caps for every plan and usage kind', () => {
  assert.equal(FREE_DAILY_LIMIT, 5);
  assert.equal(PRO_DAILY_LIMIT, 100);

  assert.equal(getLimit('free', 'qa'), 5);
  assert.equal(getLimit('free', 'qa_miss'), 30);
  assert.equal(getLimit('free', 'quiz'), 2);
  assert.equal(getLimit('free', 'grade'), 15);
  assert.equal(getLimit('free', 'ocr_page'), 15);
  assert.equal(getLimit('free', 'embed_chunk'), 800);

  assert.equal(getLimit('pro', 'qa'), 100);
  assert.equal(getLimit('pro', 'qa_miss'), 300);
  assert.equal(getLimit('pro', 'quiz'), 20);
  assert.equal(getLimit('pro', 'grade'), 150);
  assert.equal(getLimit('pro', 'ocr_page'), 150);
  assert.equal(getLimit('pro', 'embed_chunk'), 8000);

  for (const kind of USAGE_KINDS) {
    assert.equal(getLimit('free', kind), PLAN_DAILY_LIMITS.free[kind]);
    assert.equal(getLimit('pro', kind), PLAN_DAILY_LIMITS.pro[kind]);
  }
});

test('buildUsageSummary builds backward-compatible qa fields and full byKind map for free & expired plans', () => {
  const now = Date.UTC(2026, 11, 4, 12, 0, 0);

  const free = buildUsageSummary({
    day: '2026-12-04',
    counts: { qa: 3, qa_miss: 4, quiz: 1, grade: 2, ocr_page: 5, embed_chunk: 120 },
    paidUntil: null,
    nowMs: now,
  });
  assert.equal(free.plan, 'free');
  assert.equal(free.used, 3);
  assert.equal(free.limit, FREE_DAILY_LIMIT);
  assert.equal(free.remaining, 2);
  assert.deepEqual(free.byKind.qa, { used: 3, limit: 5, remaining: 2 });
  assert.deepEqual(free.byKind.qa_miss, { used: 4, limit: 30, remaining: 26 });
  assert.deepEqual(free.byKind.quiz, { used: 1, limit: 2, remaining: 1 });
  assert.deepEqual(free.byKind.grade, { used: 2, limit: 15, remaining: 13 });
  assert.deepEqual(free.byKind.ocr_page, { used: 5, limit: 15, remaining: 10 });
  assert.deepEqual(free.byKind.embed_chunk, { used: 120, limit: 800, remaining: 680 });

  // Expired subscription falls back to free limits across all kinds
  const expired = buildUsageSummary({
    day: '2026-12-04',
    used: 5,
    paidUntil: new Date(now - 60_000).toISOString(),
    nowMs: now,
  });
  assert.equal(expired.plan, 'free');
  assert.equal(expired.limit, FREE_DAILY_LIMIT);
  assert.equal(expired.remaining, 0);
  assert.equal(expired.paidUntil, null);
  assert.deepEqual(expired.byKind.qa, { used: 5, limit: 5, remaining: 0 });
  assert.deepEqual(expired.byKind.quiz, { used: 0, limit: 2, remaining: 2 });
});

test('buildUsageSummary unlocks Pro daily caps across all kinds when paid_until is in the future', () => {
  const now = Date.UTC(2026, 11, 4, 12, 0, 0);
  const future = new Date(now + 30 * 86_400_000).toISOString();

  const pro = buildUsageSummary({
    day: '2026-12-04',
    counts: { qa: 5, quiz: 3, embed_chunk: 500 },
    paidUntil: future,
    nowMs: now,
  });
  assert.equal(pro.plan, 'pro');
  assert.equal(pro.limit, PRO_DAILY_LIMIT);
  assert.equal(pro.remaining, PRO_DAILY_LIMIT - 5);
  assert.equal(pro.paidUntil, future);
  assert.deepEqual(pro.byKind.quiz, { used: 3, limit: 20, remaining: 17 });
  assert.deepEqual(pro.byKind.embed_chunk, { used: 500, limit: 8000, remaining: 7500 });
});

test('formatLimitReachedMessage references 12:00 AM Pakistan time (never UTC) and uses exact qa_miss copy', () => {
  for (const plan of ['free', 'pro'] as const) {
    for (const kind of USAGE_KINDS) {
      const limit = getLimit(plan, kind);
      const msg = formatLimitReachedMessage(plan, kind, limit, limit);
      assert.ok(
        msg.includes('12:00 AM Pakistan time'),
        `Expected Pakistan time reset notice for ${plan}/${kind}: ${msg}`,
      );
      assert.ok(!msg.includes('UTC'), `Unexpected UTC reference in ${plan}/${kind}: ${msg}`);
    }
  }

  assert.equal(
    formatLimitReachedMessage('free', 'qa_miss', 30, 30),
    "Too many questions today that weren't covered by your uploaded files. Try questions about your slides, or come back after 12:00 AM Pakistan time.",
  );
  assert.ok(formatLimitReachedMessage('free', 'quiz', 2, 2).includes('2 free quizzes today'));
});

test('validateReceiptPathForUser blocks path traversal and cross-user paths', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  assert.equal(
    validateReceiptPathForUser(`${userId}/1733300000-abc123.png`, userId),
    true,
  );
  assert.equal(
    validateReceiptPathForUser(`22222222-2222-4222-8222-222222222222/receipt.png`, userId),
    false,
  );
  assert.equal(
    validateReceiptPathForUser(`${userId}/../other/receipt.png`, userId),
    false,
  );
  assert.equal(
    validateReceiptPathForUser(`${userId}/nested/dir/receipt.png`, userId),
    false,
  );
});
