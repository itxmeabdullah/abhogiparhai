import { timingSafeEqual } from 'node:crypto';
import type { Course, HealthResponse } from '../src/types/domain.ts';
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
import { logApiCall, type ApiLogContext } from './logger.ts';
import { getPaymentConfigInfo, handlePaymentRoutes } from './paymentsApi.ts';
import { getUsageSummary } from './quota.ts';
import { handleQaRoutes } from './rag.ts';
import { handleQuizRoutes } from './quizApi.ts';
import { authenticateRequest } from './supabase.ts';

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

const MAX_DIAG_SLEEP_MS = 55_000;

function timingSafeTokenEquals(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function parseDiagSleepMs(raw: string | null): number {
  if (!raw || raw.trim().length === 0) return 0;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(MAX_DIAG_SLEEP_MS, Math.max(0, Math.trunc(parsed)));
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function notFoundResponse(method: string, path: string): ApiResponse {
  return jsonResponse(404, {
    error: {
      code: 'NOT_FOUND',
      message: `No API route matches ${method} /api${path}.`,
      retryable: false,
    },
  });
}

export async function handleApiRequest(req: ApiRequest): Promise<ApiResponse> {
  const startedAt = Date.now();
  const path = normalizeApiPath(req.path);
  const method = req.method.toUpperCase();
  const logCtx: ApiLogContext = {};
  let response: ApiResponse = jsonResponse(500, {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred.',
      retryable: true,
    },
  });

  try {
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
      response = jsonResponse(200, payload);
      return response;
    }

    if (method === 'GET' && path === '/payments/config') {
      response = jsonResponse(200, { config: getPaymentConfigInfo() });
      return response;
    }

    // Temporary timeout diagnostic endpoint — invisible (404) unless DIAG_TOKEN is set and matched.
    if (method === 'GET' && path === '/diag/sleep') {
      const expectedToken = (process.env.DIAG_TOKEN ?? '').trim();
      const providedToken = (req.query.get('token') ?? '').trim();
      if (!expectedToken || !timingSafeTokenEquals(expectedToken, providedToken)) {
        response = notFoundResponse(method, path);
        return response;
      }

      const sleptMs = parseDiagSleepMs(req.query.get('ms'));
      const startedAt = new Date().toISOString();
      await sleepMs(sleptMs);
      const finishedAt = new Date().toISOString();
      response = jsonResponse(200, {
        ok: true,
        sleptMs,
        startedAt,
        finishedAt,
      });
      return response;
    }

    // All non-health endpoints require a verified Supabase JWT.
    const auth = await authenticateRequest(req);

    if (method === 'GET' && path === '/me') {
      const usage = await getUsageSummary(auth);
      response = jsonResponse(200, {
        user: {
          id: auth.userId,
          email: auth.email,
        },
        isAdmin: isAdminEmail(auth.email),
        usage,
      });
      return response;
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
      response = jsonResponse(200, { courses });
      return response;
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

      response = jsonResponse(201, {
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
      return response;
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
      response = jsonResponse(200, { deleted: true, id: courseId });
      return response;
    }

    const docResponse = await handleDocumentRoutes(method, path, req, auth, logCtx);
    if (docResponse) {
      response = docResponse;
      return response;
    }

    const qaResponse = await handleQaRoutes(method, path, req, auth, logCtx);
    if (qaResponse) {
      response = qaResponse;
      return response;
    }

    const quizResponse = await handleQuizRoutes(method, path, req, auth, logCtx);
    if (quizResponse) {
      response = quizResponse;
      return response;
    }

    const paymentResponse = await handlePaymentRoutes(method, path, req, auth);
    if (paymentResponse) {
      response = paymentResponse;
      return response;
    }

    response = notFoundResponse(method, path);
    return response;
  } catch (err: unknown) {
    response = errorResponse(err);
    return response;
  } finally {
    logApiCall({
      route: `/api${path}`,
      method,
      status: response.status,
      ms: Date.now() - startedAt,
      kind: logCtx.kind,
    });
  }
}
