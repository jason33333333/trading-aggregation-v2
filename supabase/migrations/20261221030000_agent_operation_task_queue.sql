-- Durable, default-deny queue for autonomous website operations.
-- Only service_role may enqueue/claim/complete/fail tasks. Admin approval is explicit.
-- Raw task payloads are never copied into audit_events or staff-facing summaries.

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.agent_operation_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  agent_key text NOT NULL,
  action text NOT NULL,
  target_type text,
  target_id text,
  risk_level text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  policy_reason text NOT NULL,
  requires_approval boolean NOT NULL DEFAULT false,
  retryable boolean NOT NULL DEFAULT false,
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 1,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_owner text,
  lease_until timestamptz,
  result_summary text,
  error_code text,
  approved_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT agent_operation_tasks_idempotency_key_check
    CHECK (length(btrim(idempotency_key)) BETWEEN 1 AND 180),
  CONSTRAINT agent_operation_tasks_agent_key_check
    CHECK (agent_key ~ '^[a-z][a-z0-9_-]{1,79}$'),
  CONSTRAINT agent_operation_tasks_action_check
    CHECK (action ~ '^[a-z][a-z0-9_]{1,79}$'),
  CONSTRAINT agent_operation_tasks_risk_check
    CHECK (risk_level IN ('low','medium','high')),
  CONSTRAINT agent_operation_tasks_status_check
    CHECK (status IN ('pending','awaiting_approval','approved','in_progress','completed','failed','cancelled')),
  CONSTRAINT agent_operation_tasks_payload_check
    CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 65536),
  CONSTRAINT agent_operation_tasks_policy_reason_check
    CHECK (length(btrim(policy_reason)) BETWEEN 1 AND 200),
  CONSTRAINT agent_operation_tasks_attempts_check
    CHECK (attempt_count >= 0 AND max_attempts BETWEEN 1 AND 2 AND attempt_count <= max_attempts),
  CONSTRAINT agent_operation_tasks_lease_check
    CHECK ((lease_owner IS NULL AND lease_until IS NULL) OR
           (lease_owner IS NOT NULL AND lease_until IS NOT NULL)),
  CONSTRAINT agent_operation_tasks_approval_check
    CHECK (
      (status = 'pending' AND requires_approval = false
       AND approved_at IS NULL AND approved_by IS NULL)
      OR (status = 'awaiting_approval' AND requires_approval = true
          AND approved_at IS NULL AND approved_by IS NULL)
      OR (status = 'approved' AND requires_approval = true
          AND approved_at IS NOT NULL AND approved_by IS NOT NULL)
      OR (status IN ('in_progress','completed','failed')
          AND (requires_approval = false OR
               (approved_at IS NOT NULL AND approved_by IS NOT NULL)))
      OR (status = 'cancelled' AND (
          (approved_at IS NULL AND approved_by IS NULL)
          OR (approved_at IS NOT NULL AND approved_by IS NOT NULL)
      ))
    ),
  CONSTRAINT agent_operation_tasks_completion_check
    CHECK ((status = 'completed' AND completed_at IS NOT NULL)
       OR (status <> 'completed' AND completed_at IS NULL))
);

CREATE INDEX IF NOT EXISTS agent_operation_tasks_claim_idx
  ON public.agent_operation_tasks (status, next_attempt_at, created_at);
CREATE INDEX IF NOT EXISTS agent_operation_tasks_lease_idx
  ON public.agent_operation_tasks (status, lease_until)
  WHERE status = 'in_progress';
CREATE INDEX IF NOT EXISTS agent_operation_tasks_agent_created_idx
  ON public.agent_operation_tasks (agent_key, created_at DESC);

