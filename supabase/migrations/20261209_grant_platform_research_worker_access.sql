-- Least-privilege access required by the platform profile research Worker.
begin;
grant select on public.platforms to service_role;
grant select on public.platform_regulatory_sources to service_role;
grant select, insert on public.platform_evidence to service_role;
grant select, insert on public.platform_regulatory_records to service_role;
grant select, insert, update on public.platform_profile_research_runs to service_role;
grant select, insert, update on public.platform_profile_research_state to service_role;
commit;
