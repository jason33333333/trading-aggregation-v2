-- Allow a generic government source class while preserving existing source rows.
begin;
alter table public.information_sources
  drop constraint if exists information_sources_source_type_check;
alter table public.information_sources
  add constraint information_sources_source_type_check
  check (source_type in ('government','regulator','exchange','news_provider','education','other'));
commit;
