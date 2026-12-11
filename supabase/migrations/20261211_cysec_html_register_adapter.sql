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
    'cysec_investment_firms_html'
  ));

-- Activate the dedicated parser only after its Worker code has been deployed.
update public.platform_regulatory_sources
set lookup_method = 'cysec_investment_firms_html',
    discovery_offset = 0,
    last_scan_status = 'never_scanned',
    last_scan_error = null,
    last_checked_at = null,
    updated_at = now()
where source_key = 'CY_CYSEC_ENTITIES'
  and registry_url = 'https://www.cysec.gov.cy/en-GB/entities/investment-firms/cypriot';
