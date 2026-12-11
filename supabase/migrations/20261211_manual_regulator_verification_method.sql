alter table public.platform_regulatory_sources
  drop constraint if exists platform_regulatory_sources_lookup_method_check;

alter table public.platform_regulatory_sources
  add constraint platform_regulatory_sources_lookup_method_check
  check (lookup_method in (
    'search_portal',
    'download',
    'api',
    'esma_solr_m2m',
    'bafin_company_database',
    'regafi_explore_api_v2_1',
    'manual_verification_required'
  ));
