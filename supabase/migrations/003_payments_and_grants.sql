-- Ab Hogi Parhai: Batch 4 — Payment Receipts Bucket, Atomic Approval RPC & Explicit Grants
-- Run this after 001_initial_schema.sql and 002_grants_and_ingestion.sql in your Supabase SQL Editor.

-- 1. Ensure private storage bucket for manual payment screenshots exists
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'payment-receipts',
  'payment-receipts',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- 2. Storage object policies: authenticated users can upload/read ONLY inside <auth.uid()>/ folder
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

drop policy if exists "receipts_delete_own_folder" on storage.objects;
create policy "receipts_delete_own_folder" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 3. Explicit table grants for usage, subscriptions, and payment_submissions
grant usage on schema public to authenticated, service_role;

grant select on table public.usage to authenticated;
grant select, insert, update, delete on table public.usage to service_role;

grant select on table public.subscriptions to authenticated;
grant select, insert, update, delete on table public.subscriptions to service_role;

grant select, insert on table public.payment_submissions to authenticated;
grant select, insert, update, delete on table public.payment_submissions to service_role;

-- 4. Explicit execute grant on daily usage increment function (server service_role only)
grant execute on function public.increment_daily_usage(uuid, date) to service_role;

-- 5. Atomic manual payment approval helper (invoked only by server service_role after ADMIN_EMAILS check)
create or replace function public.approve_payment_submission(
  p_submission_id uuid,
  p_admin_email text,
  p_duration_days integer default 30,
  p_admin_note text default null
)
returns table (
  submission_id uuid,
  target_user_id uuid,
  new_paid_until timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
  v_current_status text;
  v_existing_paid_until timestamptz;
  v_base_time timestamptz;
  v_paid_until timestamptz;
  v_days integer := least(greatest(coalesce(p_duration_days, 30), 1), 365);
begin
  select user_id, status
  into v_user_id, v_current_status
  from public.payment_submissions
  where id = p_submission_id
  for update;

  if v_user_id is null then
    raise exception 'Payment submission not found';
  end if;

  if v_current_status = 'approved' then
    raise exception 'Payment submission is already approved';
  end if;

  select paid_until
  into v_existing_paid_until
  from public.subscriptions
  where user_id = v_user_id;

  v_base_time := greatest(coalesce(v_existing_paid_until, now()), now());
  v_paid_until := v_base_time + make_interval(days => v_days);

  update public.payment_submissions
  set
    status = 'approved',
    admin_note = nullif(trim(coalesce(p_admin_note, '')), ''),
    reviewed_by = p_admin_email,
    reviewed_at = now()
  where id = p_submission_id;

  insert into public.subscriptions (user_id, plan, paid_until, updated_at)
  values (v_user_id, 'pro', v_paid_until, now())
  on conflict (user_id)
  do update set
    plan = 'pro',
    paid_until = excluded.paid_until,
    updated_at = now();

  return query select p_submission_id, v_user_id, v_paid_until;
end;
$$;

revoke all on function public.approve_payment_submission(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.approve_payment_submission(uuid, text, integer, text) to service_role;
