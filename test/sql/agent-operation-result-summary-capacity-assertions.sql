\set ON_ERROR_STOP on

DO $$
DECLARE
  v_definition text;
  v_security_definer boolean;
  v_config text[];
BEGIN
  SELECT pg_get_functiondef(p.oid), p.prosecdef, p.proconfig
    INTO v_definition, v_security_definer, v_config
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private'
    AND p.proname = 'complete_agent_operation_task'
    AND pg_get_function_identity_arguments(p.oid) = 'p_task_id uuid, p_worker_id text, p_result_summary text';

  IF v_definition IS NULL THEN
    RAISE EXCEPTION 'private.complete_agent_operation_task definition is missing';
  END IF;
  IF position('32000' in v_definition) = 0 THEN
    RAISE EXCEPTION 'completion RPC does not preserve summaries up to 32,000 characters';
  END IF;
  IF position('lease_owner=btrim(coalesce(p_worker_id' in v_definition) = 0
     OR position('lease_until > now()' in v_definition) = 0 THEN
    RAISE EXCEPTION 'completion RPC lost its active lease-owner checks';
  END IF;
  IF NOT v_security_definer THEN
    RAISE EXCEPTION 'completion RPC must remain SECURITY DEFINER';
  END IF;
  IF NOT ('search_path=pg_catalog, public, auth, private' = ANY(v_config)) THEN
    RAISE EXCEPTION 'completion RPC search_path changed unexpectedly: %', v_config;
  END IF;
  IF has_function_privilege('anon', 'private.complete_agent_operation_task(uuid,text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'private.complete_agent_operation_task(uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'completion RPC must not be executable by anon or authenticated';
  END IF;
  IF NOT has_function_privilege('service_role', 'private.complete_agent_operation_task(uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'completion RPC must remain executable by service_role';
  END IF;
END;
$$;
