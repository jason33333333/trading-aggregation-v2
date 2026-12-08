-- Store bounded content fingerprints for official evidence pages.
-- Hash changes create review candidates only; they never alter verification/publication state.
begin;
alter table public.platform_evidence_monitoring
  add column if not exists last_content_sha256 text,
  add column if not exists last_content_checked_at timestamptz,
  add column if not exists last_content_type text,
  add column if not exists last_content_bytes integer,
  add column if not exists last_content_error text;
alter table public.platform_evidence_change_events
  drop constraint if exists platform_evidence_change_events_event_type_check;
alter table public.platform_evidence_change_events
  add constraint platform_evidence_change_events_event_type_check
  check (event_type in ('http_error','redirect_domain_changed','source_metadata_changed','source_content_changed'));
commit;
