begin;
grant update on public.platform_regulatory_sources to service_role;
grant select, insert, update on public.platform_regulatory_discovery_candidates to service_role;
grant insert on public.platforms to service_role;
commit;
