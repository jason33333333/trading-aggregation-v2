create table if not exists public.audit_events (
  event_id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  event_type text not null check (event_type ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  actor_id uuid references auth.users(id) on delete set null,
  actor_type text not null check (actor_type in ('user','admin','moderator','service','agent','system')),
  module text not null check (length(module) between 1 and 80),
  action text not null check (length(action) between 1 and 120),
  target_type text,
  target_id text,
  status text not null check (status in ('started','success','failure','partial')),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  correlation_id text,
  environment text not null default 'production',
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  error_code text,
  error_summary text,
  archived_at timestamptz
);
create index if not exists audit_events_occurred_at_idx on public.audit_events (occurred_at desc);
create index if not exists audit_events_archive_idx on public.audit_events (archived_at, occurred_at) where archived_at is null;
create index if not exists audit_events_actor_idx on public.audit_events (actor_id, occurred_at desc);
alter table public.audit_events enable row level security;
revoke all on public.audit_events from anon, authenticated;
grant insert on public.audit_events to authenticated;
grant select, update on public.audit_events to service_role;
drop policy if exists "Users may append their own audit events" on public.audit_events;
create policy "Users may append their own audit events" on public.audit_events for insert to authenticated
with check (actor_id = (select auth.uid()) and actor_type in ('user','admin','moderator'));
drop policy if exists "Service role manages audit archive" on public.audit_events;
create policy "Service role manages audit archive" on public.audit_events for all to service_role using (true) with check (true);
comment on table public.audit_events is 'Append-oriented operational audit queue. Exported in batches to the private GitHub repository; never store credentials or direct personal data.';
