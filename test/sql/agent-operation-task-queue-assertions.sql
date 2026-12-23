-- Runtime checks against a real PostgreSQL server, not regex-only migration tests.
INSERT INTO auth.users(id) VALUES
  ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002');
INSERT INTO public.profiles(id, role, account_status) VALUES
  ('00000000-0000-0000-0000-000000000001','admin','active'),
  ('00000000-0000-0000-0000-000000000002','member','active');

SET ROLE service_role;
SET request.jwt.claim.role = 'service_role';

DO $$
DECLARE
  v_result jsonb;
  v_task_id uuid;
  v_logs_task_id uuid;
  v_internal_task_id uuid;
  v_status text;
BEGIN
  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-safe-1','ci_agent','read_health',NULL,NULL,'low','{"safe":true}'::jsonb
  );
  v_task_id := (v_result->>'task_id')::uuid;
  SELECT status INTO v_status FROM public.agent_operation_tasks WHERE id=v_task_id;
  IF v_status <> 'pending' THEN RAISE EXCEPTION 'safe task should be pending, got %', v_status; END IF;

  -- read_logs has a real bounded Worker handler and is enabled by its own migration.
  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-read-logs-1','ci_agent','read_logs',NULL,NULL,'low','{}'::jsonb
  );
  v_logs_task_id := (v_result->>'task_id')::uuid;

  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-create-internal-1','ci_agent','create_internal_task',NULL,NULL,'low',
    '{"idempotency_key":"ci-child-read-health-0001","action":"read_health","payload":{}}'::jsonb
  );
  v_internal_task_id := (v_result->>'task_id')::uuid;

  -- Explicitly classified neutral educational content is auto-approved by policy.
  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-neutral-content-1','ci_agent','publish_content',NULL,NULL,'low',
    '{"title":"Understanding spreads","content":"A spread is the difference between bid and ask prices.","context":{"content_class":"neutral_educational","classification_version":"v1","negative_claim_detected":false,"platform_specific_allegation":false,"regulatory_or_legal_claim":false,"ranking_or_verification_change":false,"privacy_sensitive":false,"user_complaint_or_dispute":false,"risk_flags":[]}}'::jsonb
  );
  SELECT status INTO v_status FROM public.agent_operation_tasks
  WHERE id=(v_result->>'task_id')::uuid;
  IF v_status <> 'pending' THEN
    RAISE EXCEPTION 'fully classified neutral content should bypass manual approval, got %', v_status;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.agent_operation_tasks
    WHERE id=(v_result->>'task_id')::uuid
      AND requires_approval=false
      AND policy_reason='auto_approved_neutral_content_no_risk_flags'
  ) THEN
    RAISE EXCEPTION 'neutral content must carry the automatic approval policy reason';
  END IF;

  -- Platform allegations and adverse claims always go to an administrator.
  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-negative-content-1','ci_agent','publish_content',NULL,NULL,'low',
    '{"title":"Platform withdrawal complaint","content":"A platform withdrawal blocked allegation is under review.","context":{"content_class":"neutral_platform_facts","classification_version":"v1","negative_claim_detected":true,"platform_specific_allegation":true,"regulatory_or_legal_claim":false,"ranking_or_verification_change":false,"privacy_sensitive":false,"user_complaint_or_dispute":true,"risk_flags":["negative_claim"]}}'::jsonb
  );
  SELECT status INTO v_status FROM public.agent_operation_tasks
  WHERE id=(v_result->>'task_id')::uuid;
  IF v_status <> 'awaiting_approval' THEN
    RAISE EXCEPTION 'platform negative claim must await administrator approval, got %', v_status;
  END IF;

  -- A high risk score always overrides a neutral classifier.
  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-high-risk-neutral-content-1','ci_agent','publish_content',NULL,NULL,'high',
    '{"title":"Learning basics","content":"A neutral learning note.","context":{"content_class":"neutral_educational","classification_version":"v1","negative_claim_detected":false,"platform_specific_allegation":false,"regulatory_or_legal_claim":false,"ranking_or_verification_change":false,"privacy_sensitive":false,"user_complaint_or_dispute":false,"risk_flags":[]}}'::jsonb
  );
  SELECT status INTO v_status FROM public.agent_operation_tasks
  WHERE id=(v_result->>'task_id')::uuid;
  IF v_status <> 'awaiting_approval' THEN
    RAISE EXCEPTION 'high risk must override neutral content classification, got %', v_status;
  END IF;

  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-approval-1','ci_agent','publish_content',NULL,NULL,'high','{"content":"test"}'::jsonb
  );
  SELECT status INTO v_status FROM public.agent_operation_tasks
  WHERE id=(v_result->>'task_id')::uuid;
  IF v_status <> 'awaiting_approval' THEN
    RAISE EXCEPTION 'high-impact task must await approval, got %', v_status;
  END IF;

  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-risky-retry-1','ci_agent','retry_idempotent_job',NULL,NULL,'high',
    '{"context":{"attemptCount":0,"lastAttemptAt":"2020-01-01T00:00:00Z","idempotent":true,"retryable":true}}'::jsonb
  );
  SELECT status INTO v_status FROM public.agent_operation_tasks
  WHERE id=(v_result->>'task_id')::uuid;
  IF v_status <> 'awaiting_approval' THEN
    RAISE EXCEPTION 'high-risk retry must await approval, got %', v_status;
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_operation_tasks
             WHERE id=(v_result->>'task_id')::uuid AND (retryable OR max_attempts <> 1)) THEN
    RAISE EXCEPTION 'approval-gated retry must not retain automatic retry budget';
  END IF;

  BEGIN
    PERFORM public.enqueue_agent_operation_task(
      'queue-runtime-unknown-1','ci_agent','unknown_action',NULL,NULL,'low','{}'::jsonb
    );
    RAISE EXCEPTION 'unknown action was unexpectedly accepted';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.agent_operation_tasks(
      idempotency_key,agent_key,action,risk_level,status,payload,policy_reason,
      requires_approval,retryable,attempt_count,max_attempts
    ) VALUES (
      'queue-runtime-bypass-1','ci_agent','publish_content','high','pending','{}'::jsonb,
      'attempted approval bypass',true,false,0,1
    );
    RAISE EXCEPTION 'approval-required pending task was unexpectedly accepted';
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN
    NULL;
  END;

  SELECT id INTO v_task_id FROM public.agent_operation_tasks
  WHERE idempotency_key='queue-runtime-safe-1';
  SELECT status INTO v_status FROM public.claim_agent_operation_tasks('ci-worker',5,120)
  WHERE id=v_task_id;
  IF v_status <> 'in_progress' THEN RAISE EXCEPTION 'safe task was not claimed'; END IF;

  IF (SELECT status FROM public.agent_operation_tasks WHERE idempotency_key='queue-runtime-unhandled-1') <> 'pending' THEN
    RAISE EXCEPTION 'unhandled action must remain pending and unclaimed';
  END IF;

  SELECT status INTO v_status FROM public.agent_operation_tasks WHERE id=v_logs_task_id;
  IF v_status <> 'in_progress' THEN
    RAISE EXCEPTION 'registered read_logs task should be claimed, got %', v_status;
  END IF;

  SELECT status INTO v_status FROM public.agent_operation_tasks WHERE id=v_internal_task_id;
  IF v_status <> 'in_progress' THEN
    RAISE EXCEPTION 'registered create_internal_task task should be claimed, got %', v_status;
  END IF;

  BEGIN
    PERFORM public.complete_agent_operation_task(v_task_id,'wrong-worker','should fail');
    RAISE EXCEPTION 'wrong worker completed task';
  EXCEPTION WHEN SQLSTATE '40001' THEN
    NULL;
  END;
  PERFORM public.complete_agent_operation_task(v_task_id,'ci-worker','completed safely');

  BEGIN
    UPDATE public.agent_operation_tasks SET status='pending' WHERE id=v_task_id;
    RAISE EXCEPTION 'service role directly updated a queue task';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    DELETE FROM public.agent_operation_tasks WHERE id=v_task_id;
    RAISE EXCEPTION 'service role directly deleted a queue task';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;

