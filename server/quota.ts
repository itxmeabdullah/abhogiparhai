import type {
  PlanTier,
  UsageKind,
  UsageKindBucket,
  UsageSummary,
} from '../src/types/domain.ts';
import { ApiHttpError } from './http.ts';
import {
  FREE_DAILY_LIMIT,
  getLimit,
  PRO_DAILY_LIMIT,
  USAGE_KINDS,
} from './limits.ts';
import { createServiceSupabaseClient, type AuthenticatedContext } from './supabase.ts';

export { FREE_DAILY_LIMIT, PRO_DAILY_LIMIT } from './limits.ts';

const PKT_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Karachi',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Returns the current calendar day (YYYY-MM-DD) in Asia/Karachi (PKT, UTC+5).
 */
export function todayPktDate(date: Date = new Date()): string {
  return PKT_DATE_FORMATTER.format(date);
}

export function buildUsageSummary(params: {
  day: string;
  counts?: Partial<Record<UsageKind, number>>;
  used?: number;
  paidUntil: string | null;
  nowMs?: number;
}): UsageSummary {
  const now = params.nowMs ?? Date.now();
  const isPaidActive =
    params.paidUntil !== null && new Date(params.paidUntil).getTime() > now;
  const plan: PlanTier = isPaidActive ? 'pro' : 'free';

  const byKind = {} as Record<UsageKind, UsageKindBucket>;
  for (const kind of USAGE_KINDS) {
    const rawCount =
      params.counts?.[kind] ?? (kind === 'qa' ? params.used ?? 0 : 0);
    const used = Math.max(0, Math.floor(Number.isFinite(rawCount) ? rawCount : 0));
    const limit = getLimit(plan, kind);
    byKind[kind] = {
      used,
      limit,
      remaining: Math.max(0, limit - used),
    };
  }

  return {
    day: params.day,
    used: byKind.qa.used,
    limit: byKind.qa.limit,
    remaining: byKind.qa.remaining,
    plan,
    paidUntil: isPaidActive ? params.paidUntil : null,
    byKind,
  };
}

export function formatLimitReachedMessage(
  plan: PlanTier,
  kind: UsageKind,
  currentUsed: number,
  limit: number,
): string {
  if (kind === 'qa_miss') {
    return "Too many questions today that weren't covered by your uploaded files. Try questions about your slides, or come back after 12:00 AM Pakistan time.";
  }

  if (kind === 'qa') {
    return plan === 'free'
      ? `You've used your ${limit} free questions today. Upgrade on the Pricing page for ${getLimit('pro', 'qa')} questions per day, or come back after 12:00 AM Pakistan time.`
      : `You've reached your daily Pro limit of ${limit} questions. Your limit resets at 12:00 AM Pakistan time.`;
  }

  if (kind === 'quiz') {
    return plan === 'free'
      ? `You've used your ${limit} free quizzes today. Upgrade on the Pricing page for ${getLimit('pro', 'quiz')} quizzes per day, or come back after 12:00 AM Pakistan time.`
      : `You've reached your daily Pro limit of ${limit} quizzes. Your limit resets at 12:00 AM Pakistan time.`;
  }

  if (kind === 'grade') {
    return plan === 'free'
      ? `You've used your ${limit} free short-answer grades today. Upgrade on the Pricing page for ${getLimit('pro', 'grade')} grades per day, or come back after 12:00 AM Pakistan time.`
      : `You've reached your daily Pro limit of ${limit} short-answer grades. Your limit resets at 12:00 AM Pakistan time.`;
  }

  if (kind === 'ocr_page') {
    return plan === 'free'
      ? `You've reached your daily Free limit of ${limit} OCR pages (${currentUsed}/${limit} used). Upgrade on the Pricing page for ${getLimit('pro', 'ocr_page')} OCR pages per day, or come back after 12:00 AM Pakistan time.`
      : `You've reached your daily Pro limit of ${limit} OCR pages (${currentUsed}/${limit} used). Your limit resets at 12:00 AM Pakistan time.`;
  }

  return plan === 'free'
    ? `You've reached your daily Free upload limit of ${limit} text chunks (${currentUsed}/${limit} used). Upgrade on the Pricing page for ${getLimit('pro', 'embed_chunk')} chunks per day, or come back after 12:00 AM Pakistan time.`
    : `You've reached your daily Pro upload limit of ${limit} text chunks (${currentUsed}/${limit} used). Your limit resets at 12:00 AM Pakistan time.`;
}

