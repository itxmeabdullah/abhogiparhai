import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getServerEnv, isSupabaseServerConfigured } from './env.ts';
import { ApiHttpError, getHeader, type ApiRequest } from './http.ts';

export interface AuthenticatedContext {
  userId: string;
  email: string;
  accessToken: string;
  userClient: SupabaseClient;
}

export function createUserSupabaseClient(accessToken: string): SupabaseClient {
  const env = getServerEnv();
  if (!isSupabaseServerConfigured(env)) {
    throw new ApiHttpError(
      503,
      'SUPABASE_NOT_CONFIGURED',
      'Supabase is not configured on the server. Set SUPABASE_URL and SUPABASE_ANON_KEY.',
      false,
    );
  }

  return createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

export function createServiceSupabaseClient(): SupabaseClient {
  const env = getServerEnv();
  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) {
    throw new ApiHttpError(
      503,
      'SUPABASE_NOT_CONFIGURED',
      'Supabase service role credentials are not configured on the server.',
      false,
    );
  }

  return createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Validates the caller's Supabase JWT on every protected /api route and derives
 * user_id strictly from the verified token. Never trusts client-supplied user IDs.
 */
export async function authenticateRequest(req: ApiRequest): Promise<AuthenticatedContext> {
  const env = getServerEnv();
  if (!isSupabaseServerConfigured(env)) {
    throw new ApiHttpError(
      503,
      'SUPABASE_NOT_CONFIGURED',
      'Supabase authentication is not configured yet. Add SUPABASE_URL and SUPABASE_ANON_KEY to your environment.',
      false,
    );
  }

  const authHeader = getHeader(req.headers, 'authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new ApiHttpError(
      401,
      'UNAUTHORIZED',
      'Missing or invalid Authorization header. Please sign in again.',
      false,
    );
  }

  const accessToken = authHeader.slice('Bearer '.length).trim();
  if (!accessToken) {
    throw new ApiHttpError(
      401,
      'UNAUTHORIZED',
      'Empty authentication token. Please sign in again.',
      false,
    );
  }

  const authClient = createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const { data, error } = await authClient.auth.getUser(accessToken);
  if (error || !data.user) {
    throw new ApiHttpError(
      401,
      'UNAUTHORIZED',
      'Your session is invalid or has expired. Please sign in again.',
      false,
    );
  }

  const userClient = createUserSupabaseClient(accessToken);
  return {
    userId: data.user.id,
    email: data.user.email ?? '',
    accessToken,
    userClient,
  };
}
