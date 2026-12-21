-- Durable, idempotent agent-to-human moderation handoff.
CREATE TABLE IF NOT EXISTS public.agent_moderation_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  agent_key text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  reason_code text NOT NULL,
  reason text NOT NULL,
  evidence_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  resolution_note text,
  CONSTRAINT agent_moderation_flags_target_type_check
    CHECK (target_type IN ('post','comment','platform','platform_evidence','regulatory_candidate')),
  CONSTRAINT agent_moderation_flags_reason_code_check
    CHECK (reason_code IN ('suspected_spam','harassment','personal_data','fraud_claim','legal_risk','evidence_check','other')),
  CONSTRAINT agent_moderation_flags_reason_check
    CHECK (length(btrim(reason)) BETWEEN 3 AND 1000),
  CONSTRAINT agent_moderation_flags_evidence_array_check
    CHECK (jsonb_typeof(evidence_urls)='array' AND jsonb_array_length(evidence_urls) <= 10),
  CONSTRAINT agent_moderation_flags_status_check
    CHECK (status IN ('pending','in_review','resolved','dismissed')),
  CONSTRAINT agent_moderation_flags_resolution_check
    CHECK (
      (status IN ('pending','in_review') AND reviewed_by IS NULL AND reviewed_at IS NULL)
      OR (status IN ('resolved','dismissed') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS agent_moderation_flags_queue_idx
  ON public.agent_moderation_flags(status, created_at);

ALTER TABLE public.agent_moderation_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agent_moderation_flags FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.agent_moderation_flags TO authenticated;

DROP POLICY IF EXISTS agent_moderation_flags_staff_select ON public.agent_moderation_flags;
CREATE POLICY agent_moderation_flags_staff_select
  ON public.agent_moderation_flags FOR SELECT TO authenticated
  USING (public.is_staff());

CREATE OR REPLACE FUNCTION private.create_agent_moderation_flag(
  p_idempotency_key text,
  p_agent_key text,
  p_target_type text,
  p_target_id text,
  p_reason_code text,
  p_reason text,
  p_evidence_urls jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_flag public.agent_moderation_flags%ROWTYPE;
  v_inserted integer;
  v_url text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION USING errcode='42501', message='Service role is required to create an agent moderation flag';
  END IF;
  IF p_idempotency_key IS NULL OR p_idempotency_key !~ '^[a-zA-Z0-9:_-]{8,180}$'
     OR p_agent_key IS NULL OR p_agent_key !~ '^[a-z][a-z0-9_-]{1,79}$'
     OR p_target_type IS NULL OR p_target_type NOT IN ('post','comment','platform','platform_evidence','regulatory_candidate')
     OR p_target_id IS NULL OR p_target_id !~ '^[a-zA-Z0-9:_-]{1,180}$'
     OR p_reason_code IS NULL OR p_reason_code NOT IN ('suspected_spam','harassment','personal_data','fraud_claim','legal_risk','evidence_check','other')
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 1000
     OR p_evidence_urls IS NULL OR jsonb_typeof(p_evidence_urls) <> 'array' THEN
    RAISE EXCEPTION USING errcode='22023', message='Invalid agent moderation flag envelope';
  END IF;

  IF jsonb_array_length(p_evidence_urls) > 10 THEN
    RAISE EXCEPTION USING errcode='22023', message='At most 10 evidence URLs are permitted';
  END IF;

  FOR v_url IN SELECT value FROM jsonb_array_elements_text(p_evidence_urls)
  LOOP
    IF v_url IS NULL OR length(v_url) > 500 OR v_url !~ '^https://[^[:space:]]+$' THEN
      RAISE EXCEPTION USING errcode='22023', message='Evidence URLs must be bounded HTTPS URLs';
    END IF;
  END LOOP;

  INSERT INTO public.agent_moderation_flags (
    idempotency_key, agent_key, target_type, target_id, reason_code, reason, evidence_urls
  ) VALUES (
    p_idempotency_key, p_agent_key, p_target_type, p_target_id, p_reason_code, btrim(p_reason), p_evidence_urls
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING * INTO v_flag;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted = 0 THEN
    SELECT * INTO v_flag FROM public.agent_moderation_flags
    WHERE idempotency_key=p_idempotency_key;
    IF v_flag.agent_key IS DISTINCT FROM p_agent_key
       OR v_flag.target_type IS DISTINCT FROM p_target_type
       OR v_flag.target_id IS DISTINCT FROM p_target_id
       OR v_flag.reason_code IS DISTINCT FROM p_reason_code
       OR v_flag.reason IS DISTINCT FROM btrim(p_reason)
       OR v_flag.evidence_urls IS DISTINCT FROM p_evidence_urls THEN
      RAISE EXCEPTION USING errcode='23505', message='Moderation flag idempotency key reused with different content';
    END IF;
  ELSE
    INSERT INTO public.audit_events (
      event_type, actor_type, module, action, target_type, target_id, status, environment, metadata
    ) VALUES (
      'agent.moderation_flag.created', 'agent', 'agent_operation_queue', 'flag_for_human_review',
      p_target_type, p_target_id, 'partial',
      coalesce(nullif(current_setting('app.environment', true), ''), 'unknown'),
      jsonb_build_object('flag_id',v_flag.id,'agent_key',p_agent_key,'reason_code',p_reason_code)
    );
  END IF;

  RETURN jsonb_build_object('flag_id',v_flag.id,'status',v_flag.status,'deduplicated',v_inserted=0);
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_agent_moderation_flag(
  p_idempotency_key text, p_agent_key text, p_target_type text, p_target_id text,
  p_reason_code text, p_reason text, p_evidence_urls jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER
SET search_path TO 'pg_catalog','public','private'
AS $function$
  SELECT private.create_agent_moderation_flag(
    p_idempotency_key,p_agent_key,p_target_type,p_target_id,p_reason_code,p_reason,p_evidence_urls
  );
$function$;

CREATE OR REPLACE FUNCTION private.resolve_agent_moderation_flag(
  p_flag_id uuid,
  p_decision text,
  p_resolution_note text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_flag public.agent_moderation_flags%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR NOT public.is_staff() THEN
    RAISE EXCEPTION USING errcode='42501', message='Only active staff may resolve agent moderation flags';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('resolved','dismissed')
     OR length(coalesce(p_resolution_note,'')) > 2000 THEN
    RAISE EXCEPTION USING errcode='22023', message='Invalid moderation flag resolution';
  END IF;

  UPDATE public.agent_moderation_flags
  SET status=p_decision, reviewed_by=v_actor, reviewed_at=now(),
      resolution_note=nullif(btrim(coalesce(p_resolution_note,'')),''),
      updated_at=now()
  WHERE id=p_flag_id AND status IN ('pending','in_review')
  RETURNING * INTO v_flag;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode='22023', message='Flag is not awaiting human review';
  END IF;

  INSERT INTO public.moderation_actions (
    moderator_id, target_type, target_id, action, reason
  ) VALUES (
    v_actor, 'agent_flag', v_flag.id::text, 'resolve_report',
    left(coalesce(p_resolution_note,''),2000)
  );
  INSERT INTO public.audit_events (
    event_type, actor_id, actor_type, module, action, target_type, target_id, status, environment, metadata
  ) VALUES (
    'agent.moderation_flag.resolved', v_actor, 'admin', 'forum_moderation', p_decision,
    'agent_moderation_flag', v_flag.id::text, 'success',
    coalesce(nullif(current_setting('app.environment', true), ''), 'unknown'),
    jsonb_build_object('target_type',v_flag.target_type,'target_id',v_flag.target_id)
  );
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_agent_moderation_flag(
  p_flag_id uuid, p_decision text, p_resolution_note text DEFAULT NULL
)
RETURNS boolean LANGUAGE sql SECURITY INVOKER
SET search_path TO 'pg_catalog','public','private'
AS $function$
  SELECT private.resolve_agent_moderation_flag(p_flag_id,p_decision,p_resolution_note);
$function$;

REVOKE ALL ON FUNCTION private.create_agent_moderation_flag(text,text,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.create_agent_moderation_flag(text,text,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.create_agent_moderation_flag(text,text,text,text,text,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_agent_moderation_flag(text,text,text,text,text,text,jsonb) TO service_role;

REVOKE ALL ON FUNCTION private.resolve_agent_moderation_flag(uuid,text,text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.resolve_agent_moderation_flag(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.resolve_agent_moderation_flag(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_agent_moderation_flag(uuid,text,text) TO authenticated;

INSERT INTO private.agent_operation_action_handlers
  (action, handler_version, enabled, requires_approval, description)
VALUES
  ('flag_for_human_review','1',true,false,'Create an idempotent moderation flag for staff review; never moderates or publishes content')
ON CONFLICT (action) DO UPDATE
SET handler_version=EXCLUDED.handler_version,
    enabled=EXCLUDED.enabled,
    requires_approval=EXCLUDED.requires_approval,
    description=EXCLUDED.description,
    updated_at=now();
