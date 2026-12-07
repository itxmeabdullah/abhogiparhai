import { ApiHttpError } from './http.ts';

export const DEFAULT_API_DEADLINE_MS = 25_000;
export const MIN_API_DEADLINE_MS = 5_000;
export const MAX_API_DEADLINE_MS = 55_000;
export const REFUND_SAFETY_MARGIN_MS = 1_500;
export const MIN_RETRY_REMAINING_MS = 6_000;

export function parseApiDeadlineMs(raw?: string): number {
  if (!raw || raw.trim().length === 0) {
    return DEFAULT_API_DEADLINE_MS;
  }
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed)) {
    return DEFAULT_API_DEADLINE_MS;
  }
  return Math.min(MAX_API_DEADLINE_MS, Math.max(MIN_API_DEADLINE_MS, Math.round(parsed)));
}

export function createUpstreamTimeoutError(): ApiHttpError {
  return new ApiHttpError(
    504,
    'UPSTREAM_TIMEOUT',
    'The AI service took too long to respond. Any reserved credit has been refunded — please retry.',
    true,
  );
}

/**
 * Tracks a single API request's remaining time budget so upstream AI calls and
 * validation retries never overrun the server/function timeout and always leave
 * a safety margin for credit refunds and database writes.
 */
export class RequestDeadline {
  public readonly totalMs: number;
  private readonly deadlineAt: number;
  private readonly nowFn: () => number;

  constructor(totalMs: number, nowFn: () => number = () => Date.now()) {
    this.totalMs = totalMs;
    this.nowFn = nowFn;
    this.deadlineAt = nowFn() + totalMs;
  }

  remainingMs(): number {
    return Math.max(0, this.deadlineAt - this.nowFn());
  }

  /**
   * Budget available for an upstream AI/embedding call after reserving a safety
   * margin for credit refunds and DB writes.
   */
  callBudgetMs(safetyMarginMs: number = REFUND_SAFETY_MARGIN_MS): number {
    return Math.max(0, this.remainingMs() - safetyMarginMs);
  }

  /**
   * Validation retries should only run when enough budget remains to complete
   * another model call plus refund/DB writes.
   */
  canRetry(minRemainingMs: number = MIN_RETRY_REMAINING_MS): boolean {
    return this.remainingMs() > minRemainingMs;
  }
}

export function createRequestDeadline(
  overrideMs?: number,
  nowFn?: () => number,
): RequestDeadline {
  const totalMs =
    typeof overrideMs === 'number' && Number.isFinite(overrideMs)
      ? Math.min(MAX_API_DEADLINE_MS, Math.max(1, Math.round(overrideMs)))
      : parseApiDeadlineMs(process.env.API_DEADLINE_MS);
  return new RequestDeadline(totalMs, nowFn);
}

/**
 * Runs an operation with up to 1 validation retry, only attempting the retry
 * when `deadline.canRetry()` (remainingMs > 6_000) holds. Otherwise throws
 * retryable 504 UPSTREAM_TIMEOUT immediately so refunds still have margin.
 */
export async function runWithValidationRetry<T>(
  deadline: RequestDeadline,
  attemptFn: (attempt: number, lastReason: string) => Promise<
    { ok: true; value: T } | { ok: false; reason: string }
  >,
  initialReason: string,
  exhaustedMessage: (lastReason: string) => string,
): Promise<T> {
  let lastReason = initialReason;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0 && !deadline.canRetry()) {
      throw createUpstreamTimeoutError();
    }

    const outcome = await attemptFn(attempt, lastReason);
    if (outcome.ok) {
      return outcome.value;
    }
    lastReason = outcome.reason;
  }

  throw new ApiHttpError(502, 'UPSTREAM_ERROR', exhaustedMessage(lastReason), true);
}
