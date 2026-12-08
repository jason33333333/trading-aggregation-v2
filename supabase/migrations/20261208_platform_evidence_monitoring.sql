-- Scheduled monitoring for already-reviewed platform evidence.
-- Alerts are review candidates only; HTTP metadata changes never auto-change platform verification.
begin;

create table if not exists public.platform_evidence_monitoring (
  id uuid primary key default gen_random_uuid(),
  evidence_id uuid not null unique references public.platform_evidence(id) on delete cascade,
  platform_id uuid not null references public.platforms(id) on delete cascade,
  source_url text not null,
  last_http_status integer,
  last_final_url text,
  last_etag text,
  last_modified text,
  last_checked_at timestamptz,
  consecutive_failures integer not null default 0,
  last_error text,
  updated_at timestamptz not null default now()
);

create index if not exists platform_evidence_monitoring_checked_idx
  on public.platform_evidence_monitoring(last_checked_at);

create table if not exists public.platform_evidence_change_events (
  id uuid primary key default gen_random_uuid(),
  evidence_id uuid not null references public.platform_evidence(id) on delete cascade,
  platform_id uuid not null references public.platforms(id) on delete cascade,
  event_key text not null,
  event_type text not null check (event_type in ('http_error','redirect_domain_changed','source_metadata_changed')),
  previous_value text,
  current_value text,
  detected_at timestamptz not null default now(),
  review_status text not null default 'pending' check (review_status in ('pending','reviewed','dismissed')),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_note text not null default '',
  unique(evidence_id,event_key)
);

create index if not exists platform_evidence_change_events_queue_idx
  on public.platform_evidence_change_events(review_status,detected_at desc);

alter table public.platform_evidence_monitoring enable row level security;
alter table public.platform_evidence_change_events enable row level security;

drop policy if exists platform_evidence_monitoring_staff on public.platform_evidence_monitoring;
create policy platform_evidence_monitoring_staff on public.platform_evidence_monitoring
  for all using (public.is_staff()) with check (public.is_staff());

drop policy if exists platform_evidence_change_events_staff on public.platform_evidence_change_events;
create policy platform_evidence_change_events_staff on public.platform_evidence_change_events
  for all using (public.is_staff()) with check (public.is_staff());

grant select, insert, update, delete on public.platform_evidence_monitoring to authenticated;
grant select, insert, update, delete on public.platform_evidence_change_events to authenticated;

commit;
