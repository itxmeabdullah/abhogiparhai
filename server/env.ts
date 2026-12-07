import { parseApiDeadlineMs } from './deadline.ts';

export interface ServerEnv {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  geminiApiKey: string;
  adminEmails: string[];
  apiDeadlineMs: number;
}

export function getServerEnv(): ServerEnv {
  const supabaseUrl = (
    process.env.SUPABASE_URL ??
    process.env.VITE_SUPABASE_URL ??
    ''
  ).trim();

  const supabaseAnonKey = (
    process.env.SUPABASE_ANON_KEY ??
    process.env.VITE_SUPABASE_ANON_KEY ??
    ''
  ).trim();

  const supabaseServiceRoleKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  ).trim();

  const geminiApiKey = (process.env.GEMINI_API_KEY ?? '').trim();

  const adminEmails = (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);

  const apiDeadlineMs = parseApiDeadlineMs(process.env.API_DEADLINE_MS);

  return {
    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceRoleKey,
    geminiApiKey,
    adminEmails,
    apiDeadlineMs,
  };
}

export function isSupabaseServerConfigured(env: ServerEnv = getServerEnv()): boolean {
  return env.supabaseUrl.length > 0 && env.supabaseAnonKey.length > 0;
}

export function isAdminEmail(email: string, env: ServerEnv = getServerEnv()): boolean {
  if (!email) return false;
  return env.adminEmails.includes(email.trim().toLowerCase());
}
