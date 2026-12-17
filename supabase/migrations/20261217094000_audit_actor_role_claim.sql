create or replace function audit_private.capture_content_mutation_audit()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public, auth
as $$
declare
  v_actor_id uuid := auth.uid();
  v_actor_type text;
  v_request_role text;
  v_row jsonb;
  v_target_id text;
  v_action text := lower(TG_OP);
begin
  v_request_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );

  if TG_OP = 'DELETE' then
    v_row := to_jsonb(OLD);
  else
    v_row := to_jsonb(NEW);
  end if;

  v_target_id := coalesce(v_row ->> 'id', v_row ->> 'slug', v_row ->> 'platform_id');

  if v_actor_id is not null then
    v_actor_type := 'user';
  elsif v_request_role = 'service_role' then
    v_actor_type := 'service';
  else
    v_actor_type := 'system';
  end if;

  insert into public.audit_events (
    event_type, actor_id, actor_type, module, action,
    target_type, target_id, status, correlation_id,
    environment, metadata
  ) values (
    'content.change', v_actor_id, v_actor_type, TG_TABLE_NAME, v_action,
    TG_TABLE_NAME, v_target_id, 'success', txid_current()::text,
    'production', '{}'::jsonb
  );

  if TG_OP = 'DELETE' then
    return OLD;
  end if;
  return NEW;
end;
$$;
