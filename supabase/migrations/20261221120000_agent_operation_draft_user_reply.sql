-- Store agent-written forum replies as drafts only. No email or public posting occurs here.
CREATE TABLE IF NOT EXISTS public.agent_reply_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  agent_key text NOT NULL,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  recipient_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  language text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  context_summary text NOT NULL DEFAULT '',
  source_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'pending_review',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  reviewer_note text,
  CONSTRAINT agent_reply_drafts_target_type_check CHECK (target_type IN ('forum_post','forum_comment')),
  CONSTRAINT agent_reply_drafts_language_check CHECK (language IN ('zh','en')),
  CONSTRAINT agent_reply_drafts_subject_check CHECK (length(btrim(subject)) BETWEEN 3 AND 200),
  CONSTRAINT agent_reply_drafts_body_check CHECK (length(btrim(body)) BETWEEN 10 AND 8000),
  CONSTRAINT agent_reply_drafts_context_check CHECK (length(context_summary) <= 2000),
  CONSTRAINT agent_reply_drafts_sources_check CHECK (jsonb_typeof(source_urls)='array' AND jsonb_array_length(source_urls) <= 10),
  CONSTRAINT agent_reply_drafts_status_check CHECK (status IN ('pending_review','approved_ready','rejected')),
  CONSTRAINT agent_reply_drafts_review_check CHECK (
    (status='pending_review' AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status IN ('approved_ready','rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS agent_reply_drafts_queue_idx
  ON public.agent_reply_drafts(status, created_at);

ALTER TABLE public.agent_reply_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agent_reply_drafts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.agent_reply_drafts TO authenticated;

DROP POLICY IF EXISTS agent_reply_drafts_staff_select ON public.agent_reply_drafts;
CREATE POLICY agent_reply_drafts_staff_select
  ON public.agent_reply_drafts FOR SELECT TO authenticated
  USING (public.is_staff());

CREATE OR REPLACE FUNCTION private.create_agent_reply_draft(
  p_idempotency_key text,
  p_agent_key text,
  p_target_type text,
  p_target_id text,
  p_recipient_user_id uuid,
  p_language text,
  p_subject text,
  p_body text,
  p_context_summary text DEFAULT '',
  p_source_urls jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_draft public.agent_reply_drafts%ROWTYPE;
  v_author_id uuid;
  v_target_status text;
  v_inserted integer;
  v_url text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION USING errcode='42501', message='Service role is required to create reply drafts';
  END IF;
  IF p_idempotency_key IS NULL OR p_idempotency_key !~ '^[a-zA-Z0-9:_-]{8,180}$'
     OR p_agent_key IS NULL OR p_agent_key !~ '^[a-z][a-z0-9_-]{1,79}$'
     OR p_target_type IS NULL OR p_target_type NOT IN ('forum_post','forum_comment')
     OR p_target_id IS NULL OR p_target_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     OR p_recipient_user_id IS NULL
     OR p_language IS NULL OR p_language NOT IN ('zh','en')
     OR p_subject IS NULL OR length(btrim(p_subject)) NOT BETWEEN 3 AND 200
     OR p_body IS NULL OR length(btrim(p_body)) NOT BETWEEN 10 AND 8000
     OR length(coalesce(p_context_summary,'')) > 2000
     OR p_source_urls IS NULL OR pg_catalog.jsonb_typeof(p_source_urls) <> 'array' THEN
    RAISE EXCEPTION USING errcode='22023', message='Invalid reply draft envelope';
  END IF;
  IF pg_catalog.jsonb_array_length(p_source_urls) > 10 THEN
    RAISE EXCEPTION USING errcode='22023', message='At most 10 reply source URLs are permitted';
  END IF;
  FOR v_url IN SELECT value FROM pg_catalog.jsonb_array_elements_text(p_source_urls)
  LOOP
    IF v_url IS NULL OR length(v_url) > 500 OR v_url !~ '^https://[^[:space:]]+$' THEN
      RAISE EXCEPTION USING errcode='22023', message='Reply source URLs must be bounded HTTPS URLs';
    END IF;
  END LOOP;

  IF p_target_type='forum_post' THEN
    SELECT author_id,status INTO v_author_id,v_target_status
    FROM public.forum_posts WHERE id=p_target_id::uuid;
  ELSE
    SELECT c.author_id,c.status INTO v_author_id,v_target_status
    FROM public.forum_comments c
    JOIN public.forum_posts p ON p.id=c.post_id AND p.status='approved'
    WHERE c.id=p_target_id::uuid;
  END IF;
  IF v_author_id IS DISTINCT FROM p_recipient_user_id OR v_target_status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION USING errcode='42501', message='Reply draft target must be an approved forum item owned by the recipient';
  END IF;

  INSERT INTO public.agent_reply_drafts (
    idempotency_key,agent_key,target_type,target_id,recipient_user_id,
    language,subject,body,context_summary,source_urls
  ) VALUES (
    p_idempotency_key,p_agent_key,p_target_type,p_target_id::uuid,p_recipient_user_id,
    p_language,btrim(p_subject),btrim(p_body),coalesce(p_context_summary,''),p_source_urls
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING * INTO v_draft;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted=0 THEN
    SELECT * INTO v_draft FROM public.agent_reply_drafts WHERE idempotency_key=p_idempotency_key;
    IF v_draft.agent_key IS DISTINCT FROM p_agent_key
       OR v_draft.target_type IS DISTINCT FROM p_target_type
       OR v_draft.target_id IS DISTINCT FROM p_target_id::uuid
       OR v_draft.recipient_user_id IS DISTINCT FROM p_recipient_user_id
       OR v_draft.language IS DISTINCT FROM p_language
       OR v_draft.subject IS DISTINCT FROM btrim(p_subject)
       OR v_draft.body IS DISTINCT FROM btrim(p_body)
       OR v_draft.context_summary IS DISTINCT FROM coalesce(p_context_summary,'')
       OR v_draft.source_urls IS DISTINCT FROM p_source_urls THEN
      RAISE EXCEPTION USING errcode='23505', message='Reply draft idempotency key reused with different content';
    END IF;
  ELSE
    INSERT INTO public.audit_events (
      event_type,actor_type,module,action,target_type,target_id,status,environment,metadata
    ) VALUES (
      'agent.reply_draft.created','agent','agent_operation_queue','draft_user_reply',
      p_target_type,p_target_id,'partial',
      coalesce(nullif(current_setting('app.environment',true),''),'unknown'),
      jsonb_build_object('draft_id',v_draft.id,'agent_key',p_agent_key,'language',p_language)
    );
  END IF;

  RETURN jsonb_build_object('draft_id',v_draft.id,'status',v_draft.status,'deduplicated',v_inserted=0);
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_agent_reply_draft(
  p_idempotency_key text,p_agent_key text,p_target_type text,p_target_id text,
  p_recipient_user_id uuid,p_language text,p_subject text,p_body text,
  p_context_summary text DEFAULT '',p_source_urls jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT private.create_agent_reply_draft(
    p_idempotency_key,p_agent_key,p_target_type,p_target_id,p_recipient_user_id,
    p_language,p_subject,p_body,p_context_summary,p_source_urls
  );
$function$;

CREATE OR REPLACE FUNCTION private.resolve_agent_reply_draft(
  p_draft_id uuid,p_decision text,p_reviewer_note text DEFAULT NULL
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
  IF v_actor IS NULL OR NOT public.is_staff() THEN
    RAISE EXCEPTION USING errcode='42501', message='Only active staff may review reply drafts';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approved_ready','rejected')
     OR length(coalesce(p_reviewer_note,'')) > 2000 THEN
    RAISE EXCEPTION USING errcode='22023', message='Invalid reply draft review decision';
  END IF;
  UPDATE public.agent_reply_drafts
  SET status=p_decision,reviewed_by=v_actor,reviewed_at=now(),
      reviewer_note=nullif(btrim(coalesce(p_reviewer_note,'')),''),
      updated_at=now()
  WHERE id=p_draft_id AND status='pending_review'
  RETURNING * INTO v_draft;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode='22023', message='Reply draft is not awaiting review';
  END IF;
  INSERT INTO public.audit_events (
    event_type,actor_id,actor_type,module,action,target_type,target_id,status,environment,metadata
  ) VALUES (
    'agent.reply_draft.reviewed',v_actor,'admin','forum_moderation',p_decision,
    v_draft.target_type,v_draft.target_id::text,'success',
    coalesce(nullif(current_setting('app.environment',true),''),'unknown'),
    jsonb_build_object('draft_id',v_draft.id,'recipient_user_id',v_draft.recipient_user_id)
  );
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_agent_reply_draft(
  p_draft_id uuid,p_decision text,p_reviewer_note text DEFAULT NULL
)
RETURNS boolean LANGUAGE sql SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT private.resolve_agent_reply_draft(p_draft_id,p_decision,p_reviewer_note);
$function$;

REVOKE ALL ON FUNCTION private.create_agent_reply_draft(text,text,text,text,uuid,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.create_agent_reply_draft(text,text,text,text,uuid,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.create_agent_reply_draft(text,text,text,text,uuid,text,text,text,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_agent_reply_draft(text,text,text,text,uuid,text,text,text,text,jsonb) TO service_role;

REVOKE ALL ON FUNCTION private.resolve_agent_reply_draft(uuid,text,text) FROM PUBLIC,anon,service_role;
REVOKE ALL ON FUNCTION public.resolve_agent_reply_draft(uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.resolve_agent_reply_draft(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_agent_reply_draft(uuid,text,text) TO authenticated;

INSERT INTO private.agent_operation_action_handlers
  (action,handler_version,enabled,requires_approval,description)
VALUES
  ('draft_user_reply','1',true,false,'Create a bounded forum reply draft for staff review; never send or publish')
ON CONFLICT (action) DO UPDATE
SET handler_version=EXCLUDED.handler_version,
    enabled=EXCLUDED.enabled,
    requires_approval=EXCLUDED.requires_approval,
    description=EXCLUDED.description,
    updated_at=now();
