-- The crawler requests the inserted run row with Prefer: return=representation.
-- PostgREST requires SELECT as well as INSERT for that response representation.
-- Keep the grant scoped to the service role; RLS remains enabled.
begin;

grant select on public.platform_evidence_monitor_runs to service_role;

commit;
