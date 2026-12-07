# Ab Hogi Parhai

**Ab Hogi Parhai** is a course-grounded PDF study copilot built for university students. Students organize PDFs by course, extract text locally in the browser (with optional Gemini Vision OCR for scanned pages), ask strictly grounded questions with clickable page citations, and practice with source-cited MCQs and AI-graded short answers.

## Tech Stack

- **Frontend:** Vite 8, React 19, TypeScript, Tailwind CSS v4, `pdfjs-dist` (client-side PDF parsing & scanned-page rendering)
- **API Layer:** Shared TypeScript handlers in `server/*.ts`, served locally by Express (`server.ts`) and in production by Netlify Functions (`netlify/functions/api.ts`)
- **Database & Auth:** Supabase (PostgreSQL + `pgvector` + Row-Level Security + private Storage bucket for payment receipts)
- **AI Models:** Google Gemini via `@google/genai` (all model IDs centralized in `src/config/models.ts`)

## Local Setup

**Prerequisites:** Node.js 20+ (or Bun) and a configured Supabase project + Gemini API key.

1. **Install dependencies:**
   - Using Bun (matches `bun.lock`): `bun install`
   - Or using npm: `npm install --legacy-peer-deps` (`package-lock.json` is gitignored; do not commit it alongside `bun.lock`).
2. **Configure environment variables:**
   Copy `.env.example` to `.env` and fill in your credentials (never prefix server secrets with `VITE_`).
3. **Apply Supabase migrations** in order (`001` → `004`, see below).
4. **Run the development server:**
   ```bash
   npm run dev
   ```
   Opens the full app + `/api/*` backend at `http://localhost:3000`.

## Environment Variables

### Server-Only Secrets (NEVER prefix with `VITE_` or expose to the browser)

| Variable | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | Yes | Google Gemini API key used for Q&A, quiz, OCR, and embeddings |
| `SUPABASE_URL` | Yes | Supabase project URL |
| `SUPABASE_ANON_KEY` | Yes | Supabase anon/public key used with caller JWTs under RLS |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase service role key (used strictly server-side for atomic usage RPCs & admin payment approval) |
| `ADMIN_EMAILS` | Optional | Comma-separated admin emails allowed to review manual payment receipts at `/admin` |
| `API_DEADLINE_MS` | Optional | Per-request deadline budget in ms for metered AI routes (default `25000`, clamped `5000`–`55000`). **Set to `~8500` if your Netlify site has a 10s function limit.** |

### Public Browser Variables (`VITE_*`)

| Variable | Required | Description |
|---|---|---|
| `VITE_SUPABASE_URL` | Yes | Supabase project URL for browser auth & receipt uploads |
| `VITE_SUPABASE_ANON_KEY` | Yes | Supabase anon key for browser auth |
| `VITE_PRO_PRICE_PKR` | Optional | Pro plan price in PKR shown on `/pricing` (default `999`) |
| `VITE_PAYMENT_JAZZCASH_NUMBER`, `VITE_PAYMENT_JAZZCASH_TITLE` | Optional | JazzCash transfer details displayed on `/pricing` |
| `VITE_PAYMENT_EASYPAISA_NUMBER`, `VITE_PAYMENT_EASYPAISA_TITLE` | Optional | Easypaisa transfer details displayed on `/pricing` |
| `VITE_PAYMENT_BANK_NAME`, `VITE_PAYMENT_BANK_ACCOUNT`, `VITE_PAYMENT_BANK_IBAN`, `VITE_PAYMENT_BANK_TITLE` | Optional | Local bank transfer details displayed on `/pricing` |

## Supabase Migration Order

Run SQL migrations in the Supabase SQL Editor strictly in order:

1. `supabase/migrations/001_initial_schema.sql` — Core tables (`courses`, `documents`, `chunks`, `usage`, `subscriptions`, `payment_submissions`), RLS policies, `match_chunks`, and `payment-receipts` bucket.
2. `supabase/migrations/002_grants_and_ingestion.sql` — Explicit role grants and `merge_document_page_texts` RPC.
3. `supabase/migrations/003_payments_and_grants.sql` — Receipt storage policies, explicit grants, and `approve_payment_submission` atomic RPC.
4. `supabase/migrations/004_usage_v2.sql` — Per-action `usage_counters` table (PKT day boundaries), RLS, and atomic `try_consume_usage` / `refund_usage` RPCs (additive; preserves `public.usage` for v1 compatibility).

## Scripts

| Script | Description |
|---|---|
| `npm run dev` | Run local Express + Vite dev server (`tsx server.ts`) |
| `npm run lint` | TypeScript typecheck (`tsc --noEmit`) |
| `npm test` | Run all server and library unit tests (`tsx --test server/*.test.ts src/lib/*.test.ts`) |
| `npm run build` | Production Vite client build into `dist/` |
| `npm run build:functions` | Bundle Netlify Function entry (`netlify/functions/api.ts`) with `esbuild` |
| `npm run preview` | Preview built client bundle |
| `npm run start` | Start Express server (`NODE_ENV=production` serves `dist/`) |

## Deployment Notes (Netlify + Supabase)

### Safe Rollout Order for v2 (`004_usage_v2.sql`)

1. Run `supabase/migrations/004_usage_v2.sql` on your **TEST / staging** Supabase project first.
2. Verify the table, RLS policy, and RPCs (`try_consume_usage`, `refund_usage`) against a test account.
3. Run `supabase/migrations/004_usage_v2.sql` on your **PRODUCTION** Supabase project. This migration is strictly additive and leaves `public.usage` untouched, so live v1 users are unaffected.
4. Only **after** the production migration succeeds, push/merge the v2 code to deploy.

> **Warning — Netlify Branch Deploys & Env Vars:** By default, Netlify branch deploys and deploy previews inherit **production** environment variables unless each variable is explicitly scoped to specific deploy contexts or branches. Scope `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `VITE_SUPABASE_*` by deploy context in Netlify before testing a branch deploy against staging data.

### Netlify Function Timeout

- Free/Starter Netlify Functions default to a **10s** execution limit (Pro supports up to 26s). Set `API_DEADLINE_MS=8500` in Netlify environment variables if your site uses the 10s limit so upstream Gemini calls abort cleanly with a 1.5s safety margin for credit refunds before Netlify kills the invocation.
- Ensure `netlify.toml` redirects `/api/*` → `/.netlify/functions/api/:splat` and `/*` → `/index.html`, and add your Netlify origin to Supabase Auth **Redirect URLs**.
