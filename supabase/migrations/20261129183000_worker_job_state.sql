-- Resume cursor for Vercel Cron workers (RSS, events, YouTube views).
-- service_role only. No public read. Safe to re-run.

create table if not exists public.worker_job_state (
  job text primary key,
  cursor jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint worker_job_state_job_check check (char_length(job) between 1 and 64)
);

comment on table public.worker_job_state is
  'Chunk cursor for parska cron workers. Written only by service_role.';

alter table public.worker_job_state enable row level security;

revoke all on table public.worker_job_state from anon, authenticated;
grant all on table public.worker_job_state to service_role;
