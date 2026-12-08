-- Store bounded normalized text for future comparison and bounded excerpts on change events.
-- Review aid only; it never changes evidence or platform verification state.
begin;
alter table public.platform_evidence_monitoring add column if not exists last_content_text text;
alter table public.platform_evidence_monitoring drop constraint if exists platform_evidence_monitoring_last_content_text_size_check;
alter table public.platform_evidence_monitoring add constraint platform_evidence_monitoring_last_content_text_size_check
  check (last_content_text is null or char_length(last_content_text) <= 12000);
alter table public.platform_evidence_change_events
  add column if not exists previous_excerpt text,
  add column if not exists current_excerpt text,
  add column if not exists excerpt_truncated boolean not null default false;
alter table public.platform_evidence_change_events drop constraint if exists platform_evidence_change_events_excerpt_size_check;
alter table public.platform_evidence_change_events add constraint platform_evidence_change_events_excerpt_size_check
  check ((previous_excerpt is null or char_length(previous_excerpt) <= 900) and
         (current_excerpt is null or char_length(current_excerpt) <= 900));
commit;
