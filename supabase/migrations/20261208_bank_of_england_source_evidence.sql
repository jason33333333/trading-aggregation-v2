-- Provide the Bank of England's own RSS directory as same-host verification evidence.
-- The source remains pending/unverified until two scheduled live validations succeed.
begin;

update public.information_sources
set verification_evidence_url = 'https://www.bankofengland.co.uk/rss'
where source_key = 'BOE_NEWS'
  and verification_evidence_url is null;

commit;
