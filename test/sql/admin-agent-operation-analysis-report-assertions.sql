-- Verify that only active administrators can read completed analyze_operations summaries,
-- and that the RPC never exposes other task actions.
INSERT INTO auth.users (id) VALUES
  ('00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000b1')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, role, account_status) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin', 'active'),
  ('00000000-0000-0000-0000-0000000000b1', 'member', 'active')
ON CONFLICT (id) DO UPDATE
SET role=EXCLUDED.role, account_status=EXCLUDED.account_status;

INSERT INTO public.agent_operation_tasks (
  idempotency_key, agent_key, action, target_type, target_id,
  risk_level, status, payload, policy_reason, requires_approval,
  retryable, attempt_count, max_attempts, result_summary, completed_at
) VALUES
  (
    'ai-analysis-report-admin-fixture', 'quality_audit', 'analyze_operations',
    'audit_scope', 'fixture', 'low', 'completed', '{}'::jsonb,
    'CI-only AI report visibility fixture', false, false, 1, 1,
    jsonb_build_object('analysis_engine','cloudflare_ai','ai_status','completed','overall_status','healthy','evidence_count',12,'failure_count',0,'summary','CI AI report fixture ' || repeat('x',6000),'findings','[]'::jsonb,'next_steps','[]'::jsonb,'execution_policy','recommendations_only_no_actions_taken')::text,
    now()
  ),
  (
    'ai-analysis-report-excluded-fixture', 'quality_audit', 'read_logs',
    'audit_scope', 'fixture', 'low', 'completed', '{}'::jsonb,
    'CI-only excluded action fixture', false, false, 1, 1,
    'must-not-be-returned-from-analysis-report-rpc',
    now()
  )
ON CONFLICT (idempotency_key) DO NOTHING;

SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
SET request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
DO $$
DECLARE
  v_count integer;
  v_summary text;
BEGIN
  SELECT count(*), max(result_summary)
    INTO v_count, v_summary
  FROM public.get_admin_agent_operation_analysis_summaries(10);

  IF v_count < 1 OR v_summary NOT LIKE '%CI AI report fixture%' THEN
    RAISE EXCEPTION 'admin should read the completed AI analysis report';
  END IF;
  IF length(v_summary) <= 4000 OR length(v_summary) > 32000 THEN
    RAISE EXCEPTION 'admin AI report reader must preserve summaries above 4,000 and within 32,000 characters; got %', length(v_summary);
  END IF;
  IF jsonb_typeof(v_summary::jsonb) <> 'object' THEN
    RAISE EXCEPTION 'admin AI report reader returned invalid structured JSON';
  END IF;
  IF v_summary LIKE '%must-not-be-returned%' THEN
    RAISE EXCEPTION 'non-analysis task result leaked through AI report RPC';
  END IF;
END $$;

SET request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
DO $$
BEGIN
  BEGIN
    PERFORM * FROM public.get_admin_agent_operation_analysis_summaries(10);
    RAISE EXCEPTION 'non-admin unexpectedly read AI analysis reports';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;

SET ROLE anon;
SET request.jwt.claim.role = 'anon';
SET request.jwt.claim.sub = '';
DO $$
BEGIN
  BEGIN
    PERFORM * FROM public.get_admin_agent_operation_analysis_summaries(10);
    RAISE EXCEPTION 'anonymous user unexpectedly executed AI report RPC';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;
