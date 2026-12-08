-- Staff-only execution history for scheduled platform evidence monitoring.
begin;
create table if not exists public.platform_evidence_monitor_runs (
  id uuid primary key default gen_random_uuid(),
  trigger_source text not null default 'scheduled' check (trigger_source in ('scheduled','manual')),
  status text not null default 'running' check (status in ('running','succeeded','partial','failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms integer,
  platforms_scanned integer not null default 0,
  platforms_succeeded integer not null default 0,
  platforms_failed integer not null default 0,
  evidence_scanned integer not null default 0,
  evidence_succeeded integer not null default 0,
  evidence_failed integer not null default 0,
  alerts_created integer not null default 0,
  error_summary text not null default ''
);
create index if not exists platform_evidence_monitor_runs_started_idx
  on public.platform_evidence_monitor_runs(started_at desc);
alter table public.platform_evidence_monitor_runs enable row level security;
drop policy if exists platform_evidence_monitor_runs_staff on public.platform_evidence_monitor_runs;
create policy platform_evidence_monitor_runs_staff on public.platform_evidence_monitor_runs
  for all using (public.is_staff()) with check (public.is_staff());
grant select, insert, update on public.platform_evidence_monitor_runs to authenticated;
commit;