RESET ROLE;

-- Inspect audit rows as the database owner; service_role is intentionally not
-- granted broad audit-table read access in this minimal harness.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.audit_events
    WHERE event_type LIKE 'agent.operation_task.%'
      AND environment IS DISTINCT FROM 'unknown'
  ) THEN
    RAISE EXCEPTION 'queue audit event must not be mislabeled as production outside production';

  END IF;
END $$;
-- Resolve the task ID with the service role, then pass only the UUID to the
-- admin RPC. The authenticated admin never needs SELECT on the raw queue table.
SET ROLE service_role;
SELECT id AS approval_task_id
FROM public.agent_operation_tasks
WHERE idempotency_key='queue-runtime-approval-1' \gset
RESET ROLE;
SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
SELECT public.approve_agent_operation_task(:'approval_task_id'::uuid);
RESET ROLE;

SET ROLE service_role;
SET request.jwt.claim.role = 'service_role';
DO $$
DECLARE
  v_task_id uuid;
  v_status text;
BEGIN
  SELECT id INTO v_task_id FROM public.agent_operation_tasks
  WHERE idempotency_key='queue-runtime-approval-1';
  SELECT status INTO v_status FROM public.claim_agent_operation_tasks('ci-worker',5,120)
  WHERE id=v_task_id;
  IF v_status IS NOT NULL THEN
    RAISE EXCEPTION 'approved action without an enabled handler must not be claimed, got %', v_status;
  END IF;
  SELECT status INTO v_status FROM public.agent_operation_tasks WHERE id=v_task_id;
  IF v_status <> 'approved' THEN
    RAISE EXCEPTION 'approved action without a handler must remain approved, got %', v_status;
  END IF;
