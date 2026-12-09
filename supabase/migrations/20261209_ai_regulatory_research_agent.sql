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
create table if not exists public.platform_profile_research_state (
  platform_id uuid primary key references public.platforms(id) on delete cascade,
  last_scanned_at timestamptz not null,
  last_status text not null default 'succeeded' check (last_status in ('succeeded','partial','failed')),
  last_pages_seen integer not null default 0,
  last_evidence_added integer not null default 0,
  last_duplicates integer not null default 0,
  last_failed_pages integer not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists platform_profile_research_state_scan_idx
  on public.platform_profile_research_state(last_scanned_at asc);
alter table public.platform_profile_research_state enable row level security;
drop policy if exists platform_profile_research_state_staff on public.platform_profile_research_state;
create policy platform_profile_research_state_staff on public.platform_profile_research_state
  for select using (public.is_staff());
grant select on public.platform_profile_research_state to authenticated;
alter table public.platform_profile_research_runs enable row level security;
drop policy if exists platform_profile_research_runs_staff on public.platform_profile_research_runs;
create policy platform_profile_research_runs_staff on public.platform_profile_research_runs
  for select using (public.is_staff());
grant select on public.platform_profile_research_runs to authenticated;
commit;

-- AI-assisted regulatory lead extraction is tracked separately from verified records.
alter table public.platform_profile_research_runs
  add column if not exists regulatory_candidates_added integer not null default 0,
  add column if not exists ai_extraction_status text not null default 'not_run',
  add column if not exists ai_model text not null default '';
