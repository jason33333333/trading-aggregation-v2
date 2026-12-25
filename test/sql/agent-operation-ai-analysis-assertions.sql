-- Inspect the private registry as the migration owner; service_role and
-- authenticated users intentionally have no direct table access.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM private.agent_operation_action_handlers
    WHERE action='analyze_operations'
      AND enabled=true
      AND requires_approval=false
      AND handler_version='1'
  ) THEN
    RAISE EXCEPTION 'AI operations analysis handler is not enabled';
  END IF;
END $$;

-- The AI analysis action is explicitly low-risk, but only claimable when
-- the private handler registry enables its implemented read-only Worker.
SET ROLE service_role;
SET request.jwt.claim.role = 'service_role';

DO $$
DECLARE
  v_result jsonb;
  v_task_id uuid;
  v_status text;
BEGIN
  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-ai-analysis-low-1','quality_audit','analyze_operations',
    'audit_scope','six_hour_window','low',
    '{"limit":50,"since_minutes":360,"module":""}'::jsonb
  );
  v_task_id := (v_result->>'task_id')::uuid;
  IF v_result->>'status' <> 'pending' OR (v_result->>'requires_approval')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'bounded AI analysis should enter the low-risk pending queue: %', v_result;
  END IF;

  -- A high risk tier must still override the low-risk action allowlist.
  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-ai-analysis-high-1','quality_audit','analyze_operations',
    'audit_scope','high_risk_window','high',
    '{"limit":50,"since_minutes":360,"module":""}'::jsonb
  );
  IF v_result->>'status' <> 'awaiting_approval'
     OR (v_result->>'requires_approval')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'high-risk AI analysis must require administrator approval: %', v_result;
  END IF;

  PERFORM * FROM public.claim_agent_operation_tasks('ci-ai-analysis-worker',20,120);
  SELECT status INTO v_status FROM public.agent_operation_tasks WHERE id=v_task_id;
  IF v_status <> 'in_progress' THEN
    RAISE EXCEPTION 'registered AI analysis task was not claimable: %', v_status;
  END IF;
END $$;

RESET ROLE;

-- Non-staff users must not gain access to the private handler registry.
SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$
BEGIN
  BEGIN
    PERFORM 1 FROM private.agent_operation_action_handlers WHERE action='analyze_operations';
    RAISE EXCEPTION 'ordinary member unexpectedly read the private AI handler registry';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;
