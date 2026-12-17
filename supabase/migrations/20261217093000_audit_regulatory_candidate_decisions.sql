drop trigger if exists audit_regulatory_candidate_decision on public.platform_regulatory_discovery_candidates;

create trigger audit_regulatory_candidate_decision
after update of candidate_status on public.platform_regulatory_discovery_candidates
for each row
when (old.candidate_status is distinct from new.candidate_status)
execute function audit_private.capture_content_mutation_audit();

comment on trigger audit_regulatory_candidate_decision on public.platform_regulatory_discovery_candidates is
  'Records only regulatory candidate acceptance/rejection/status decisions, not routine last_seen_at refreshes.';
