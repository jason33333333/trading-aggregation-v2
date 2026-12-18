alter table public.platform_regulatory_sources
  drop constraint if exists platform_regulatory_sources_lookup_method_check;

alter table public.platform_regulatory_sources
  add constraint platform_regulatory_sources_lookup_method_check
  check (lookup_method = any (array[
    'search_portal',
    'download',
    'api',
    'esma_solr_m2m',
    'bafin_company_database',
    'regafi_explore_api_v2_1',
    'manual_verification_required',
    'cysec_investment_firms_html',
    'cysec_approved_domains_html',
    'sfc_vatp_official_list_html',
    'asic_afs_licensee_tsv',
    'mas_fid_capital_markets_securities_html'
  ]::text[]));

do $$
declare
  updated_rows integer;
begin
  update public.platform_regulatory_sources
  set registry_url = 'https://eservices.mas.gov.sg/fid/institution?activity=Dealing+In+Capital+Markets+Products&category=Capital+Markets+Services+Licensee&sector=Capital+Markets&subactivity=Securities',
      lookup_method = 'mas_fid_capital_markets_securities_html',
      adapter_cursor = 0,
      adapter_total = 0,
      last_scan_status = 'never_scanned',
      last_scan_error = null,
      updated_at = now()
  where source_key = 'SG_MAS_FID';

  get diagnostics updated_rows = row_count;
  if updated_rows <> 1 then
    raise exception 'Expected exactly one SG_MAS_FID source row, updated %', updated_rows;
  end if;
end
$$;
