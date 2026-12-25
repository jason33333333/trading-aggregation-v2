-- Risk-tiered approval policy for autonomous agent operations.
-- Routine, explicitly classified neutral content may pass the approval gate automatically.
-- Negative platform claims, exposure, complaints, regulatory/legal allegations and other
-- high-impact actions remain administrator-gated. This migration enables only the
-- read-only analyze_operations handler after its Worker implementation is deployed.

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
  v_has_negative_text boolean := false;
  v_attempts integer := 2;
  v_last_attempt_at timestamptz;
  v_cooldown_ms integer := 900000;
  v_cooldown_elapsed boolean := false;
  v_content_class text;
  v_risk_flags jsonb;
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
    'create_internal_task','draft_user_reply','flag_for_human_review','analyze_operations',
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

  ELSIF v_action = 'publish_content' THEN
    -- The AI classification can only qualify content for the neutral lane when
    -- every required field is explicit. Missing, malformed or positive risk
    -- signals always fall back to administrator approval.
    v_content_class := lower(coalesce(v_context->>'content_class',''));
    v_risk_flags := CASE
      WHEN jsonb_typeof(v_context->'risk_flags') = 'array' THEN v_context->'risk_flags'
      ELSE '["missing_or_invalid_risk_flags"]'::jsonb
    END;

    v_has_negative_text := (
      concat_ws(' ',
        coalesce(v_payload->>'title',''),
        coalesce(v_payload->>'content',''),
        coalesce(v_context->>'title',''),
        coalesce(v_context->>'content','')
      ) ~* '(scam|fraud|fraudulent|ponzi|manipulat(e|ion)|misconduct|illegal|fine[sd]?|sanction|complaint|lawsuit|investigation|withdrawal blocked|funds frozen|欺诈|诈骗|骗局|跑路|黑平台|操纵|违规|违法|罚款|制裁|投诉|诉讼|调查|无法出金|拒绝出金|资金冻结|挪用|爆雷|负面)'
    );

    IF v_content_class IN ('neutral_educational','neutral_market_update','neutral_platform_facts')
       AND v_context->>'classification_version' = 'v1'
       AND v_context->>'negative_claim_detected' = 'false'
       AND v_context->>'platform_specific_allegation' = 'false'
       AND v_context->>'regulatory_or_legal_claim' = 'false'
       AND v_context->>'ranking_or_verification_change' = 'false'
       AND v_context->>'privacy_sensitive' = 'false'
       AND v_context->>'user_complaint_or_dispute' = 'false'
       AND jsonb_array_length(v_risk_flags) = 0
       AND NOT v_has_negative_text
       AND v_risk IN ('low','medium') THEN
      v_policy_reason := 'auto_approved_neutral_content_no_risk_flags';
    ELSE
      v_requires_approval := true;
      v_policy_reason := CASE
        WHEN v_has_negative_text THEN 'human_review_negative_or_adverse_content_signal'
        WHEN v_content_class NOT IN ('neutral_educational','neutral_market_update','neutral_platform_facts')
          THEN 'human_review_content_class_not_allowlisted'
        WHEN v_context->>'platform_specific_allegation' = 'true'
          OR v_context->>'negative_claim_detected' = 'true'
          OR v_context->>'user_complaint_or_dispute' = 'true'
          THEN 'human_review_platform_negative_claim_or_complaint'
        WHEN v_context->>'regulatory_or_legal_claim' = 'true'
          OR v_context->>'ranking_or_verification_change' = 'true'
          THEN 'human_review_regulatory_legal_or_ranking_change'
        ELSE 'human_review_content_classification_incomplete_or_risk_flags_present'
      END;
    END IF;

  ELSIF v_action IN (
    'send_user_reply','restrict_user_account','publish_exposure',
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


-- Enable the read-only AI operations analysis handler only after its bounded
-- Worker implementation is deployed. It can inspect audit projections and
-- return recommendations; it cannot execute the recommendations.
INSERT INTO private.agent_operation_action_handlers
  (action, handler_version, enabled, requires_approval, description)
VALUES
  ('analyze_operations','1',true,false,
   'Analyze a bounded allowlisted audit sample with Workers AI; recommendations only, no production actions')
ON CONFLICT (action) DO UPDATE
SET handler_version=EXCLUDED.handler_version,
    enabled=EXCLUDED.enabled,
    requires_approval=EXCLUDED.requires_approval,
    description=EXCLUDED.description,
    updated_at=now();
