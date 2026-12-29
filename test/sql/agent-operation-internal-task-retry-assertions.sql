-- Verify bounded retry policy on real queue inserts, not historical rows.
SET ROLE service_role;
SET request.jwt.claim.role = 'service_role';

DO $$
DECLARE
  v_parent jsonb;
  v_parent_id uuid;
  v_retryable boolean;
  v_max_attempts integer;
  v_approval jsonb;
  v_approval_id uuid;
  v_other jsonb;
  v_other_id uuid;
BEGIN
  v_parent := public.enqueue_agent_operation_task(
    'ci-internal-task-retry-parent-001',
    'quality_audit',
    'create_internal_task',
    'scheduled_audit',
    'retry-policy-test',
    'low',
    '{"idempotency_key":"ci-internal-task-retry-child-001","action":"analyze_operations","payload":{"limit":50,"since_minutes":60,"module":""}}'::jsonb
  );
  v_parent_id := (v_parent->>'task_id')::uuid;
  SELECT retryable,max_attempts INTO v_retryable,v_max_attempts
  FROM public.agent_operation_tasks WHERE id=v_parent_id;
  IF v_retryable IS DISTINCT FROM true OR v_max_attempts IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'idempotent low-risk internal task should allow exactly one retry: retryable %, max_attempts %',v_retryable,v_max_attempts;
  END IF;

  v_approval := public.enqueue_agent_operation_task(
    'ci-internal-task-retry-high-001',
    'quality_audit',
    'create_internal_task',
    'scheduled_audit',
    'retry-policy-high-test',
    'high',
    '{"idempotency_key":"ci-internal-task-retry-child-high-001","action":"analyze_operations","payload":{"limit":50,"since_minutes":60,"module":""}}'::jsonb
  );
  v_approval_id := (v_approval->>'task_id')::uuid;
  SELECT retryable,max_attempts INTO v_retryable,v_max_attempts
  FROM public.agent_operation_tasks WHERE id=v_approval_id;
  IF v_approval->>'status' <> 'awaiting_approval'
     OR v_retryable IS DISTINCT FROM false OR v_max_attempts IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'high-risk internal tasks must remain approval-gated and non-retryable';
  END IF;

  v_other := public.enqueue_agent_operation_task(
    'ci-analysis-direct-no-retry-001',
    'quality_audit',
    'analyze_operations',
    'audit_scope',
    'direct-analysis-test',
    'low',
    '{"limit":50,"since_minutes":60,"module":""}'::jsonb
  );
  v_other_id := (v_other->>'task_id')::uuid;
  SELECT retryable,max_attempts INTO v_retryable,v_max_attempts
  FROM public.agent_operation_tasks WHERE id=v_other_id;
  IF v_retryable IS DISTINCT FROM false OR v_max_attempts IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'non-internal actions must retain their existing retry policy';
  END IF;
END $$;

RESET ROLE;
