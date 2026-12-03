-- Ab Hogi Parhai: Initial Schema with pgvector & strict Row-Level Security
-- Run this migration in your Supabase SQL Editor.

create extension if not exists vector;
create extension if not exists pgcrypto;

-- 1. Courses (scoped strictly to owning user)
create table if not exists public.courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 140),
  code text not null default '' check (char_length(code) <= 32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_courses_user_id on public.courses (user_id, created_at desc);

-- 2. Documents (stores page count, scanned page numbers, and per-page text for inspection modal)
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 240),
  file_name text not null check (char_length(trim(file_name)) between 1 and 260),
  page_count integer not null default 0 check (page_count >= 0),
  scanned_pages integer[] not null default '{}',
  page_texts jsonb not null default '{}'::jsonb,
  status text not null default 'indexing' check (status in ('indexing', 'ready', 'needs_ocr', 'error')),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_documents_user_course on public.documents (user_id, course_id, created_at desc);

-- 3. Chunks (768-dim normalized embeddings stored in pgvector)
create table if not exists public.chunks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  page integer not null check (page >= 1),
  chunk_index integer not null default 0 check (chunk_index >= 0),
  content text not null check (char_length(trim(content)) > 0),
  embedding vector(768) not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_chunks_user_course on public.chunks (user_id, course_id);
create index if not exists idx_chunks_document_page on public.chunks (document_id, page);
create index if not exists idx_chunks_embedding_hnsw
  on public.chunks using hnsw (embedding vector_cosine_ops);

-- 4. Daily usage tracking (server-enforced free/paid question caps)
create table if not exists public.usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  count integer not null default 0 check (count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

-- 5. Subscriptions (updated only by server after manual admin approval)
create table if not exists public.subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  paid_until timestamptz,
  plan text not null default 'free' check (plan in ('free', 'pro')),
  updated_at timestamptz not null default now()
);

-- 6. Manual payment submissions (JazzCash / Easypaisa / Bank transfer receipts)
create table if not exists public.payment_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  user_email text not null,
  method text not null check (method in ('jazzcash', 'easypaisa', 'bank')),
  reference_id text not null check (char_length(trim(reference_id)) between 3 and 100),
  amount_pkr integer not null check (amount_pkr > 0),
  receipt_path text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  admin_note text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_payment_submissions_user on public.payment_submissions (user_id, created_at desc);
create index if not exists idx_payment_submissions_status on public.payment_submissions (status, created_at asc);

-- ============================================================================
-- Row-Level Security (RLS) — every table restricts users strictly to own rows
-- ============================================================================

alter table public.courses enable row level security;
alter table public.documents enable row level security;
alter table public.chunks enable row level security;
alter table public.usage enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payment_submissions enable row level security;

-- Courses policies
drop policy if exists "courses_select_own" on public.courses;
create policy "courses_select_own" on public.courses
  for select using (auth.uid() = user_id);

drop policy if exists "courses_insert_own" on public.courses;
create policy "courses_insert_own" on public.courses
  for insert with check (auth.uid() = user_id);

drop policy if exists "courses_update_own" on public.courses;
create policy "courses_update_own" on public.courses
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "courses_delete_own" on public.courses;
create policy "courses_delete_own" on public.courses
  for delete using (auth.uid() = user_id);

-- Documents policies
drop policy if exists "documents_select_own" on public.documents;
create policy "documents_select_own" on public.documents
  for select using (auth.uid() = user_id);

drop policy if exists "documents_insert_own" on public.documents;
create policy "documents_insert_own" on public.documents
  for insert with check (auth.uid() = user_id);

drop policy if exists "documents_update_own" on public.documents;
create policy "documents_update_own" on public.documents
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "documents_delete_own" on public.documents;
create policy "documents_delete_own" on public.documents
  for delete using (auth.uid() = user_id);

-- Chunks policies
drop policy if exists "chunks_select_own" on public.chunks;
create policy "chunks_select_own" on public.chunks
  for select using (auth.uid() = user_id);

drop policy if exists "chunks_insert_own" on public.chunks;
create policy "chunks_insert_own" on public.chunks
  for insert with check (auth.uid() = user_id);

drop policy if exists "chunks_delete_own" on public.chunks;
create policy "chunks_delete_own" on public.chunks
  for delete using (auth.uid() = user_id);

-- Usage policies (read-only for authenticated client; writes happen via server/service role)
drop policy if exists "usage_select_own" on public.usage;
create policy "usage_select_own" on public.usage
  for select using (auth.uid() = user_id);

-- Subscriptions policies (read-only for authenticated client; admin approval writes via server/service role)
drop policy if exists "subscriptions_select_own" on public.subscriptions;
create policy "subscriptions_select_own" on public.subscriptions
  for select using (auth.uid() = user_id);

-- Payment submissions policies (users read & submit their own pending receipts; never self-approve)
drop policy if exists "payment_submissions_select_own" on public.payment_submissions;
create policy "payment_submissions_select_own" on public.payment_submissions
  for select using (auth.uid() = user_id);

drop policy if exists "payment_submissions_insert_own" on public.payment_submissions;
create policy "payment_submissions_insert_own" on public.payment_submissions
  for insert with check (auth.uid() = user_id and status = 'pending');

-- ============================================================================
-- pgvector similarity search RPC (always scoped to authenticated user_id + course_id)
-- ============================================================================

create or replace function public.match_chunks(
  query_embedding vector(768),
  p_user_id uuid,
  p_course_id uuid,
  p_document_ids uuid[] default null,
  match_count integer default 8
)
returns table (
  id uuid,
  document_id uuid,
  document_title text,
  page integer,
  content text,
  similarity double precision
)
language sql
stable
security invoker
as $$
  select
    c.id,
    c.document_id,
    d.title as document_title,
    c.page,
    c.content,
    1 - (c.embedding <=> query_embedding) as similarity
  from public.chunks c
  inner join public.documents d on d.id = c.document_id
  where c.user_id = p_user_id
    and d.user_id = p_user_id
    and c.course_id = p_course_id
    and (p_document_ids is null or c.document_id = any(p_document_ids))
  order by c.embedding <=> query_embedding asc
  limit least(greatest(match_count, 1), 24);
$$;

-- Atomic daily usage increment helper (invoked by server service role after quota check)
create or replace function public.increment_daily_usage(
  p_user_id uuid,
  p_day date
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  new_count integer;
begin
  insert into public.usage (user_id, day, count, updated_at)
  values (p_user_id, p_day, 1, now())
  on conflict (user_id, day)
  do update set
    count = public.usage.count + 1,
    updated_at = now()
  returning count into new_count;

  return new_count;
end;
$$;

-- Storage bucket for payment receipts (private bucket; users upload inside <user_id>/ prefix)
insert into storage.buckets (id, name, public)
values ('payment-receipts', 'payment-receipts', false)
on conflict (id) do nothing;

drop policy if exists "receipts_insert_own_folder" on storage.objects;
create policy "receipts_insert_own_folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "receipts_select_own_folder" on storage.objects;
create policy "receipts_select_own_folder" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
