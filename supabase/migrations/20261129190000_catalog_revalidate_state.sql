-- One row: the last catalog stamp seen by /api/cron/revalidate-catalog.
-- service_role only. The cron skips cache invalidation when the stamp matches.

create table if not exists public.catalog_revalidate_state (
  id text primary key,
  fingerprint text not null,
  checked_at timestamptz not null default now(),
  constraint catalog_revalidate_state_id_check check (id = 'catalog'),
  constraint catalog_revalidate_state_fingerprint_check check (
    char_length(fingerprint) between 1 and 500
  )
);

alter table public.catalog_revalidate_state enable row level security;

revoke all on table public.catalog_revalidate_state from public, anon, authenticated;
grant all on table public.catalog_revalidate_state to service_role;
