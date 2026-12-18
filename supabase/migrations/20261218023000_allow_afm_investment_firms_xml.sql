-- Allow the source-specific AFM XML investment-firms adapter.
-- This only expands the lookup-method allowlist; it does not publish or verify any entity.
ALTER TABLE public.platform_regulatory_sources
  DROP CONSTRAINT IF EXISTS platform_regulatory_sources_lookup_method_check;

ALTER TABLE public.platform_regulatory_sources
  ADD CONSTRAINT platform_regulatory_sources_lookup_method_check
  CHECK (
    lookup_method = ANY (
      ARRAY[
        'search_portal'::text,
        'download'::text,
        'api'::text,
        'esma_solr_m2m'::text,
        'bafin_company_database'::text,
        'regafi_explore_api_v2_1'::text,
        'manual_verification_required'::text,
        'cysec_investment_firms_html'::text,
        'cysec_approved_domains_html'::text,
        'sfc_vatp_official_list_html'::text,
        'asic_afs_licensee_tsv'::text,
        'mas_fid_capital_markets_securities_html'::text,
        'afm_investment_firms_xml'::text
      ]
    )
  );