END $$;

RESET ROLE;
DO $$
BEGIN
  BEGIN
    DELETE FROM auth.users WHERE id='00000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'deleting an approval actor unexpectedly succeeded';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
END $$;

SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public.agent_operation_task_summaries;
  IF v_count <> 0 THEN RAISE EXCEPTION 'non-staff user can see task summaries'; END IF;
END $$;
RESET ROLE;

SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
DO $$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public.agent_operation_task_summaries;
  IF v_count < 3 THEN RAISE EXCEPTION 'active admin cannot see task summaries'; END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='agent_operation_task_summaries'
      AND column_name='result_summary'
  ) THEN
    RAISE EXCEPTION 'free-form result summaries must not be exposed to staff';
  END IF;
END $$;
RESET ROLE;

SET ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM count(*) FROM public.agent_operation_tasks;
    RAISE EXCEPTION 'anon unexpectedly read raw task table';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;


-- Non-admin authenticated users may not approve or cancel queued work, and
-- authenticated users may not invoke worker-only claim RPCs.
SET ROLE service_role;
SET request.jwt.claim.role = 'service_role';
SELECT id AS nonadmin_approval_task_id
FROM public.agent_operation_tasks
WHERE idempotency_key='queue-runtime-risky-retry-1' \gset
SELECT (public.enqueue_agent_operation_task(
  'queue-runtime-nonadmin-cancel-1','ci_agent','publish_exposure',
  NULL,NULL,'high','{"content":"held for approval"}'::jsonb
)->>'task_id') AS nonadmin_cancel_task_id \gset
SELECT set_config('test.nonadmin_approval_task_id', :'nonadmin_approval_task_id', false);
SELECT set_config('test.nonadmin_cancel_task_id', :'nonadmin_cancel_task_id', false);
RESET ROLE;

SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$
BEGIN
  BEGIN
    PERFORM public.approve_agent_operation_task(current_setting('test.nonadmin_approval_task_id')::uuid);
    RAISE EXCEPTION 'non-admin unexpectedly approved a task';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    PERFORM public.cancel_agent_operation_task(current_setting('test.nonadmin_cancel_task_id')::uuid);
    RAISE EXCEPTION 'non-admin unexpectedly cancelled a task';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    PERFORM * FROM public.claim_agent_operation_tasks('nonadmin-worker',1,120);
    RAISE EXCEPTION 'authenticated user unexpectedly invoked worker claim RPC';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;

SET ROLE service_role;
SET request.jwt.claim.role = 'service_role';
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.agent_operation_tasks
    WHERE idempotency_key='queue-runtime-risky-retry-1' AND status='awaiting_approval'
  ) THEN
    RAISE EXCEPTION 'non-admin approval attempt changed task state';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.agent_operation_tasks
    WHERE idempotency_key='queue-runtime-nonadmin-cancel-1' AND status='awaiting_approval'
  ) THEN
    RAISE EXCEPTION 'non-admin cancellation attempt changed task state';
  END IF;
