-- Ab Hogi Parhai: Explicit role grants & atomic page_texts merge helper
-- Run this after 001_initial_schema.sql in your Supabase SQL Editor.

-- 1. Explicit schema & table grants for authenticated users (governed by RLS) and service_role
grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete on table public.courses to authenticated, service_role;
grant select, insert, update, delete on table public.documents to authenticated, service_role;
grant select, insert, update, delete on table public.chunks to authenticated, service_role;
grant select on table public.usage to authenticated;
grant select, insert, update, delete on table public.usage to service_role;
grant select on table public.subscriptions to authenticated;
grant select, insert, update, delete on table public.subscriptions to service_role;
grant select, insert on table public.payment_submissions to authenticated;
grant select, insert, update, delete on table public.payment_submissions to service_role;

-- 2. Explicit execute grants on Batch 1 RPC functions
grant execute on function public.match_chunks(vector(768), uuid, uuid, uuid[], integer) to authenticated, service_role;
grant execute on function public.increment_daily_usage(uuid, date) to service_role;

-- 3. Atomic helper to merge batched page_texts JSONB without overwriting earlier batches
create or replace function public.merge_document_page_texts(
  p_document_id uuid,
  p_user_id uuid,
  p_page_texts jsonb
)
returns void
language plpgsql
security invoker
as $$
begin
  update public.documents
  set
    page_texts = coalesce(page_texts, '{}'::jsonb) || coalesce(p_page_texts, '{}'::jsonb),
    updated_at = now()
  where id = p_document_id
    and user_id = p_user_id;
end;
$$;

grant execute on function public.merge_document_page_texts(uuid, uuid, jsonb) to authenticated, service_role;
