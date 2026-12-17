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
  v_status text;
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
  v_status := case
    when NEW.action ilike '%attempt%' then 'partial'
    when coalesce(NEW.details ->> 'result', '') ilike '%not_retrieved%' then 'partial'
    else 'success'
  end;

  insert into public.audit_events (
    occurred_at, event_type, actor_id, actor_type, module, action,
    target_type, target_id, status, correlation_id, environment, metadata
  ) values (
    NEW.created_at, 'admin.action', v_actor_id, v_actor_type, 'admin_audit_logs', v_action,
    v_target_type, left(NEW.target_id, 120), v_status, 'admin_audit_log:' || NEW.id::text,
    'production', '{}'::jsonb
  );
  return NEW;
end;
$$;

update public.audit_events
set status = 'partial'
where module = 'admin_audit_logs'
  and correlation_id like 'admin_audit_log:%'
  and (action ilike '%attempt%' or action ilike '%research_attempt%');
