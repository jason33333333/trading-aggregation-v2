begin;
alter table public.platform_regulatory_sources
  drop constraint if exists platform_regulatory_sources_lookup_method_check;
alter table public.platform_regulatory_sources
  add constraint platform_regulatory_sources_lookup_method_check
  check (lookup_method in ('search_portal','download','api','esma_solr_m2m','bafin_company_database'));
update public.platform_regulatory_sources
set lookup_method='bafin_company_database',
    adapter_cursor=0,
    adapter_total=2700,
    last_checked_at=null,
    last_scan_status='never_scanned',
    last_scan_error=null,
    updated_at=now()
where source_key='DE_BAFIN_COMPANY_DB';
commit;
