import { supabase } from './supabaseClient';
import type { ApiErrorPayload } from '../types/domain';

export class ClientApiError extends Error {
  public readonly status: number;
  public readonly code: ApiErrorPayload['code'];
  public readonly retryable: boolean;

  constructor(
    status: number,
    code: ApiErrorPayload['code'],
    message: string,
    retryable: boolean,
  ) {
    super(message);
    this.name = 'ClientApiError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export interface ApiFetchOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  requireAuth?: boolean;
  signal?: AbortSignal;
}

export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions = {},
): Promise<T> {
  const { method = 'GET', body, requireAuth = true, signal } = options;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (requireAuth) {
    if (!supabase) {
      throw new ClientApiError(
        503,
        'SUPABASE_NOT_CONFIGURED',
        'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
        false,
      );
    }
    const { data, error } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (error || !token) {
      throw new ClientApiError(
        401,
        'UNAUTHORIZED',
        'You need to sign in before making this request.',
        false,
      );
    }
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const offline = typeof navigator !== 'undefined' && !navigator.onLine;
    throw new ClientApiError(
      0,
      'NETWORK_ERROR',
      offline
        ? 'You appear to be offline. Reconnect and retry.'
        : 'Network error while reaching the server. Check your connection and retry.',
      true,
    );
  }

  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const apiErr = (parsed as { error?: Partial<ApiErrorPayload> } | null)?.error;
    const code: ApiErrorPayload['code'] =
      apiErr?.code ??
      (response.status === 401
        ? 'UNAUTHORIZED'
        : response.status === 429
          ? 'RATE_LIMIT'
          : 'INTERNAL_ERROR');
    const message =
      typeof apiErr?.message === 'string' && apiErr.message.length > 0
        ? apiErr.message
        : `Request failed with HTTP ${response.status}.`;
    const retryable =
      typeof apiErr?.retryable === 'boolean'
        ? apiErr.retryable
        : response.status >= 500 || response.status === 429;
    throw new ClientApiError(response.status, code, message, retryable);
  }

  return parsed as T;
}
