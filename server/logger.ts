import type { UsageKind } from '../src/types/domain.ts';

const UUID_SEGMENT_REGEX =
  /\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?=\/|$)/g;

export interface ApiLogContext {
  kind?: UsageKind;
}

export interface ApiLogEntry {
  route: string;
  method: string;
  status: number;
  ms: number;
  kind?: UsageKind;
}

export function normalizeRouteForLog(path: string): string {
  return path.replace(UUID_SEGMENT_REGEX, '/:id');
}

export function logApiCall(entry: ApiLogEntry): void {
  const payload: ApiLogEntry = {
    route: normalizeRouteForLog(entry.route),
    method: entry.method.toUpperCase(),
    status: entry.status,
    ms: Math.max(0, Math.round(entry.ms)),
    ...(entry.kind ? { kind: entry.kind } : {}),
  };
  console.info(JSON.stringify(payload));
}