ALTER TABLE public.agent_operation_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agent_operation_tasks FROM PUBLIC, anon, authenticated, service_role;
-- Workers read through the claim RPC and may inspect queue rows, but cannot
-- bypass enqueue/approval/state-transition guards with direct table writes.
GRANT SELECT ON TABLE public.agent_operation_tasks TO service_role;
DROP POLICY IF EXISTS agent_operation_tasks_service_role_all ON public.agent_operation_tasks;
CREATE POLICY agent_operation_tasks_service_role_all
  ON public.agent_operation_tasks FOR ALL TO service_role
  USING (true) WITH CHECK (true);

-- Staff can inspect workflow metadata without access to raw task payloads.
CREATE OR REPLACE VIEW public.agent_operation_task_summaries
WITH (security_barrier = true)
AS
SELECT
  id, agent_key, action, target_type, target_id, risk_level, status,
  policy_reason, requires_approval, retryable, attempt_count, max_attempts,
  next_attempt_at, lease_until, error_code,
  approved_by, approved_at, created_at, updated_at, completed_at
FROM public.agent_operation_tasks
WHERE public.is_staff();

REVOKE ALL ON public.agent_operation_task_summaries FROM PUBLIC, anon;
GRANT SELECT ON public.agent_operation_task_summaries TO authenticated;

