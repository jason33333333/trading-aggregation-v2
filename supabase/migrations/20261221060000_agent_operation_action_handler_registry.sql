-- Server-side allowlist of actions that have an implemented Worker handler.
-- Unregistered/disabled actions remain pending/approved and are never leased.
CREATE TABLE IF NOT EXISTS private.agent_operation_action_handlers (
  action text PRIMARY KEY,
  handler_version text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  requires_approval boolean NOT NULL DEFAULT false,
  description text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_operation_action_handlers_action_check
    CHECK (action ~ '^[a-z][a-z0-9_]{1,79}$'),
  CONSTRAINT agent_operation_action_handlers_version_check
    CHECK (length(btrim(handler_version)) BETWEEN 1 AND 40),
  CONSTRAINT agent_operation_action_handlers_description_check
    CHECK (length(btrim(description)) BETWEEN 1 AND 240)
);

REVOKE ALL ON TABLE private.agent_operation_action_handlers FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO private.agent_operation_action_handlers
  (action, handler_version, enabled, requires_approval, description)
VALUES
  ('read_health', '1', true, false, 'Return non-sensitive Worker health metadata'),
  ('read_queue', '1', true, false, 'Return count-only queue status metadata')
ON CONFLICT (action) DO UPDATE
SET handler_version=EXCLUDED.handler_version,
    enabled=EXCLUDED.enabled,
    requires_approval=EXCLUDED.requires_approval,
    description=EXCLUDED.description,
    updated_at=now();

CREATE OR REPLACE FUNCTION private.claim_agent_operation_tasks(
  p_worker_id text,
  p_limit integer DEFAULT 5,
  p_lease_seconds integer DEFAULT 120
)
RETURNS SETOF public.agent_operation_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'private'
AS $function$
DECLARE
  v_expired record;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION USING errcode='42501', message='Service role is required to claim agent tasks';
  END IF;
  IF p_worker_id IS NULL OR length(btrim(p_worker_id)) NOT BETWEEN 1 AND 120
     OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 20
     OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 600 THEN
    RAISE EXCEPTION USING errcode='22023', message='Invalid worker lease parameters';
  END IF;

  -- Non-retryable tasks and exhausted tasks cannot remain leased forever.
  FOR v_expired IN
    UPDATE public.agent_operation_tasks
    SET status='failed', error_code='lease_expired_retry_exhausted',
        lease_owner=NULL, lease_until=NULL, updated_at=now()
    WHERE status='in_progress' AND lease_until <= now()
      AND (retryable=false OR attempt_count >= max_attempts)
    RETURNING id, agent_key, action
  LOOP
    INSERT INTO public.audit_events (
      event_type, actor_type, module, action, target_type, target_id,
      status, environment, error_code, metadata
    ) VALUES (
      'agent.operation_task.failure', 'agent', 'agent_operation_queue', 'lease_expired',
      'agent_operation_task', v_expired.id::text, 'failure', coalesce(nullif(current_setting('app.environment', true), ''), 'unknown'),
      'lease_expired_retry_exhausted',
      jsonb_build_object('agent_key',v_expired.agent_key,'action',v_expired.action)
    );
  END LOOP;

  -- Requeue expired idempotent leases only after a minimum cooldown.
  FOR v_expired IN
    UPDATE public.agent_operation_tasks
    SET status='pending', next_attempt_at=now() + interval '60 seconds',
        lease_owner=NULL, lease_until=NULL, updated_at=now()
    WHERE status='in_progress' AND lease_until <= now()
      AND retryable=true AND attempt_count < max_attempts
    RETURNING id, agent_key, action, attempt_count
  LOOP
    INSERT INTO public.audit_events (
      event_type, actor_type, module, action, target_type, target_id,
      status, environment, error_code, metadata
    ) VALUES (
      'agent.operation_task.retry_scheduled', 'agent', 'agent_operation_queue', 'lease_expired_retry',
      'agent_operation_task', v_expired.id::text, 'partial', coalesce(nullif(current_setting('app.environment', true), ''), 'unknown'),
      'lease_expired_retry_scheduled',
      jsonb_build_object('agent_key',v_expired.agent_key,'action',v_expired.action,'attempt_count',v_expired.attempt_count)
    );
  END LOOP;

  RETURN QUERY
  WITH picked AS (
    SELECT id
    FROM public.agent_operation_tasks
    WHERE (
      status IN ('pending','approved')
      AND next_attempt_at <= now()
      AND attempt_count < max_attempts
      AND EXISTS (
        SELECT 1
        FROM private.agent_operation_action_handlers handler
        WHERE handler.action = public.agent_operation_tasks.action
          AND handler.enabled = true
          AND (handler.requires_approval = false OR public.agent_operation_tasks.requires_approval = true)
      )
    )
    ORDER BY next_attempt_at, created_at
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  ), claimed AS (
    UPDATE public.agent_operation_tasks task
    SET status='in_progress',
        attempt_count=task.attempt_count+1,
        lease_owner=btrim(p_worker_id),
        lease_until=now() + make_interval(secs => p_lease_seconds),
        updated_at=now()
    FROM picked
    WHERE task.id=picked.id
    RETURNING task.*
  ), audit AS (
    INSERT INTO public.audit_events (
      event_type, actor_type, module, action, target_type, target_id,
      status, environment, metadata
    )
    SELECT
      'agent.operation_task.claimed', 'agent', 'agent_operation_queue', 'claim',
      'agent_operation_task', claimed.id::text, 'started', coalesce(nullif(current_setting('app.environment', true), ''), 'unknown'),
      jsonb_build_object(
        'agent_key',claimed.agent_key,'action',claimed.action,
        'attempt_count',claimed.attempt_count,'requires_approval',claimed.requires_approval
      )
    FROM claimed
    RETURNING target_id
  )
  SELECT claimed.* FROM claimed LEFT JOIN audit ON audit.target_id=claimed.id::text;
END;
$function$;


