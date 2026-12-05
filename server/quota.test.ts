import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUsageSummary,
  FREE_DAILY_LIMIT,
  PRO_DAILY_LIMIT,
} from './quota.ts';
import { validateReceiptPathForUser } from './paymentsApi.ts';

test('buildUsageSummary enforces 5/day for free accounts and expired subscriptions', () => {
  const now = Date.UTC(2026, 11, 4, 12, 0, 0);

  const free = buildUsageSummary({
    day: '2026-12-04',
    used: 3,
    paidUntil: null,
    nowMs: now,
  });
  assert.equal(free.plan, 'free');
  assert.equal(free.limit, FREE_DAILY_LIMIT);
  assert.equal(free.remaining, 2);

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
});

test('buildUsageSummary unlocks Pro daily cap when paid_until is in the future', () => {
  const now = Date.UTC(2026, 11, 4, 12, 0, 0);
  const future = new Date(now + 30 * 86_400_000).toISOString();

  const pro = buildUsageSummary({
    day: '2026-12-04',
    used: 5,
    paidUntil: future,
    nowMs: now,
  });
  assert.equal(pro.plan, 'pro');
  assert.equal(pro.limit, PRO_DAILY_LIMIT);
  assert.equal(pro.remaining, PRO_DAILY_LIMIT - 5);
  assert.equal(pro.paidUntil, future);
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
