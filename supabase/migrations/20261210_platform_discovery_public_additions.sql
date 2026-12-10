alter table public.platform_profile_research_runs
  add column if not exists public_discovery_platforms_added integer not null default 0;
