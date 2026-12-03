import { handleApiRequest } from '../../server/apiRouter.ts';

export default async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const headers: Record<string, string | undefined> = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });

  let body: unknown = undefined;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const contentType = headers['content-type'] ?? '';
    if (contentType.includes('application/json')) {
      try {
        body = await request.json();
      } catch {
        return new Response(
          JSON.stringify({
            error: {
              code: 'BAD_REQUEST',
              message: 'Invalid JSON request body.',
              retryable: false,
            },
          }),
          {
            status: 400,
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
          },
        );
      }
    }
  }

  const result = await handleApiRequest({
    method: request.method,
    path: url.pathname,
    query: url.searchParams,
    headers,
    body,
  });

  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: result.headers ?? { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
