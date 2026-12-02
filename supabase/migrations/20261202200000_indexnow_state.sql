-- Last IndexNow snapshot and a short log of submitted URLs.
-- service_role only. The first cron run stores the snapshot and submits nothing.
-- Hashes only: bios and the IndexNow key are not written here.

create table if not exists public.indexnow_state (
  id text primary key,
  snapshot jsonb not null,
  retry_after_until timestamptz,
  updated_at timestamptz not null default now(),
  constraint indexnow_state_id_check check (id = 'indexnow'),
  constraint indexnow_state_snapshot_check check (
    jsonb_typeof(snapshot) = 'object'
    and snapshot->>'v' = '1'
    and jsonb_typeof(snapshot->'events') = 'object'
    and jsonb_typeof(snapshot->'people') = 'object'
    and jsonb_typeof(snapshot->'specials') = 'object'
    and octet_length(snapshot::text) between 2 and 12000000
  )
);

comment on table public.indexnow_state is
  'Hash snapshot for /api/cron/indexnow. Written only by service_role.';

create table if not exists public.indexnow_submissions (
  url text primary key,
  submitted_at timestamptz not null default now(),
  constraint indexnow_submissions_url_check check (
    char_length(url) between 20 and 2000
    and url ~ '^https://parska\.pl/[a-z0-9][a-z0-9/_-]*$'
  )
);

comment on table public.indexnow_submissions is
  'URLs accepted by IndexNow. The same URL is skipped for a short window.';

create index if not exists indexnow_submissions_submitted_at_idx
  on public.indexnow_submissions (submitted_at);

alter table public.indexnow_state enable row level security;
alter table public.indexnow_submissions enable row level security;

revoke all on table public.indexnow_state from public, anon, authenticated;
revoke all on table public.indexnow_submissions from public, anon, authenticated;

grant all on table public.indexnow_state to service_role;
grant all on table public.indexnow_submissions to service_role;
