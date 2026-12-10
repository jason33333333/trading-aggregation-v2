begin;
alter table public.platform_regulatory_sources
  drop constraint if exists platform_regulatory_sources_lookup_method_check;
alter table public.platform_regulatory_sources
  add constraint platform_regulatory_sources_lookup_method_check
  check (lookup_method in ('search_portal','download','api','esma_solr_m2m'));
alter table public.platform_regulatory_sources
  add column if not exists adapter_cursor integer not null default 0,
  add column if not exists adapter_total integer not null default 0;
alter table public.platform_regulatory_sources
  add constraint platform_regulatory_sources_adapter_cursor_nonnegative
  check (adapter_cursor >= 0 and adapter_total >= 0) not valid;
alter table public.platform_regulatory_sources
  validate constraint platform_regulatory_sources_adapter_cursor_nonnegative;
update public.platform_regulatory_sources
set lookup_method='esma_solr_m2m',
    adapter_cursor=0,
    adapter_total=0,
    updated_at=now()
where source_key='EU_ESMA_MIFID';
commit;