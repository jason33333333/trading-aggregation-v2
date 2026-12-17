do $$
declare
  table_name text;
  audited_tables text[] := array[
    'platform_history',
    'ingestion_runs',
    'news_screening_events',
    'platform_evidence_change_events',
    'platform_evidence_monitor_runs',
    'platform_profile_research_runs',
    'platform_profile_research_state'
  ];
begin
  foreach table_name in array audited_tables loop
    if to_regclass('public.' || table_name) is not null then
      execute format('drop trigger if exists audit_content_mutation on public.%I', table_name);
      execute format(
        'create trigger audit_content_mutation after insert or update or delete on public.%I for each row execute function audit_private.capture_content_mutation_audit()',
        table_name
      );
    end if;
  end loop;
end;
$$;

drop trigger if exists audit_evidence_monitoring_insert_delete on public.platform_evidence_monitoring;
create trigger audit_evidence_monitoring_insert_delete
after insert or delete on public.platform_evidence_monitoring
for each row execute function audit_private.capture_content_mutation_audit();

drop trigger if exists audit_evidence_monitoring_state_change on public.platform_evidence_monitoring;
create trigger audit_evidence_monitoring_state_change
after update of consecutive_failures, last_http_status, last_content_sha256, last_content_type
on public.platform_evidence_monitoring
for each row
when (
  old.consecutive_failures is distinct from new.consecutive_failures
  or old.last_http_status is distinct from new.last_http_status
  or old.last_content_sha256 is distinct from new.last_content_sha256
  or old.last_content_type is distinct from new.last_content_type
)
execute function audit_private.capture_content_mutation_audit();

create or replace function audit_private.capture_admin_audit_log()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public, auth
as $$
declare
  v_actor_id uuid := coalesce(NEW.actor_id, auth.uid());
  v_request_role text;
  v_actor_type text;
  v_action text;
  v_target_type text;
begin
  v_request_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  v_actor_type := case
    when v_actor_id is not null then 'user'
    when v_request_role = 'service_role' then 'service'
    else 'system'
  end;
  v_action := left(regexp_replace(lower(coalesce(NEW.action, 'admin_action')), '[^a-z0-9_-]', '_', 'g'), 120);
  if v_action !~ '^[a-z]' then v_action := 'admin_' || v_action; end if;
  v_target_type := left(regexp_replace(lower(coalesce(NEW.target_type, 'unknown')), '[^a-z0-9_-]', '_', 'g'), 80);

  insert into public.audit_events (
    occurred_at, event_type, actor_id, actor_type, module, action,
    target_type, target_id, status, correlation_id, environment, metadata
  ) values (
    NEW.created_at, 'admin.action', v_actor_id, v_actor_type, 'admin_audit_logs', v_action,
    v_target_type, left(NEW.target_id, 120), 'success', 'admin_audit_log:' || NEW.id::text,
    'production', '{}'::jsonb
  );
  return NEW;
end;
$$;

revoke all on function audit_private.capture_admin_audit_log() from public, anon, authenticated;
grant execute on function audit_private.capture_admin_audit_log() to authenticated, service_role;

drop trigger if exists audit_admin_log_insert on public.admin_audit_logs;
create trigger audit_admin_log_insert
after insert on public.admin_audit_logs
for each row execute function audit_private.capture_admin_audit_log();

insert into public.audit_events (
  occurred_at, event_type, actor_id, actor_type, module, action,
  target_type, target_id, status, correlation_id, environment, metadata
)
select
  l.created_at,
  'admin.action',
  l.actor_id,
  case when l.actor_id is null then 'system' else 'user' end,
  'admin_audit_logs',
  left(regexp_replace(lower(coalesce(l.action, 'admin_action')), '[^a-z0-9_-]', '_', 'g'), 120),
  left(regexp_replace(lower(coalesce(l.target_type, 'unknown')), '[^a-z0-9_-]', '_', 'g'), 80),
  left(l.target_id, 120),
  'success',
  'admin_audit_log:' || l.id::text,
  'production',
  '{}'::jsonb
from public.admin_audit_logs l
where not exists (
  select 1 from public.audit_events e
  where e.correlation_id = 'admin_audit_log:' || l.id::text
);
