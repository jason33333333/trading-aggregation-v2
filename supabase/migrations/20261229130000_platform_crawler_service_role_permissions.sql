-- Grant only the database operations required by the scheduled platform crawlers.
-- RLS remains enabled; these permissions are for the server-side service_role only.
begin;

grant select, insert, update on public.platform_downloads to service_role;
grant insert, update on public.platform_evidence_monitor_runs to service_role;
grant select, insert, update on public.platform_evidence_monitoring to service_role;
grant select, insert on public.platform_evidence_change_events to service_role;

commit;
