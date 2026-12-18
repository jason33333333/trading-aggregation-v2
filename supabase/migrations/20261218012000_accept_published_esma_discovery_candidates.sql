-- Remove ESMA candidate duplicates from the pending review queue after the
-- corresponding official active investment-services entities have been published
-- as partially verified, unclassified directory records.
-- "accepted" means accepted for follow-up entity/brand verification, not fully verified.

update public.platform_regulatory_discovery_candidates c
set candidate_status = 'accepted',
    updated_at = now()
where c.candidate_status = 'pending_review'
  and c.source_key = 'EU_ESMA_MIFID'
  and exists (
    select 1
    from public.platforms p
    where p.published = true
      and p.category = 'other'
      and p.verification_status = 'partially_verified'
      and p.source_urls::text ilike '%registers.esma.europa.eu%'
      and p.legal_entities -> 0 ->> 'legal_name' = c.legal_entity_name
      and p.legal_entities -> 0 ->> 'registration_number' = c.registration_number
  );
