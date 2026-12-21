-- Runtime checks against a real PostgreSQL server, not regex-only migration tests.
INSERT INTO auth.users(id) VALUES
  ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002');
INSERT INTO public.profiles(id, role, account_status) VALUES
  ('00000000-0000-0000-0000-000000000001','admin','active'),
  ('00000000-0000-0000-0000-000000000002','member','active');
INSERT INTO public.forum_posts(id,author_id,status) VALUES
  ('123e4567-e89b-42d3-a456-426614174010','00000000-0000-0000-0000-000000000002','approved');
INSERT INTO public.forum_comments(id,post_id,author_id,status) VALUES
  ('123e4567-e89b-42d3-a456-426614174011','123e4567-e89b-42d3-a456-426614174010','00000000-0000-0000-0000-000000000002','approved');

SET ROLE service_role;
SET request.jwt.claim.role = 'service_role';

DO $$
DECLARE
  v_result jsonb;
  v_task_id uuid;
  v_logs_task_id uuid;
  v_internal_task_id uuid;
  v_public_source_task_id uuid;
  v_flag_task_id uuid;
  v_reply_task_id uuid;
  v_reg_source_task_id uuid;
  v_retry_task_id uuid;
  v_status text;
  v_retryable boolean;
  v_max_attempts integer;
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

  -- read_public_source is registered as a read-only source metadata action.
  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-read-public-source-1','ci_agent','read_public_source',NULL,NULL,'low','{}'::jsonb
  );
  v_public_source_task_id := (v_result->>'task_id')::uuid;

  -- Human review flags are claimable, but the handler only creates a pending flag.
  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-human-review-flag-1','ci_agent','flag_for_human_review','post','post-flag-001','low',
    '{"idempotency_key":"ci:flag:post-001","reason_code":"evidence_check","reason":"Evidence needs staff verification."}'::jsonb
  );
  v_flag_task_id := (v_result->>'task_id')::uuid;

  -- Reply drafts are low-risk only because the handler cannot send or publish.
  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-draft-reply-1','ci_agent','draft_user_reply','forum_post',
    '123e4567-e89b-42d3-a456-426614174010','low',
    '{"idempotency_key":"ci:reply:post-010","recipient_user_id":"00000000-0000-0000-0000-000000000002","language":"en","subject":"A response to your post","body":"Thank you for raising this issue. Our staff will review the information and follow up."}'::jsonb
  );
  v_reply_task_id := (v_result->>'task_id')::uuid;

  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-reg-source-1','ci_agent','verify_regulatory_source',
    'regulatory_source','GB_FCA_REGISTER','low','{}'::jsonb
  );
  v_reg_source_task_id := (v_result->>'task_id')::uuid;

  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-reg-retry-1','ci_agent','retry_idempotent_job',
    'regulatory_source','FR_REGAFI_REGISTER','low',
    '{"context":{"idempotent":true,"retryable":true,"attemptCount":0,"lastAttemptAt":"2020-01-01T00:00:00Z","cooldownMs":60000}}'::jsonb
  );
  v_retry_task_id := (v_result->>'task_id')::uuid;

  -- The Worker handler creates a child task through this same guarded enqueue RPC.
  v_result := public.enqueue_agent_operation_task(
    'queue-runtime-create-internal-1','ci_agent','create_internal_task',NULL,NULL,'low',
    '{"idempotency_key":"ci-child-read-health-0001","action":"read_health","payload":{}}'::jsonb
  );
  v_internal_task_id := (v_result->>'task_id')::uuid;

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
  SELECT status INTO v_status FROM public.claim_agent_operation_tasks('ci-worker',10,120)
  WHERE id=v_task_id;
  IF v_status <> 'in_progress' THEN RAISE EXCEPTION 'safe task was not claimed'; END IF;

  SELECT status INTO v_status FROM public.agent_operation_tasks WHERE id=v_logs_task_id;
  IF v_status <> 'in_progress' THEN
    RAISE EXCEPTION 'registered read_logs task should be claimed, got %', v_status;
  END IF;

  SELECT status INTO v_status FROM public.agent_operation_tasks WHERE id=v_public_source_task_id;
  IF v_status <> 'in_progress' THEN
    RAISE EXCEPTION 'registered read_public_source task should be claimed, got %', v_status;
  END IF;

  SELECT status INTO v_status FROM public.agent_operation_tasks WHERE id=v_flag_task_id;
  IF v_status <> 'in_progress' THEN
    RAISE EXCEPTION 'registered flag_for_human_review task should be claimed, got %', v_status;
  END IF;

  SELECT status INTO v_status FROM public.agent_operation_tasks WHERE id=v_reply_task_id;
  IF v_status <> 'in_progress' THEN
    RAISE EXCEPTION 'registered draft_user_reply task should be claimed, got %', v_status;
  END IF;

  SELECT status INTO v_status FROM public.agent_operation_tasks WHERE id=v_reg_source_task_id;
  IF v_status <> 'in_progress' THEN
    RAISE EXCEPTION 'registered verify_regulatory_source task should be claimed, got %', v_status;
  END IF;

  SELECT status INTO v_status FROM public.agent_operation_tasks WHERE id=v_retry_task_id;
  IF v_status <> 'in_progress' THEN
    RAISE EXCEPTION 'registered retry_idempotent_job task should be claimed, got %', v_status;
  END IF;
  SELECT retryable,max_attempts INTO v_retryable,v_max_attempts
  FROM public.agent_operation_tasks WHERE id=v_retry_task_id;
  IF v_retryable IS DISTINCT FROM false OR v_max_attempts <> 1 THEN
    RAISE EXCEPTION 'retry request itself must be single-attempt, got retryable=% max_attempts=%',v_retryable,v_max_attempts;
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


