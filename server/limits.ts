import type { PlanTier, UsageKind } from '../src/types/domain.ts';

export const USAGE_KINDS: readonly UsageKind[] = [
  'qa',
  'qa_miss',
  'quiz',
  'grade',
  'ocr_page',
  'embed_chunk',
] as const;

export const PLAN_DAILY_LIMITS: Readonly<Record<PlanTier, Readonly<Record<UsageKind, number>>>> = {
  free: {
    qa: 5,
    qa_miss: 30,
    quiz: 2,
    grade: 15,
    ocr_page: 15,
    embed_chunk: 800,
  },
  pro: {
    qa: 100,
    qa_miss: 300,
    quiz: 20,
    grade: 150,
    ocr_page: 150,
    embed_chunk: 8000,
  },
};

export const FREE_DAILY_LIMIT = PLAN_DAILY_LIMITS.free.qa;
export const PRO_DAILY_LIMIT = PLAN_DAILY_LIMITS.pro.qa;

export function getLimit(plan: PlanTier, kind: UsageKind): number {
  return PLAN_DAILY_LIMITS[plan][kind];
}
