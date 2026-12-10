begin;
alter table public.platform_profile_research_runs
  add column if not exists platforms_total integer not null default 0,
  add column if not exists platforms_due integer not null default 0,
  add column if not exists platforms_remaining_due integer not null default 0,
  add column if not exists platforms_without_website integer not null default 0,
  add column if not exists platform_scan_batch_limit integer not null default 0,
  add column if not exists platform_scan_capacity_per_day integer not null default 0,
  add column if not exists scheduled_interval_minutes integer not null default 180,
  add column if not exists regulator_sources_total integer not null default 0,
  add column if not exists regulator_sources_due integer not null default 0,
  add column if not exists regulator_sources_remaining_due integer not null default 0,
  add column if not exists regulator_source_batch_limit integer not null default 0,
  add column if not exists regulator_source_capacity_per_day integer not null default 0,
  add column if not exists coverage_status text not null default 'unknown'
    check (coverage_status in ('unknown','complete','in_progress'));
create index if not exists platform_profile_research_runs_coverage_idx
  on public.platform_profile_research_runs(coverage_status, started_at desc);
commit;