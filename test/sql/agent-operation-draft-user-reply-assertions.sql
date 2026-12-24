-- Runtime checks for draft_user_reply against the PostgreSQL 17 Supabase harness.
SET ROLE service_role;
SET request.jwt.claim.role = 'service_role';

SELECT public.enqueue_agent_operation_task(
  'queue-runtime-reply-draft-1','ci_agent','draft_user_reply','post','post-reply-001','low',
  '{"idempotency_key":"ci:reply-draft:post-001","draft_body":"Thank you for your report. Our team will review the supporting material before responding further.","language":"en"}'::jsonb
);

DO $$
DECLARE v_task_id uuid; v_status text;
BEGIN
  SELECT id INTO v_task_id FROM public.agent_operation_tasks
  WHERE idempotency_key='queue-runtime-reply-draft-1';
  SELECT status INTO v_status FROM public.claim_agent_operation_tasks('ci-worker',20,120)
  WHERE id=v_task_id;
  IF v_status <> 'in_progress' THEN
    RAISE EXCEPTION 'draft_user_reply task should be claimable as low-risk draft-only work, got %', v_status;
  END IF;
  PERFORM public.create_agent_reply_draft(
    'ci:reply-draft:post-001','ci_agent','post','post-reply-001',
    'Thank you for your report. Our team will review the supporting material before responding further.','en'
  );
  PERFORM public.complete_agent_operation_task(v_task_id,'ci-worker','{"delivery":"not_sent"}');
END $$;
RESET ROLE;

-- Active administrator can read and approve the draft; approval is editorial only.
SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
DO $$
DECLARE v_draft_id uuid; v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public.agent_reply_drafts
  WHERE idempotency_key='ci:reply-draft:post-001' AND status='pending';
  IF v_count <> 1 THEN RAISE EXCEPTION 'admin cannot see pending reply draft'; END IF;
  SELECT id INTO v_draft_id FROM public.agent_reply_drafts
  WHERE idempotency_key='ci:reply-draft:post-001';
  PERFORM public.resolve_agent_reply_draft(v_draft_id,'approved','Reviewed; copy manually if needed.');
END $$;
RESET ROLE;

-- Ordinary members cannot read or resolve drafts.
SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public.agent_reply_drafts;
  IF v_count <> 0 THEN RAISE EXCEPTION 'non-admin can read agent reply drafts'; END IF;
  BEGIN
    PERFORM public.resolve_agent_reply_draft(
      (SELECT id FROM public.agent_reply_drafts WHERE idempotency_key='ci:reply-draft:post-001'),
      'rejected','not allowed'
    );
    RAISE EXCEPTION 'non-admin unexpectedly resolved a reply draft';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;

DO $$
DECLARE v_draft_id uuid;
BEGIN
  SELECT id INTO v_draft_id FROM public.agent_reply_drafts
  WHERE idempotency_key='ci:reply-draft:post-001';
  IF NOT EXISTS (
    SELECT 1 FROM public.agent_reply_drafts
    WHERE id=v_draft_id AND status='approved'
      AND reviewed_by='00000000-0000-0000-0000-000000000001'::uuid
  ) THEN RAISE EXCEPTION 'admin approval was not persisted'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.audit_events
    WHERE event_type='agent.reply_draft.created' AND target_id='post-reply-001'
  ) THEN RAISE EXCEPTION 'reply draft creation audit event missing'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.audit_events
    WHERE event_type='agent.reply_draft.reviewed' AND target_id=v_draft_id::text
      AND metadata->>'delivery'='not_sent'
  ) THEN RAISE EXCEPTION 'reply draft review audit event missing or delivery boundary absent'; END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='agent_reply_drafts'
      AND column_name IN ('sent_at','published_at','delivery_status')
  ) THEN RAISE EXCEPTION 'reply draft table must not contain send/publish state'; END IF;
END $$;
