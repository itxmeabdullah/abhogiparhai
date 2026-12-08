import type { UsageKind } from '../src/types/domain.ts';

const UUID_SEGMENT_REGEX =
  /\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?=\/|$)/g;

export interface ApiLogContext {
  kind?: UsageKind;
  topSimilarity?: number;
  found?: boolean;
  model?: string;
  attempt?: number;
}

export interface ApiLogEntry {
  route: string;
  method: string;
  status: number;
  ms: number;
  kind?: UsageKind;
  topSimilarity?: number;
  found?: boolean;
  model?: string;
  attempt?: number;
}

export function normalizeRouteForLog(path: string): string {
  return path.replace(UUID_SEGMENT_REGEX, '/:id');
}

export function buildApiLogPayload(entry: ApiLogEntry): ApiLogEntry {
  return {
    route: normalizeRouteForLog(entry.route),
    method: entry.method.toUpperCase(),
    status: entry.status,
    ms: Math.max(0, Math.round(entry.ms)),
    ...(entry.kind ? { kind: entry.kind } : {}),
    ...(typeof entry.topSimilarity === 'number' && Number.isFinite(entry.topSimilarity)
      ? { topSimilarity: Math.round(entry.topSimilarity * 1000) / 1000 }
      : {}),
    ...(typeof entry.found === 'boolean' ? { found: entry.found } : {}),
    ...(entry.model ? { model: entry.model } : {}),
    ...(typeof entry.attempt === 'number' && Number.isFinite(entry.attempt)
      ? { attempt: Math.max(1, Math.trunc(entry.attempt)) }
      : {}),
  };
}

export function logApiCall(entry: ApiLogEntry): void {
  console.info(JSON.stringify(buildApiLogPayload(entry)));
}