-- Agent creates an idempotent pending flag; it cannot resolve it.
SET ROLE service_role;
SET request.jwt.claim.role = 'service_role';
SELECT (public.create_agent_moderation_flag(
  'ci:human-review:post-001','forum_agent','post','post-001',
  'evidence_check','Please verify the submitted evidence.',
  '["https://www.fca.org.uk/register"]'::jsonb
)->>'flag_id') AS human_flag_id \gset
SELECT set_config('test.human_flag_id', :'human_flag_id', false);
DO $$
DECLARE v_result jsonb;
BEGIN
  v_result := public.create_agent_moderation_flag(
    'ci:human-review:post-001','forum_agent','post','post-001',
    'evidence_check','Please verify the submitted evidence.',
    '["https://www.fca.org.uk/register"]'::jsonb
  );
  IF v_result->>'deduplicated' <> 'true' THEN
    RAISE EXCEPTION 'same idempotency key should deduplicate';
  END IF;
  BEGIN
    PERFORM public.create_agent_moderation_flag(
      'ci:human-review:post-001','forum_agent','post','post-001',
      'legal_risk','different content',
      '["https://www.fca.org.uk/register"]'::jsonb
    );
    RAISE EXCEPTION 'idempotency key reuse with different content unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
END $$;
RESET ROLE;

-- Non-staff users cannot see or resolve the queue.
SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public.agent_moderation_flags;
  IF v_count <> 0 THEN RAISE EXCEPTION 'non-staff user can read agent moderation flags'; END IF;
  BEGIN
    PERFORM public.resolve_agent_moderation_flag(
      current_setting('test.human_flag_id')::uuid,'resolved','not allowed'
    );
    RAISE EXCEPTION 'non-staff user unexpectedly resolved a moderation flag';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;

-- An active administrator resolves the flag; the update, moderation action,
-- and audit event are part of one database transaction.
SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
SELECT public.resolve_agent_moderation_flag(
  current_setting('test.human_flag_id')::uuid,'resolved','Evidence checked by staff.'
);
RESET ROLE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.agent_moderation_flags
    WHERE id=current_setting('test.human_flag_id')::uuid
      AND status='resolved'
      AND reviewed_by='00000000-0000-0000-0000-000000000001'::uuid
  ) THEN RAISE EXCEPTION 'staff resolution was not persisted'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.moderation_actions
    WHERE moderator_id='00000000-0000-0000-0000-000000000001'::uuid
      AND target_type='agent_flag'
      AND action='resolve_report'
  ) THEN RAISE EXCEPTION 'moderation action audit was not persisted'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.audit_events
    WHERE event_type='agent.moderation_flag.created'
  ) THEN RAISE EXCEPTION 'agent flag creation audit event missing'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.audit_events
    WHERE event_type='agent.moderation_flag.resolved'
  ) THEN RAISE EXCEPTION 'staff flag resolution audit event missing'; END IF;
END $$;


