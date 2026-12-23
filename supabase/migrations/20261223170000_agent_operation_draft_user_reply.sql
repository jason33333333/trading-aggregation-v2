-- Draft-only AI replies. AI can save a bounded draft; only active admins can approve/reject it.
-- Approval records editorial review only. This migration adds no send, publish, or comment-write path.

CREATE TABLE IF NOT EXISTS public.agent_reply_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  agent_key text NOT NULL CHECK (agent_key ~ '^[a-z][a-z0-9_-]{1,79}$'),
  target_type text NOT NULL CHECK (target_type IN ('post','comment','news_comment')),
  target_id text NOT NULL CHECK (length(btrim(target_id)) BETWEEN 1 AND 180),
  draft_body text NOT NULL CHECK (length(btrim(draft_body)) BETWEEN 2 AND 6000),
  language text NOT NULL DEFAULT 'zh-CN' CHECK (language IN ('zh-CN','en')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  resolution_note text,
  CHECK (
    (status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status IN ('approved','rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS agent_reply_drafts_queue_idx
  ON public.agent_reply_drafts(status, created_at);

ALTER TABLE public.agent_reply_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agent_reply_drafts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.agent_reply_drafts TO authenticated;
DROP POLICY IF EXISTS agent_reply_drafts_admin_select ON public.agent_reply_drafts;
CREATE POLICY agent_reply_drafts_admin_select
  ON public.agent_reply_drafts FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE OR REPLACE FUNCTION private.create_agent_reply_draft(
  p_idempotency_key text, p_agent_key text, p_target_type text,
  p_target_id text, p_draft_body text, p_language text DEFAULT 'zh-CN'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_draft public.agent_reply_drafts%ROWTYPE;
  v_inserted integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION USING errcode='42501', message='Service role is required';
  END IF;
  IF p_idempotency_key IS NULL OR p_idempotency_key !~ '^[a-zA-Z0-9:_-]{8,180}$'
     OR p_agent_key IS NULL OR p_agent_key !~ '^[a-z][a-z0-9_-]{1,79}$'
     OR p_target_type IS NULL OR p_target_type NOT IN ('post','comment','news_comment')
     OR p_target_id IS NULL OR p_target_id !~ '^[a-zA-Z0-9:_-]{1,180}$'
     OR p_draft_body IS NULL OR length(btrim(p_draft_body)) NOT BETWEEN 2 AND 6000
     OR p_language IS NULL OR p_language NOT IN ('zh-CN','en') THEN
    RAISE EXCEPTION USING errcode='22023', message='Invalid reply draft envelope';
  END IF;

  INSERT INTO public.agent_reply_drafts (
    idempotency_key, agent_key, target_type, target_id, draft_body, language
  ) VALUES (
    p_idempotency_key, p_agent_key, p_target_type, p_target_id, btrim(p_draft_body), p_language
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING * INTO v_draft;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted = 0 THEN
    SELECT * INTO v_draft FROM public.agent_reply_drafts WHERE idempotency_key=p_idempotency_key;
    IF v_draft.agent_key IS DISTINCT FROM p_agent_key
       OR v_draft.target_type IS DISTINCT FROM p_target_type
       OR v_draft.target_id IS DISTINCT FROM p_target_id
       OR v_draft.draft_body IS DISTINCT FROM btrim(p_draft_body)
       OR v_draft.language IS DISTINCT FROM p_language THEN
      RAISE EXCEPTION USING errcode='23505', message='Idempotency key reused with different draft content';
    END IF;
  ELSE
    INSERT INTO public.audit_events (
      event_type, actor_type, module, action, target_type, target_id, status, environment, metadata
    ) VALUES (
      'agent.reply_draft.created', 'agent', 'agent_operation_queue', 'draft_user_reply',
      p_target_type, p_target_id, 'partial',
      coalesce(nullif(current_setting('app.environment', true), ''), 'unknown'),
      jsonb_build_object('draft_id',v_draft.id,'agent_key',p_agent_key,'language',p_language)
    );
  END IF;

  RETURN jsonb_build_object('draft_id',v_draft.id,'status',v_draft.status,'deduplicated',v_inserted=0);
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_agent_reply_draft(
  p_idempotency_key text, p_agent_key text, p_target_type text,
  p_target_id text, p_draft_body text, p_language text DEFAULT 'zh-CN'
)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER
SET search_path TO 'pg_catalog','public','private'
AS $function$
  SELECT private.create_agent_reply_draft(
    p_idempotency_key,p_agent_key,p_target_type,p_target_id,p_draft_body,p_language
  );
$function$;

CREATE OR REPLACE FUNCTION private.resolve_agent_reply_draft(
  p_draft_id uuid, p_decision text, p_resolution_note text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_draft public.agent_reply_drafts%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION USING errcode='42501', message='Only active administrators may review reply drafts';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approved','rejected')
     OR length(coalesce(p_resolution_note,'')) > 2000 THEN
    RAISE EXCEPTION USING errcode='22023', message='Invalid reply draft resolution';
  END IF;
  UPDATE public.agent_reply_drafts
  SET status=p_decision, reviewed_by=v_actor, reviewed_at=now(),
      resolution_note=nullif(btrim(coalesce(p_resolution_note,'')),''),
      updated_at=now()
  WHERE id=p_draft_id AND status='pending'
  RETURNING * INTO v_draft;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode='22023', message='Reply draft is not awaiting review';
  END IF;
  INSERT INTO public.audit_events (
    event_type, actor_id, actor_type, module, action, target_type, target_id, status, environment, metadata
  ) VALUES (
    'agent.reply_draft.reviewed', v_actor, 'admin', 'agent_reply_drafts', p_decision,
    'agent_reply_draft', v_draft.id::text, 'success',
    coalesce(nullif(current_setting('app.environment', true), ''), 'unknown'),
    jsonb_build_object('target_type',v_draft.target_type,'target_id',v_draft.target_id,
      'delivery','not_sent')
  );
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_agent_reply_draft(
  p_draft_id uuid, p_decision text, p_resolution_note text DEFAULT NULL
)
RETURNS boolean LANGUAGE sql SECURITY INVOKER
SET search_path TO 'pg_catalog','public','private'
AS $function$
  SELECT private.resolve_agent_reply_draft(p_draft_id,p_decision,p_resolution_note);
$function$;

REVOKE ALL ON FUNCTION private.create_agent_reply_draft(text,text,text,text,text,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.create_agent_reply_draft(text,text,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.create_agent_reply_draft(text,text,text,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_agent_reply_draft(text,text,text,text,text,text) TO service_role;

REVOKE ALL ON FUNCTION private.resolve_agent_reply_draft(uuid,text,text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.resolve_agent_reply_draft(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.resolve_agent_reply_draft(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_agent_reply_draft(uuid,text,text) TO authenticated;

INSERT INTO private.agent_operation_action_handlers
  (action, handler_version, enabled, requires_approval, description)
VALUES
  ('draft_user_reply','1',true,false,'Save a bounded reply draft for staff review only; never send or publish')
ON CONFLICT (action) DO UPDATE
SET handler_version=EXCLUDED.handler_version, enabled=EXCLUDED.enabled,
    requires_approval=EXCLUDED.requires_approval, description=EXCLUDED.description, updated_at=now();