CREATE OR REPLACE FUNCTION private.enqueue_agent_operation_task(
  p_idempotency_key text,
  p_agent_key text,
  p_action text,
  p_target_type text DEFAULT NULL,
  p_target_id text DEFAULT NULL,
  p_risk_level text DEFAULT 'low',
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'private'
AS $function$
DECLARE
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_risk text := lower(btrim(coalesce(p_risk_level, '')));
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_context jsonb := coalesce(p_payload->'context', '{}'::jsonb);
  v_requires_approval boolean := false;
  v_retryable boolean := false;
  v_max_attempts integer := 1;
  v_policy_reason text;
  v_status text;
  v_task public.agent_operation_tasks%ROWTYPE;
  v_inserted integer := 0;
  v_confidence numeric;
  v_has_spam_signal boolean := false;
  v_attempts integer := 2;
  v_last_attempt_at timestamptz;
  v_cooldown_ms integer := 900000;
  v_cooldown_elapsed boolean := false;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION USING errcode='42501', message='Service role is required to enqueue agent tasks';
  END IF;
  IF p_idempotency_key IS NULL OR length(btrim(p_idempotency_key)) NOT BETWEEN 1 AND 180
     OR p_agent_key IS NULL OR p_agent_key !~ '^[a-z][a-z0-9_-]{1,79}$'
     OR v_action !~ '^[a-z][a-z0-9_]{1,79}$'
     OR v_risk IS NULL OR v_risk NOT IN ('low','medium','high')
     OR jsonb_typeof(v_payload) <> 'object'
     OR octet_length(v_payload::text) > 65536 THEN
    RAISE EXCEPTION USING errcode='22023', message='Invalid agent task envelope';
  END IF;

  -- Database-level default deny: callers cannot mark an unknown action as safe.
  IF v_action IN (
    'read_health','read_logs','read_public_source','read_queue',
    'create_internal_task','draft_user_reply','flag_for_human_review',
    'verify_regulatory_source'
  ) THEN
    v_policy_reason := 'preapproved_low_risk_action';
  ELSIF v_action = 'quarantine_obvious_spam' THEN
    BEGIN
      v_confidence := (v_context->>'confidence')::numeric;
    EXCEPTION WHEN OTHERS THEN
      v_confidence := NULL;
    END;
    SELECT EXISTS (
      SELECT 1
      FROM jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(v_context->'signals')='array'
          THEN v_context->'signals' ELSE '[]'::jsonb END
      ) AS signal(value)
      WHERE signal.value IN ('known_blocked_domain','duplicate_post_burst','exact_duplicate_spam_payload')
    ) INTO v_has_spam_signal;
    IF v_context->>'reversible' = 'true'
       AND coalesce(v_context->>'permanentDelete','false') <> 'true'
       AND v_confidence IS NOT NULL AND v_confidence <= 1 AND v_confidence >= 0.995
       AND v_has_spam_signal THEN
      v_policy_reason := 'reversible_quarantine_with_deterministic_spam_evidence';
    ELSE
      v_requires_approval := true;
      v_policy_reason := 'spam_evidence_or_reversibility_threshold_not_met';
    END IF;
  ELSIF v_action = 'retry_idempotent_job' THEN
    IF nullif(v_context->>'attemptCount','') IS NULL THEN
      v_attempts := 2;
    ELSE
      BEGIN
        v_attempts := (v_context->>'attemptCount')::integer;
      EXCEPTION WHEN OTHERS THEN
        v_attempts := 2;
      END;
    END IF;
    IF nullif(v_context->>'lastAttemptAt','') IS NOT NULL THEN
      BEGIN
        v_last_attempt_at := (v_context->>'lastAttemptAt')::timestamptz;
      EXCEPTION WHEN OTHERS THEN
        v_last_attempt_at := NULL;
        v_cooldown_elapsed := false;
      END;
      IF v_last_attempt_at IS NULL THEN
        v_cooldown_elapsed := false;
      ELSE
        BEGIN
          v_cooldown_ms := coalesce(nullif((v_context->>'cooldownMs')::integer,0),900000);
        EXCEPTION WHEN OTHERS THEN
          v_cooldown_ms := 900000;
        END;
        v_cooldown_ms := greatest(60000,least(86400000,v_cooldown_ms));
        v_cooldown_elapsed := now() - v_last_attempt_at >= make_interval(secs => (v_cooldown_ms::numeric / 1000)::double precision);
      END IF;
    END IF;
    IF v_context->>'idempotent' = 'true'
       AND v_context->>'retryable' = 'true'
       AND v_attempts BETWEEN 0 AND 1
       AND v_cooldown_elapsed THEN
      v_retryable := true;
      v_max_attempts := 2;
      v_policy_reason := 'bounded_idempotent_retry';
    ELSE
      v_requires_approval := true;
      v_policy_reason := 'retry_is_not_proven_safe_or_retry_budget_exhausted';
    END IF;
  ELSIF v_action IN (
    'send_user_reply','restrict_user_account','publish_content','publish_exposure',
    'change_regulatory_status','publish_regulatory_result','change_platform_verification',
    'delete_data','change_permissions','merge_code','deploy_production',
    'run_database_migration','restore_database','restart_production_service'
  ) THEN
    v_requires_approval := true;
    v_policy_reason := 'human_approval_required_for_high_impact_action';
  ELSE
    RAISE EXCEPTION USING errcode='42501', message='Unknown agent action is denied by default';
  END IF;

  IF v_risk = 'high' AND NOT v_requires_approval THEN
    v_requires_approval := true;
    v_policy_reason := 'high_risk_requires_human_approval';
  END IF;

  -- Approval-gated tasks never auto-retry: each subsequent attempt needs a new review.
  IF v_requires_approval THEN
    v_retryable := false;
    v_max_attempts := 1;
  END IF;

  v_status := CASE WHEN v_requires_approval THEN 'awaiting_approval' ELSE 'pending' END;

  INSERT INTO public.agent_operation_tasks (
    idempotency_key, agent_key, action, target_type, target_id, risk_level,
    status, payload, policy_reason, requires_approval, retryable, max_attempts
  ) VALUES (
    btrim(p_idempotency_key), p_agent_key, v_action,
    nullif(left(btrim(coalesce(p_target_type,'')),80),''),
    nullif(left(btrim(coalesce(p_target_id,'')),180),''),
    v_risk, v_status, v_payload, v_policy_reason,
    v_requires_approval, v_retryable, v_max_attempts
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING * INTO v_task;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN
    SELECT * INTO v_task FROM public.agent_operation_tasks
    WHERE idempotency_key = btrim(p_idempotency_key);
    IF v_task.agent_key IS DISTINCT FROM p_agent_key
       OR v_task.action IS DISTINCT FROM v_action
       OR v_task.target_type IS DISTINCT FROM nullif(left(btrim(coalesce(p_target_type,'')),80),'')
       OR v_task.target_id IS DISTINCT FROM nullif(left(btrim(coalesce(p_target_id,'')),180),'')
       OR v_task.risk_level IS DISTINCT FROM v_risk
       OR v_task.payload IS DISTINCT FROM v_payload THEN
      RAISE EXCEPTION USING errcode='23505', message='Idempotency key was already used for a different task';
    END IF;
    RETURN jsonb_build_object(
      'task_id', v_task.id, 'status', v_task.status,
      'requires_approval', v_task.requires_approval, 'deduplicated', true
    );
  END IF;

  INSERT INTO public.audit_events (
    event_type, actor_type, module, action, target_type, target_id,
    status, environment, metadata
  ) VALUES (
    'agent.operation_task.enqueued', 'agent', 'agent_operation_queue', 'enqueue',
    'agent_operation_task', v_task.id::text,
    CASE WHEN v_requires_approval THEN 'partial' ELSE 'started' END,
    coalesce(nullif(current_setting('app.environment', true), ''), 'unknown'),
    jsonb_build_object(
      'agent_key', p_agent_key, 'action', v_action, 'risk_level', v_risk,
      'requires_approval', v_requires_approval, 'policy_reason', v_policy_reason
    )
  );

  RETURN jsonb_build_object(
    'task_id', v_task.id, 'status', v_task.status,
    'requires_approval', v_task.requires_approval, 'deduplicated', false
  );
END;
$function$;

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

CREATE OR REPLACE FUNCTION private.complete_agent_operation_task(
  p_task_id uuid,
  p_worker_id text,
  p_result_summary text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'private'
AS $function$
DECLARE
  v_task public.agent_operation_tasks%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION USING errcode='42501', message='Service role is required to complete agent tasks';
  END IF;
  UPDATE public.agent_operation_tasks
  SET status='completed', result_summary=left(coalesce(p_result_summary,''),1000),
      completed_at=now(), lease_owner=NULL, lease_until=NULL,
      error_code=NULL, updated_at=now()
  WHERE id=p_task_id AND status='in_progress'
    AND lease_owner=btrim(coalesce(p_worker_id,''))
    AND lease_until > now()
  RETURNING * INTO v_task;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode='40001', message='Task lease is missing, expired, or owned by another worker';
  END IF;

  INSERT INTO public.audit_events (
    event_type, actor_type, module, action, target_type, target_id,
    status, environment, metadata
  ) VALUES (
    'agent.operation_task.completed', 'agent', 'agent_operation_queue', 'complete',
    'agent_operation_task', v_task.id::text, 'success', coalesce(nullif(current_setting('app.environment', true), ''), 'unknown'),
    jsonb_build_object('agent_key',v_task.agent_key,'action',v_task.action,'attempt_count',v_task.attempt_count)
  );
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION private.fail_agent_operation_task(
  p_task_id uuid,
  p_worker_id text,
  p_error_code text,
  p_retry_after_seconds integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'private'
AS $function$
DECLARE
  v_task public.agent_operation_tasks%ROWTYPE;
  v_requeued boolean := false;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION USING errcode='42501', message='Service role is required to fail agent tasks';
  END IF;
  IF p_error_code IS NULL OR p_error_code !~ '^[a-z][a-z0-9_-]{1,79}$'
     OR (p_retry_after_seconds IS NOT NULL AND p_retry_after_seconds NOT BETWEEN 60 AND 86400) THEN
    RAISE EXCEPTION USING errcode='22023', message='Invalid failure code or retry delay';
  END IF;

  UPDATE public.agent_operation_tasks
  SET status=CASE WHEN retryable AND attempt_count < max_attempts
                        AND p_retry_after_seconds IS NOT NULL THEN 'pending' ELSE 'failed' END,
      next_attempt_at=CASE WHEN retryable AND attempt_count < max_attempts
                                AND p_retry_after_seconds IS NOT NULL
                           THEN now() + make_interval(secs => p_retry_after_seconds)
                           ELSE next_attempt_at END,
      error_code=p_error_code, lease_owner=NULL, lease_until=NULL, updated_at=now()
  WHERE id=p_task_id AND status='in_progress'
    AND lease_owner=btrim(coalesce(p_worker_id,''))
    AND lease_until > now()
  RETURNING * INTO v_task;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode='40001', message='Task lease is missing, expired, or owned by another worker';
  END IF;
  v_requeued := v_task.status='pending';

  INSERT INTO public.audit_events (
    event_type, actor_type, module, action, target_type, target_id,
    status, environment, error_code, metadata
  ) VALUES (
    CASE WHEN v_requeued THEN 'agent.operation_task.retry_scheduled' ELSE 'agent.operation_task.failure' END,
    'agent', 'agent_operation_queue', CASE WHEN v_requeued THEN 'retry_schedule' ELSE 'fail' END,
    'agent_operation_task', v_task.id::text,
    CASE WHEN v_requeued THEN 'partial' ELSE 'failure' END, coalesce(nullif(current_setting('app.environment', true), ''), 'unknown'), p_error_code,
    jsonb_build_object('agent_key',v_task.agent_key,'action',v_task.action,'attempt_count',v_task.attempt_count)
  );
  RETURN jsonb_build_object('task_id',v_task.id,'status',v_task.status,'retry_scheduled',v_requeued);
END;
$function$;

CREATE OR REPLACE FUNCTION private.approve_agent_operation_task(
  p_task_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'private'
AS $function$
DECLARE
  v_task public.agent_operation_tasks%ROWTYPE;
  v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION USING errcode='42501', message='Only an active administrator may approve agent tasks';
  END IF;
  UPDATE public.agent_operation_tasks
  SET status='approved', approved_by=v_actor, approved_at=now(), updated_at=now()
  WHERE id=p_task_id AND status='awaiting_approval' AND requires_approval=true
  RETURNING * INTO v_task;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode='22023', message='Task is not awaiting approval';
  END IF;

  INSERT INTO public.audit_events (
    event_type, actor_id, actor_type, module, action, target_type, target_id,
    status, environment, metadata
  ) VALUES (
    'agent.operation_task.approved', v_actor, 'admin', 'agent_operation_queue', 'approve',
    'agent_operation_task', v_task.id::text, 'success', coalesce(nullif(current_setting('app.environment', true), ''), 'unknown'),
    jsonb_build_object('agent_key',v_task.agent_key,'action',v_task.action,'risk_level',v_task.risk_level)
  );
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION private.cancel_agent_operation_task(
  p_task_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'private'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_task public.agent_operation_tasks%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION USING errcode='42501', message='Only an active administrator may cancel agent tasks';
  END IF;
  UPDATE public.agent_operation_tasks
  SET status='cancelled', lease_owner=NULL, lease_until=NULL, updated_at=now()
  WHERE id=p_task_id AND status IN ('pending','awaiting_approval','approved','failed')
  RETURNING * INTO v_task;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode='22023', message='Task cannot be cancelled in its current state';
  END IF;

  INSERT INTO public.audit_events (
    event_type, actor_id, actor_type, module, action, target_type, target_id,
    status, environment, metadata
  ) VALUES (
    'agent.operation_task.cancelled', v_actor, 'admin', 'agent_operation_queue', 'cancel',
    'agent_operation_task', v_task.id::text, 'success', coalesce(nullif(current_setting('app.environment', true), ''), 'unknown'),
    jsonb_build_object('agent_key',v_task.agent_key,'action',v_task.action)
  );
  RETURN true;
END;
$function$;

-- Public RPC wrappers are SECURITY INVOKER. Sensitive implementations stay private.
CREATE OR REPLACE FUNCTION public.enqueue_agent_operation_task(
  p_idempotency_key text, p_agent_key text, p_action text,
  p_target_type text DEFAULT NULL, p_target_id text DEFAULT NULL,
  p_risk_level text DEFAULT 'low', p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER
SET search_path TO 'pg_catalog','public','private'
AS $function$
  SELECT private.enqueue_agent_operation_task(
    p_idempotency_key,p_agent_key,p_action,p_target_type,p_target_id,p_risk_level,p_payload
  );
$function$;

CREATE OR REPLACE FUNCTION public.claim_agent_operation_tasks(
  p_worker_id text, p_limit integer DEFAULT 5, p_lease_seconds integer DEFAULT 120
)
RETURNS SETOF public.agent_operation_tasks LANGUAGE sql SECURITY INVOKER
SET search_path TO 'pg_catalog','public','private'
AS $function$
  SELECT * FROM private.claim_agent_operation_tasks(p_worker_id,p_limit,p_lease_seconds);
$function$;

CREATE OR REPLACE FUNCTION public.complete_agent_operation_task(
  p_task_id uuid, p_worker_id text, p_result_summary text DEFAULT NULL
)
RETURNS boolean LANGUAGE sql SECURITY INVOKER
SET search_path TO 'pg_catalog','public','private'
AS $function$
  SELECT private.complete_agent_operation_task(p_task_id,p_worker_id,p_result_summary);
$function$;

CREATE OR REPLACE FUNCTION public.fail_agent_operation_task(
  p_task_id uuid, p_worker_id text, p_error_code text, p_retry_after_seconds integer DEFAULT NULL
)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER
SET search_path TO 'pg_catalog','public','private'
AS $function$
  SELECT private.fail_agent_operation_task(p_task_id,p_worker_id,p_error_code,p_retry_after_seconds);
$function$;

CREATE OR REPLACE FUNCTION public.approve_agent_operation_task(p_task_id uuid)
RETURNS boolean LANGUAGE sql SECURITY INVOKER
SET search_path TO 'pg_catalog','public','private'
AS $function$
  SELECT private.approve_agent_operation_task(p_task_id);
$function$;

CREATE OR REPLACE FUNCTION public.cancel_agent_operation_task(p_task_id uuid)
RETURNS boolean LANGUAGE sql SECURITY INVOKER
SET search_path TO 'pg_catalog','public','private'
AS $function$
  SELECT private.cancel_agent_operation_task(p_task_id);
$function$;

REVOKE ALL ON FUNCTION private.enqueue_agent_operation_task(text,text,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.claim_agent_operation_tasks(text,integer,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.complete_agent_operation_task(uuid,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.fail_agent_operation_task(uuid,text,text,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.approve_agent_operation_task(uuid) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION private.cancel_agent_operation_task(uuid) FROM PUBLIC, anon, service_role;

GRANT EXECUTE ON FUNCTION private.enqueue_agent_operation_task(text,text,text,text,text,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION private.claim_agent_operation_tasks(text,integer,integer) TO service_role;
GRANT EXECUTE ON FUNCTION private.complete_agent_operation_task(uuid,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION private.fail_agent_operation_task(uuid,text,text,integer) TO service_role;
GRANT EXECUTE ON FUNCTION private.approve_agent_operation_task(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.cancel_agent_operation_task(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.enqueue_agent_operation_task(text,text,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_agent_operation_tasks(text,integer,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_agent_operation_task(uuid,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_agent_operation_task(uuid,text,text,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.approve_agent_operation_task(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_agent_operation_task(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.enqueue_agent_operation_task(text,text,text,text,text,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_agent_operation_tasks(text,integer,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_agent_operation_task(uuid,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_agent_operation_task(uuid,text,text,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.approve_agent_operation_task(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_agent_operation_task(uuid) TO authenticated;

COMMENT ON TABLE public.agent_operation_tasks IS
  'Durable default-deny queue for autonomous website operations; raw payload is service-role only.';
COMMENT ON VIEW public.agent_operation_task_summaries IS
  'Staff-only operational summary view; excludes raw task payload.';