-- Reply drafts must target an approved forum item and the actual author.
SET ROLE service_role;
SET request.jwt.claim.role = 'service_role';
SELECT (public.create_agent_reply_draft(
  'ci:reply:draft:post-010','forum_agent','forum_post',
  '123e4567-e89b-42d3-a456-426614174010',
  '00000000-0000-0000-0000-000000000002'::uuid,
  'en','A response to your post',
  'Thank you for raising this issue. Our staff will review the information and follow up.',
  'User asked about a broker license.',
  '["https://www.fca.org.uk/register"]'::jsonb
)->>'draft_id') AS reply_draft_id \gset
SELECT set_config('test.reply_draft_id', :'reply_draft_id', false);
DO $$
DECLARE v_result jsonb;
BEGIN
  v_result := public.create_agent_reply_draft(
    'ci:reply:draft:post-010','forum_agent','forum_post',
    '123e4567-e89b-42d3-a456-426614174010',
    '00000000-0000-0000-0000-000000000002'::uuid,
    'en','A response to your post',
    'Thank you for raising this issue. Our staff will review the information and follow up.',
    'User asked about a broker license.',
    '["https://www.fca.org.uk/register"]'::jsonb
  );
  IF v_result->>'deduplicated' <> 'true' THEN
    RAISE EXCEPTION 'same reply draft idempotency key should deduplicate';
  END IF;
  BEGIN
    PERFORM public.create_agent_reply_draft(
      'ci:reply:draft:post-010','forum_agent','forum_post',
      '123e4567-e89b-42d3-a456-426614174010',
      '00000000-0000-0000-0000-000000000002'::uuid,
      'en','A response to your post',
      'Different body text that should not overwrite the original draft.',
      'User asked about a broker license.',
      '["https://www.fca.org.uk/register"]'::jsonb
    );
    RAISE EXCEPTION 'reply draft idempotency key reuse unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
  BEGIN
    PERFORM public.create_agent_reply_draft(
      'ci:reply:draft:wrong-owner','forum_agent','forum_post',
      '123e4567-e89b-42d3-a456-426614174010',
      '00000000-0000-0000-0000-000000000001'::uuid,
      'en','A response to your post',
      'This recipient does not own the approved forum post.',
      '', '[]'::jsonb
    );
    RAISE EXCEPTION 'draft for a non-owner recipient unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;

SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public.agent_reply_drafts;
  IF v_count <> 0 THEN RAISE EXCEPTION 'non-staff user can read agent reply drafts'; END IF;
  BEGIN
    PERFORM public.resolve_agent_reply_draft(
      current_setting('test.reply_draft_id')::uuid,'approved_ready','not allowed'
    );
    RAISE EXCEPTION 'non-staff user unexpectedly reviewed a reply draft';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;

SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
SELECT public.resolve_agent_reply_draft(
  current_setting('test.reply_draft_id')::uuid,'approved_ready','Approved for later sending; not sent.'
);
RESET ROLE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.agent_reply_drafts
    WHERE id=current_setting('test.reply_draft_id')::uuid
      AND status='approved_ready'
      AND reviewed_by='00000000-0000-0000-0000-000000000001'::uuid
  ) THEN RAISE EXCEPTION 'staff reply draft approval was not persisted'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.audit_events
    WHERE event_type='agent.reply_draft.created'
  ) THEN RAISE EXCEPTION 'reply draft creation audit event missing'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.audit_events
    WHERE event_type='agent.reply_draft.reviewed'
  ) THEN RAISE EXCEPTION 'reply draft review audit event missing'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.audit_events
    WHERE event_type='agent.reply_draft.sent'
  ) THEN RAISE EXCEPTION 'draft approval must not be represented as a sent reply'; END IF;
END $$;


-- Conditional actions without a deployed handler must not enter a claimable state.
SET ROLE service_role;
SET request.jwt.claim.role = 'service_role';
DO $$
BEGIN
  BEGIN
    PERFORM public.enqueue_agent_operation_task(
      'ci:unregistered:quarantine','ci_agent','quarantine_obvious_spam',
      'post','123e4567-e89b-42d3-a456-426614174010','low',
      '{"context":{"confidence":0.999,"signals":["known_blocked_domain"],"reversible":true,"permanentDelete":false}}'::jsonb
    );
    RAISE EXCEPTION 'unregistered quarantine action unexpectedly entered the queue';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;


-- The admin console gets a staff-only projection, never the private registry table.
SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
DO LANGUAGE plpgsql $$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.agent_operation_handler_summaries
  WHERE action IN ('read_health','read_public_source','flag_for_human_review',
                   'draft_user_reply','verify_regulatory_source','retry_idempotent_job')
    AND enabled=true;
  IF v_count <> 6 THEN
    RAISE EXCEPTION 'staff handler summary projection missing enabled actions, got %',v_count;
  END IF;
  SELECT count(*) INTO v_count FROM public.agent_operation_task_summaries;
  IF v_count < 1 THEN
    RAISE EXCEPTION 'active staff cannot read the security-invoker task summary view';
  END IF;
  BEGIN
    PERFORM payload FROM public.agent_operation_tasks LIMIT 1;
    RAISE EXCEPTION 'staff can read raw task payload through base table';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;

SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO LANGUAGE plpgsql $$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public.agent_operation_handler_summaries;
  IF v_count <> 0 THEN RAISE EXCEPTION 'non-staff user can read handler status projection'; END IF;
END $$;
RESET ROLE;


DO LANGUAGE plpgsql $$
DECLARE v_options text[];
BEGIN
  SELECT reloptions INTO v_options
  FROM pg_class WHERE oid='public.agent_operation_task_summaries'::regclass;
  IF NOT ('security_invoker=true'=ANY(v_options))
     OR NOT ('security_barrier=true'=ANY(v_options)) THEN
    RAISE EXCEPTION 'agent task summary view must preserve security invoker and barrier options, got %',v_options;
  END IF;
END $$;
