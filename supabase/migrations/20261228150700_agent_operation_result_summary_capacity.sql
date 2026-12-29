-- Preserve structured AI audit reports in the task result field.
-- The previous 1,000-character cap cut JSON in the middle of module_freshness,
-- making otherwise completed analysis reports unreadable by the admin API.
begin;

create or replace function private.complete_agent_operation_task(
  p_task_id uuid,
  p_worker_id text,
  p_result_summary text default null
)
returns boolean
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth', 'private'
as $function$
declare
  v_task public.agent_operation_tasks%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode='42501', message='Service role is required to complete agent tasks';
  end if;

  update public.agent_operation_tasks
  set status='completed',
      result_summary=left(coalesce(p_result_summary,''),32000),
      completed_at=now(),
      lease_owner=null,
      lease_until=null,
      error_code=null,
      updated_at=now()
  where id=p_task_id
    and status='in_progress'
    and lease_owner=btrim(coalesce(p_worker_id,''))
    and lease_until > now()
  returning * into v_task;

  if not found then
    raise exception using errcode='40001', message='Task lease is missing, expired, or owned by another worker';
  end if;

  insert into public.audit_events (
    event_type, actor_type, module, action, target_type, target_id,
    status, environment, metadata
  ) values (
    'agent.operation_task.completed', 'agent', 'agent_operation_queue', 'complete',
    'agent_operation_task', v_task.id::text, 'success',
    coalesce(nullif(current_setting('app.environment', true), ''), 'unknown'),
    jsonb_build_object('agent_key',v_task.agent_key,'action',v_task.action,'attempt_count',v_task.attempt_count)
  );

  return true;
end;
$function$;

revoke all on function private.complete_agent_operation_task(uuid,text,text) from public, anon, authenticated;
grant execute on function private.complete_agent_operation_task(uuid,text,text) to service_role;

commit;
