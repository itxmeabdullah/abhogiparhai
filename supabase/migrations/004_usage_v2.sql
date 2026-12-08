-- Ab Hogi Parhai: v2 Guardrails — Per-Action Usage Metering & Atomic Quota RPCs
-- Run this AFTER 001_initial_schema.sql, 002_grants_and_ingestion.sql, and 003_payments_and_grants.sql.
-- Additive migration: keeps legacy public.usage table intact for v1 backward compatibility.

-- 1. Per-action daily usage counters (day is evaluated in Asia/Karachi PKT by the server)
create table if not exists public.usage_counters (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('qa', 'qa_miss', 'quiz', 'grade', 'ocr_page', 'embed_chunk')),
  count integer not null default 0 check (count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, day, kind)
);

-- 2. Strict Row-Level Security: authenticated users may read ONLY their own rows; all writes happen via service_role RPCs
alter table public.usage_counters enable row level security;

drop policy if exists "usage_counters_select_own" on public.usage_counters;
create policy "usage_counters_select_own" on public.usage_counters
  for select using (auth.uid() = user_id);

-- 3. Explicit schema & table grants
grant usage on schema public to authenticated, service_role;
grant select on table public.usage_counters to authenticated;
grant all on table public.usage_counters to service_role;

-- 4. Atomic conditional increment: reserves p_amount iff current_count + p_amount <= p_limit.
-- Returns (allowed=true, new_count) on success, or (allowed=false, current_count) when it would exceed p_limit.
create or replace function public.try_consume_usage(
  p_user_id uuid,
  p_day date,
  p_kind text,
  p_amount integer,
  p_limit integer
)
returns table (
  allowed boolean,
  new_count integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_count integer;
  v_current integer;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'p_amount must be a positive integer';
  end if;

  if p_limit is null or p_limit < 0 then
    raise exception 'p_limit must be a non-negative integer';
  end if;

  -- Guard against first-row inserts that already exceed p_limit (no conflict to trigger WHERE)
  if p_amount > p_limit then
    select uc.count
    into v_current
    from public.usage_counters uc
    where uc.user_id = p_user_id
      and uc.day = p_day
      and uc.kind = p_kind;

    return query select false, coalesce(v_current, 0);
    return;
  end if;

  insert into public.usage_counters as uc (user_id, day, kind, count, updated_at)
  values (p_user_id, p_day, p_kind, p_amount, now())
  on conflict (user_id, day, kind)
  do update set
    count = uc.count + p_amount,
    updated_at = now()
  where uc.count + p_amount <= p_limit
  returning uc.count into v_new_count;

  if found then
    return query select true, v_new_count;
  else
    select uc.count
    into v_current
    from public.usage_counters uc
    where uc.user_id = p_user_id
      and uc.day = p_day
      and uc.kind = p_kind;

    return query select false, coalesce(v_current, 0);
  end if;
end;
$$;

revoke all on function public.try_consume_usage(uuid, date, text, integer, integer) from public, anon, authenticated;
grant execute on function public.try_consume_usage(uuid, date, text, integer, integer) to service_role;

-- 5. Safe refund helper: decrements usage counter when upstream AI/embedding fails, never dropping below 0.
create or replace function public.refund_usage(
  p_user_id uuid,
  p_day date,
  p_kind text,
  p_amount integer
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_count integer;
begin
  if p_amount is null or p_amount <= 0 then
    select uc.count
    into v_new_count
    from public.usage_counters uc
    where uc.user_id = p_user_id
      and uc.day = p_day
      and uc.kind = p_kind;

    return coalesce(v_new_count, 0);
  end if;

  update public.usage_counters uc
  set
    count = greatest(0, uc.count - p_amount),
    updated_at = now()
  where uc.user_id = p_user_id
    and uc.day = p_day
    and uc.kind = p_kind
  returning uc.count into v_new_count;

  return coalesce(v_new_count, 0);
end;
$$;

revoke all on function public.refund_usage(uuid, date, text, integer) from public, anon, authenticated;
grant execute on function public.refund_usage(uuid, date, text, integer) to service_role;
