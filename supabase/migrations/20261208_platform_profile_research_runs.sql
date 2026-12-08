-- Durable execution history for the official platform profile research crawler.
begin;
create table if not exists public.platform_profile_research_runs (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'running' check (status in ('running','succeeded','partial','failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms integer,
  platforms_scanned integer not null default 0,
  pages_scanned integer not null default 0,
  evidence_added integer not null default 0,
  duplicates integer not null default 0,
  failed_pages integer not null default 0,
  error_summary text not null default '',
  results jsonb not null default '[]'::jsonb
);
create index if not exists platform_profile_research_runs_started_idx
  on public.platform_profile_research_runs(started_at desc);
alter table public.platform_profile_research_runs enable row level security;
drop policy if exists platform_profile_research_runs_staff on public.platform_profile_research_runs;
create policy platform_profile_research_runs_staff on public.platform_profile_research_runs
  for select using (public.is_staff());
grant select on public.platform_profile_research_runs to authenticated;
commit;
