import type { ApiErrorPayload } from '../src/types/domain.ts';

export interface ApiRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string | undefined>;
  body: unknown;
}

export interface ApiResponse {
  status: number;
  headers?: Record<string, string>;
  body: unknown;
}

export class ApiHttpError extends Error {
  public readonly status: number;
  public readonly code: ApiErrorPayload['code'];
  public readonly retryable: boolean;

  constructor(
    status: number,
    code: ApiErrorPayload['code'],
    message: string,
    retryable = false,
  ) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }

  toPayload(): ApiErrorPayload {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
    };
  }
}

export function jsonResponse(status: number, body: unknown, headers?: Record<string, string>): ApiResponse {
  return {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
    body,
  };
}

export function errorResponse(err: unknown): ApiResponse {
  if (err instanceof ApiHttpError) {
    return jsonResponse(err.status, { error: err.toPayload() });
  }
  const message =
    err instanceof Error && err.message
      ? err.message
      : 'An unexpected server error occurred.';
  return jsonResponse(500, {
    error: {
      code: 'INTERNAL_ERROR',
      message,
      retryable: true,
    } satisfies ApiErrorPayload,
  });
}

export function getHeader(
  headers: Record<string, string | undefined>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return value;
    }
  }
  return undefined;
}
