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
    'manual_verification_required',
    'cysec_investment_firms_html',
    'cysec_approved_domains_html'
  ));

-- Activate the dedicated adapter only after the Worker code is deployed.
update public.platform_regulatory_sources
set registry_url = 'https://www.cysec.gov.cy/en-GB/entities/investment-firms/approved-domains/',
    lookup_method = 'cysec_approved_domains_html',
    adapter_cursor = 0,
    adapter_total = 0,
    discovery_offset = 0,
    last_scan_status = 'never_scanned',
    last_scan_error = null,
    last_checked_at = null,
    updated_at = now()
where source_key = 'CY_CYSEC_ENTITIES';
