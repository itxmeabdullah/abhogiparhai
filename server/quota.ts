import type { UsageSummary } from '../src/types/domain.ts';
import { ApiHttpError } from './http.ts';
import { createServiceSupabaseClient, type AuthenticatedContext } from './supabase.ts';

export const FREE_DAILY_LIMIT = 5;
export const PRO_DAILY_LIMIT = 100;

export function todayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function buildUsageSummary(params: {
  day: string;
  used: number;
  paidUntil: string | null;
  nowMs?: number;
}): UsageSummary {
  const now = params.nowMs ?? Date.now();
  const isPaidActive =
    params.paidUntil !== null && new Date(params.paidUntil).getTime() > now;
  const plan = isPaidActive ? 'pro' : 'free';
  const limit = plan === 'pro' ? PRO_DAILY_LIMIT : FREE_DAILY_LIMIT;
  const used = Math.max(0, Math.floor(params.used));

  return {
    day: params.day,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    plan,
    paidUntil: isPaidActive ? params.paidUntil : null,
  };
}

export async function getUsageSummary(
  auth: AuthenticatedContext,
): Promise<UsageSummary> {
  const day = todayUtcDate();

  const [usageRes, subRes] = await Promise.all([
    auth.userClient
      .from('usage')
      .select('count')
      .eq('user_id', auth.userId)
      .eq('day', day)
      .maybeSingle(),
    auth.userClient
      .from('subscriptions')
      .select('plan, paid_until')
      .eq('user_id', auth.userId)
      .maybeSingle(),
  ]);

  if (usageRes.error) {
    throw new ApiHttpError(
      500,
      'INTERNAL_ERROR',
      `Unable to read daily usage record: ${usageRes.error.message}`,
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

  return buildUsageSummary({
    day,
    used: typeof usageRes.data?.count === 'number' ? usageRes.data.count : 0,
    paidUntil: (subRes.data?.paid_until as string | null) ?? null,
  });
}

/**
 * Enforces the user's daily question cap strictly on the server before calling Gemini.
 */
export async function assertWithinDailyQuota(
  auth: AuthenticatedContext,
): Promise<UsageSummary> {
  const summary = await getUsageSummary(auth);
  if (summary.used >= summary.limit) {
    const upgradeHint =
      summary.plan === 'free'
        ? ' Upgrade on the Pricing page for 100 questions per day.'
        : ' Your daily Pro limit resets at 00:00 UTC.';
    throw new ApiHttpError(
      429,
      'DAILY_LIMIT_REACHED',
      `Daily limit reached (${summary.used}/${summary.limit} questions used today).${upgradeHint}`,
      false,
    );
  }
  return summary;
}

/**
 * Atomically increments the user's daily usage counter using the server service_role client.
 */
export async function consumeDailyQuestion(
  auth: AuthenticatedContext,
  currentSummary: UsageSummary,
): Promise<UsageSummary> {
  const serviceClient = createServiceSupabaseClient();
  const { data, error } = await serviceClient.rpc('increment_daily_usage', {
    p_user_id: auth.userId,
    p_day: currentSummary.day,
  });

  if (error) {
    throw new ApiHttpError(
      500,
      'INTERNAL_ERROR',
      `Failed to record daily usage: ${error.message}`,
      true,
    );
  }

  const nextUsed =
    typeof data === 'number' ? data : currentSummary.used + 1;

  return buildUsageSummary({
    day: currentSummary.day,
    used: nextUsed,
    paidUntil: currentSummary.paidUntil,
  });
}