END $$;
RESET ROLE;


DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM private.agent_operation_action_handlers
    WHERE action='read_public_source'
      AND enabled=true
      AND requires_approval=false
      AND handler_version='1'
  ) THEN
    RAISE EXCEPTION 'bounded public source reader handler is not enabled in the private registry';
  END IF;
  IF EXISTS (
    SELECT 1 FROM private.agent_operation_action_handlers
    WHERE action='read_public_source'
      AND (enabled=false OR requires_approval=true)
  ) THEN
    RAISE EXCEPTION 'public source reader registry policy is inconsistent';
  END IF;
END $$;


-- Agent may create an idempotent review flag, but cannot resolve or publish it.
SET ROLE service_role;
SET request.jwt.claim.role = 'service_role';
SELECT public.enqueue_agent_operation_task(
  'queue-runtime-human-review-flag-1','ci_agent','flag_for_human_review','post','post-flag-001','low',
  '{"idempotency_key":"ci:human-review:post-001","reason_code":"fraud_claim","reason":"A platform allegation requires administrator review.","evidence_urls":["https://www.example.gov/register"]}'::jsonb
);
DO $$
DECLARE v_status text;
BEGIN
  SELECT status INTO v_status
  FROM public.claim_agent_operation_tasks('ci-worker',5,120)
  WHERE id=(SELECT id FROM public.agent_operation_tasks WHERE idempotency_key='queue-runtime-human-review-flag-1');
  IF v_status <> 'in_progress' THEN
    RAISE EXCEPTION 'registered human-review flag task should be claimable, got %', v_status;
  END IF;
END $$;
SELECT public.create_agent_moderation_flag(
  'ci:human-review:post-001','ci_agent','post','post-flag-001',
  'fraud_claim','A platform allegation requires administrator review.',
  '["https://www.example.gov/register"]'::jsonb
);
SELECT public.complete_agent_operation_task(
  (SELECT id FROM public.agent_operation_tasks WHERE idempotency_key='queue-runtime-human-review-flag-1'),
  'ci-worker','{"status":"pending"}'
);
RESET ROLE;

-- The active administrator can see and resolve the flag. Resolution and audit
-- records are committed atomically and do not mutate the target content.
SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
DO $$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public.agent_moderation_flags
  WHERE idempotency_key='ci:human-review:post-001' AND status='pending';
  IF v_count <> 1 THEN RAISE EXCEPTION 'active admin cannot see pending Agent review flag'; END IF;
END $$;
SELECT public.resolve_agent_moderation_flag(
  (SELECT id FROM public.agent_moderation_flags WHERE idempotency_key='ci:human-review:post-001'),
  'resolved','Reviewed against supplied evidence.'
);
RESET ROLE;

-- An ordinary member cannot read the review queue or resolve its records.
SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public.agent_moderation_flags;
  IF v_count <> 0 THEN RAISE EXCEPTION 'non-admin user can read Agent moderation flags'; END IF;
  BEGIN
    PERFORM public.resolve_agent_moderation_flag(
      (SELECT id FROM public.agent_moderation_flags WHERE idempotency_key='ci:human-review:post-001'),
      'dismissed','not allowed'
    );
    RAISE EXCEPTION 'non-admin unexpectedly resolved Agent review flag';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;

DO $$
DECLARE v_flag_id uuid;
BEGIN
  SELECT id INTO v_flag_id FROM public.agent_moderation_flags
  WHERE idempotency_key='ci:human-review:post-001';
  IF NOT EXISTS (
    SELECT 1 FROM public.agent_moderation_flags
    WHERE id=v_flag_id AND status='resolved'
      AND reviewed_by='00000000-0000-0000-0000-000000000001'::uuid
  ) THEN RAISE EXCEPTION 'admin resolution was not persisted'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.moderation_actions
    WHERE target_type='agent_flag' AND target_id=v_flag_id::text
      AND moderator_id='00000000-0000-0000-0000-000000000001'::uuid
  ) THEN RAISE EXCEPTION 'moderation action audit row is missing'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.audit_events
    WHERE event_type='agent.moderation_flag.resolved' AND target_id=v_flag_id::text
  ) THEN RAISE EXCEPTION 'Agent review resolution audit event is missing'; END IF;
END $$;