export function createDailyLimitError(
  plan: PlanTier,
  kind: UsageKind,
  currentUsed: number,
  limit: number,
): ApiHttpError {
  return new ApiHttpError(
    429,
    'DAILY_LIMIT_REACHED',
    formatLimitReachedMessage(plan, kind, currentUsed, limit),
    false,
  );
}

export async function getUsageSummary(
  auth: AuthenticatedContext,
): Promise<UsageSummary> {
  const day = todayPktDate();

  const [countersRes, subRes] = await Promise.all([
    auth.userClient
      .from('usage_counters')
      .select('kind, count')
      .eq('user_id', auth.userId)
      .eq('day', day),
    auth.userClient
      .from('subscriptions')
      .select('plan, paid_until')
      .eq('user_id', auth.userId)
      .maybeSingle(),
  ]);

  if (countersRes.error) {
    throw new ApiHttpError(
      500,
      'INTERNAL_ERROR',
      `Unable to read daily usage record: ${countersRes.error.message}`,
      true,
    );
  }
  if (subRes.error) {
    throw new ApiHttpError(
      500,
      'INTERNAL_ERROR',
      `Unable to read subscription status: ${subRes.error.message}`,
      true,
    );
  }

  const counts: Partial<Record<UsageKind, number>> = {};
  for (const row of (countersRes.data ?? []) as Array<{ kind?: unknown; count?: unknown }>) {
    if (
      typeof row.kind === 'string' &&
      (USAGE_KINDS as readonly string[]).includes(row.kind) &&
      typeof row.count === 'number'
    ) {
      counts[row.kind as UsageKind] = row.count;
    }
  }

  return buildUsageSummary({
    day,
    counts,
    paidUntil: (subRes.data?.paid_until as string | null) ?? null,
  });
}

export interface UsageReservation {
  summary: UsageSummary;
  day: string;
  kind: UsageKind;
  amount: number;
}

/**
 * Atomically reserves `amount` credits of `kind` for today (PKT) via service_role RPC.
 * Throws 429 DAILY_LIMIT_REACHED with a kind-specific message if the reservation would exceed the user's daily cap.
 */
export async function consumeOrThrow(
  auth: AuthenticatedContext,
  kind: UsageKind,
  amount = 1,
): Promise<UsageReservation> {
  const safeAmount = Math.max(1, Math.floor(amount));
  const current = await getUsageSummary(auth);
  const limit = getLimit(current.plan, kind);

  const serviceClient = createServiceSupabaseClient();
  const { data, error } = await serviceClient.rpc('try_consume_usage', {
    p_user_id: auth.userId,
    p_day: current.day,
    p_kind: kind,
    p_amount: safeAmount,
    p_limit: limit,
  });

  if (error) {
    throw new ApiHttpError(
      500,
      'INTERNAL_ERROR',
      `Failed to reserve daily usage: ${error.message}`,
      true,
    );
  }

  const firstRow = (Array.isArray(data) ? data[0] : data) as
    | { allowed?: unknown; new_count?: unknown }
    | null
    | undefined;

  const allowed = Boolean(firstRow?.allowed);
  const newCount =
    typeof firstRow?.new_count === 'number'
      ? firstRow.new_count
      : current.byKind[kind].used;

  if (!allowed) {
    throw createDailyLimitError(current.plan, kind, newCount, limit);
  }

  const nextCounts: Partial<Record<UsageKind, number>> = {};
  for (const k of USAGE_KINDS) {
    nextCounts[k] = k === kind ? newCount : current.byKind[k].used;
  }

  const summary = buildUsageSummary({
    day: current.day,
    counts: nextCounts,
    paidUntil: current.paidUntil,
  });

  return {
    summary,
    day: current.day,
    kind,
    amount: safeAmount,
  };
}

/**
 * Refunds reserved credits when an upstream AI/embedding call or write fails.
 * Always awaited inside catch blocks; swallows its own errors so the caller's original error is preserved.
 */
export async function refund(
  auth: AuthenticatedContext,
  kind: UsageKind,
  amount = 1,
  day?: string,
): Promise<void> {
  const safeAmount = Math.max(0, Math.floor(amount));
  if (safeAmount === 0) return;

  try {
    const serviceClient = createServiceSupabaseClient();
    const { error } = await serviceClient.rpc('refund_usage', {
      p_user_id: auth.userId,
      p_day: day ?? todayPktDate(),
      p_kind: kind,
      p_amount: safeAmount,
    });
    if (error) {
      console.error(
        `[Ab Hogi Parhai] Failed to refund ${safeAmount} ${kind} credit(s): ${error.message}`,
      );
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[Ab Hogi Parhai] Unexpected error refunding ${kind}: ${msg}`);
  }
}

export { getLimit, USAGE_KINDS };
