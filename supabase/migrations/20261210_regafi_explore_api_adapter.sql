alter table public.platform_regulatory_sources
  drop constraint if exists platform_regulatory_sources_lookup_method_check;

alter table public.platform_regulatory_sources
  add constraint platform_regulatory_sources_lookup_method_check
  check (lookup_method = any (array[
    'search_portal'::text,
    'download'::text,
    'api'::text,
    'esma_solr_m2m'::text,
    'bafin_company_database'::text,
    'regafi_explore_api_v2_1'::text
  ]));

update public.platform_regulatory_sources
set lookup_method='regafi_explore_api_v2_1',
    adapter_cursor=0,
    adapter_total=0,
    last_scan_status='never_scanned',
    last_scan_error=null,
    updated_at=now()
where source_key='FR_REGAFI_REGISTER';
