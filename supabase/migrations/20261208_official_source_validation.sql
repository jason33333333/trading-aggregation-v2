-- Track repeated live checks before activating official RSS candidates.
-- Requires the global source candidates migration (20261208_global_official_news_source_candidates.sql).
begin;

alter table public.information_sources
  add column if not exists verification_evidence_url text,
  add column if not exists validation_success_count integer not null default 0
    check (validation_success_count between 0 and 10),
  add column if not exists last_validation_at timestamptz,
  add column if not exists last_validation_error text;

alter table public.information_sources
  drop constraint if exists information_sources_verification_evidence_https;
alter table public.information_sources
  add constraint information_sources_verification_evidence_https
  check (verification_evidence_url is null or verification_evidence_url ~* '^https://');

update public.information_sources
set verification_evidence_url = case source_key
  when 'FEDERAL_RESERVE_PRESS' then 'https://www.federalreserve.gov/feeds/feeds.htm'
  when 'ECB_PRESS_RELEASES' then 'https://www.ecb.europa.eu/home/html/rss.en.html'
  when 'ESMA_NEWS' then 'https://www.esma.europa.eu/interact-with-esma/stakeholder-engagement/stakeholder-relations'
  when 'FCA_NEWS' then 'https://www.fca.org.uk/what-we-publish'
  else verification_evidence_url
end
where source_key in ('FEDERAL_RESERVE_PRESS','ECB_PRESS_RELEASES','ESMA_NEWS','FCA_NEWS')
  and verification_evidence_url is null;

-- A source is not activated by this migration. The Worker requires two
-- successful live RSS/Atom parses at least 25 minutes apart, HTTPS URLs,
-- a matching official host, an explicit host allowlist, and an official
-- institutional evidence page before changing it to verified/active.
commit;
