-- Stop the RSS workers (Vercel Cron /api/cron/rss and the Python GitHub Actions
-- worker triggered by pg_cron standup-rss-tick) from inserting the same video twice.
--
-- Three duplicate pairs exist, and in each one row is approved and one is rejected:
--   TStxJOxJTdo  ids 14214 approved / 14215 rejected
--   O59dP_-kfAk  ids 14201 approved / 14202 rejected
--   SpVIV__UXTo  ids 14110 approved / 14111 rejected
-- A full unique index on external_id cannot be created while the rejected copies
-- stay. They are kept on purpose, so the unique index is partial and covers only
-- rows whose status is not 'rejected'. Both workers check existing external_ids
-- across all statuses before inserting, so a video stored only as rejected is
-- not inserted again.
--
-- external_id alone (not source_id, external_id): no external_id is shared by
-- two sources today, and the duplicates are same-source pairs.

create unique index if not exists content_items_external_id_not_rejected_key
  on public.content_items (external_id)
  where (status is distinct from 'rejected');

comment on index public.content_items_external_id_not_rejected_key is
  'At most one non-rejected content_items row per external_id. Rejected copies of older duplicates are excluded.';

-- Insert used by the Vercel RSS worker. ON CONFLICT DO NOTHING needs the partial
-- index predicate, which PostgREST upsert cannot send, so the worker calls this
-- function. Returns only the rows that were actually inserted.
create or replace function public.insert_rss_content_items(p_rows jsonb)
returns table (id bigint, external_id text, status text)
language sql
security invoker
set search_path = public
as $$
  insert into public.content_items as ci (
    source_id,
    external_id,
    title,
    description,
    url,
    thumbnail_url,
    published_at,
    content_type,
    status,
    category_id,
    show_id,
    possible_duplicate_of,
    duration_seconds,
    view_count,
    views_updated_at
  )
  select
    r.source_id,
    r.external_id,
    r.title,
    r.description,
    r.url,
    r.thumbnail_url,
    r.published_at,
    r.content_type,
    coalesce(r.status, 'pending'),
    r.category_id,
    r.show_id,
    r.possible_duplicate_of,
    r.duration_seconds,
    r.view_count,
    r.views_updated_at
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as r (
    source_id bigint,
    external_id text,
    title text,
    description text,
    url text,
    thumbnail_url text,
    published_at timestamptz,
    content_type text,
    status text,
    category_id bigint,
    show_id bigint,
    possible_duplicate_of bigint,
    duration_seconds integer,
    view_count bigint,
    views_updated_at timestamptz
  )
  where not exists (
    -- All statuses, including rejected. The partial index alone would let a
    -- video that exists only as rejected be inserted again.
    select 1 from public.content_items existing
    where existing.external_id = r.external_id
  )
  on conflict (external_id) where (status is distinct from 'rejected') do nothing
  returning ci.id, ci.external_id, ci.status;
$$;

revoke all on function public.insert_rss_content_items(jsonb) from public, anon, authenticated;
grant execute on function public.insert_rss_content_items(jsonb) to service_role;
