-- Permit public read of active, corroborated records from the official CFTC domain.
-- The application applies the same cftc.gov allowlist on directory and detail pages.
drop policy if exists platform_regulatory_records_public_verified
  on public.platform_regulatory_records;

create policy platform_regulatory_records_public_verified
  on public.platform_regulatory_records
  for select
  to anon, authenticated
  using (
    verification_status = 'verified'
    or (
      verification_status = 'corroborated'
      and record_status = 'active'
      and register_url ~* '^https://([a-z0-9-]+\.)*(fca\.org\.uk|cysec\.gov\.cy|mas\.gov\.sg|finanstilsynet\.dk|securities-administrators\.ca|bafin\.de|esma\.europa\.eu|regafi\.fr|knf\.gov\.pl|centralbank\.ie|fi\.se|finma\.ch|sec\.gov|afm\.nl|cnmv\.es|sfc\.hk|mfsa\.mt|asic\.gov\.au|dfsa\.ae|finanssivalvonta\.fi|data\.gov\.au|cftc\.gov)(/|$)'
    )
  );
