import type { Course, HealthResponse, UsageSummary } from '../src/types/domain.ts';
import { getServerEnv, isAdminEmail, isSupabaseServerConfigured } from './env.ts';
import {
  getModelVerificationStatus,
  verifyConfiguredModelsOnStartup,
} from './gemini.ts';
import {
  ApiHttpError,
  errorResponse,
  jsonResponse,
  type ApiRequest,
  type ApiResponse,
} from './http.ts';
import { handleDocumentRoutes } from './documentsApi.ts';
import { handleQaRoutes } from './rag.ts';
import { handleQuizRoutes } from './quizApi.ts';
import { authenticateRequest, type AuthenticatedContext } from './supabase.ts';

const FREE_DAILY_LIMIT = 5;
const PRO_DAILY_LIMIT = 100;

function todayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function normalizeApiPath(rawPath: string): string {
  let clean = rawPath.split('?')[0] ?? '/';
  if (clean.startsWith('/.netlify/functions/api')) {
    clean = clean.slice('/.netlify/functions/api'.length);
  } else if (clean.startsWith('/api')) {
    clean = clean.slice('/api'.length);
  }
  if (!clean.startsWith('/')) {
    clean = `/${clean}`;
  }
  if (clean.length > 1 && clean.endsWith('/')) {
    clean = clean.slice(0, -1);
  }
  return clean;
}

async function fetchUsageSummary(ctx: AuthenticatedContext): Promise<UsageSummary> {
  const day = todayUtcDate();

  const [usageRes, subRes] = await Promise.all([
    ctx.userClient
      .from('usage')
      .select('count')
      .eq('user_id', ctx.userId)
      .eq('day', day)
      .maybeSingle(),
    ctx.userClient
      .from('subscriptions')
      .select('plan, paid_until')
      .eq('user_id', ctx.userId)
      .maybeSingle(),
  ]);

  if (usageRes.error) {
    throw new ApiHttpError(
      500,
      'INTERNAL_ERROR',
      'Unable to read daily usage record. Ensure database migrations have been applied.',
      true,
    );
  }

  if (subRes.error) {
    throw new ApiHttpError(
      500,
      'INTERNAL_ERROR',
      'Unable to read subscription status. Ensure database migrations have been applied.',
      true,
    );
  }

  const paidUntil = subRes.data?.paid_until ?? null;
  const isPaidActive =
    paidUntil !== null && new Date(paidUntil).getTime() > Date.now();
  const plan = isPaidActive ? 'pro' : 'free';
  const limit = plan === 'pro' ? PRO_DAILY_LIMIT : FREE_DAILY_LIMIT;
  const used = typeof usageRes.data?.count === 'number' ? usageRes.data.count : 0;

  return {
    day,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    plan,
    paidUntil: isPaidActive ? paidUntil : null,
  };
}

function mapCourseRow(row: {
  id: string;
  user_id: string;
  title: string;
  code: string;
  created_at: string;
  updated_at: string;
  documents?: Array<{ count: number }>;
}): Course {
  const docCount = Array.isArray(row.documents) ? row.documents[0]?.count ?? 0 : 0;
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    code: row.code,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    documentCount: docCount,
  };
}

export async function handleApiRequest(req: ApiRequest): Promise<ApiResponse> {
  try {
    const path = normalizeApiPath(req.path);
    const method = req.method.toUpperCase();

    if (method === 'GET' && path === '/health') {
      let modelStatus = getModelVerificationStatus();
      if (!modelStatus.checked) {
        modelStatus = await verifyConfiguredModelsOnStartup();
      }
      const env = getServerEnv();
      const payload: HealthResponse = {
        ok: true,
        supabaseConfigured: isSupabaseServerConfigured(env),
        geminiConfigured:
          env.geminiApiKey.length > 0 && env.geminiApiKey !== 'MY_GEMINI_API_KEY',
        models: modelStatus,
      };
      return jsonResponse(200, payload);
    }

    // All non-health endpoints require a verified Supabase JWT.
    const auth = await authenticateRequest(req);

    if (method === 'GET' && path === '/me') {
      const usage = await fetchUsageSummary(auth);
      return jsonResponse(200, {
        user: {
          id: auth.userId,
          email: auth.email,
        },
        isAdmin: isAdminEmail(auth.email),
        usage,
      });
    }

    if (method === 'GET' && path === '/courses') {
      const { data, error } = await auth.userClient
        .from('courses')
        .select('id, user_id, title, code, created_at, updated_at, documents(count)')
        .eq('user_id', auth.userId)
        .order('created_at', { ascending: false });

      if (error) {
        throw new ApiHttpError(
          500,
          'INTERNAL_ERROR',
          `Failed to load courses: ${error.message}`,
          true,
        );
      }

      const courses = (data ?? []).map((row) =>
        mapCourseRow(
          row as {
            id: string;
            user_id: string;
            title: string;
            code: string;
            created_at: string;
            updated_at: string;
            documents?: Array<{ count: number }>;
          },
        ),
      );
      return jsonResponse(200, { courses });
    }

    if (method === 'POST' && path === '/courses') {
      const body = (req.body ?? {}) as { title?: unknown; code?: unknown };
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const code = typeof body.code === 'string' ? body.code.trim() : '';

      if (title.length < 1 || title.length > 140) {
        throw new ApiHttpError(
          400,
          'BAD_REQUEST',
          'Course title must be between 1 and 140 characters.',
          false,
        );
      }
      if (code.length > 32) {
        throw new ApiHttpError(
          400,
          'BAD_REQUEST',
          'Course code must be 32 characters or fewer.',
          false,
        );
      }

      const { data, error } = await auth.userClient
        .from('courses')
        .insert({
          user_id: auth.userId,
          title,
          code,
        })
        .select('id, user_id, title, code, created_at, updated_at')
        .single();

      if (error || !data) {
        throw new ApiHttpError(
          500,
          'INTERNAL_ERROR',
          `Failed to create course: ${error?.message ?? 'Unknown error'}`,
          true,
        );
      }

      return jsonResponse(201, {
        course: mapCourseRow({
          ...(data as {
            id: string;
            user_id: string;
            title: string;
            code: string;
            created_at: string;
            updated_at: string;
          }),
          documents: [{ count: 0 }],
        }),
      });
    }

    const courseMatch = path.match(/^\/courses\/([0-9a-fA-F-]{36})$/);
    if (method === 'DELETE' && courseMatch) {
      const courseId = courseMatch[1];
      const { error } = await auth.userClient
        .from('courses')
        .delete()
        .eq('id', courseId)
        .eq('user_id', auth.userId);

      if (error) {
        throw new ApiHttpError(
          500,
          'INTERNAL_ERROR',
          `Failed to delete course: ${error.message}`,
          true,
        );
      }
      return jsonResponse(200, { deleted: true, id: courseId });
    }

    const docResponse = await handleDocumentRoutes(method, path, req, auth);
    if (docResponse) {
      return docResponse;
    }

    const qaResponse = await handleQaRoutes(method, path, req, auth);
    if (qaResponse) {
      return qaResponse;
    }

    const quizResponse = await handleQuizRoutes(method, path, req, auth);
    if (quizResponse) {
      return quizResponse;
    }

    return jsonResponse(404, {
      error: {
        code: 'NOT_FOUND',
        message: `No API route matches ${method} /api${path}.`,
        retryable: false,
      },
    });
  } catch (err: unknown) {
    return errorResponse(err);
  }
}
