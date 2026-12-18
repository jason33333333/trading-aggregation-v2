-- Keep SECURITY DEFINER implementations outside the exposed public API schema.
-- Public RPC wrappers remain SECURITY INVOKER and delegate to tightly scoped private helpers.
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.get_news_reaction_counts(p_news_item_ids uuid[])
RETURNS TABLE(news_item_id uuid, reaction_count bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  requested_ids uuid[] := coalesce(p_news_item_ids, '{}'::uuid[]);
BEGIN
  IF cardinality(requested_ids) > 50 THEN
    RAISE EXCEPTION 'At most 50 news item IDs may be requested'
      USING errcode = '22023';
  END IF;

  RETURN QUERY
  SELECT r.news_item_id, count(*)::bigint
  FROM public.news_reactions r
  JOIN public.news_items n ON n.id = r.news_item_id
  WHERE r.news_item_id = ANY(requested_ids)
    AND n.status = 'approved'
  GROUP BY r.news_item_id;
END;
$function$;

CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND account_status = 'active'
  );
$function$;

CREATE OR REPLACE FUNCTION private.is_email_verified()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = auth.uid() AND email_confirmed_at IS NOT NULL
  );
$function$;

CREATE OR REPLACE FUNCTION private.is_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND role IN ('moderator','admin')
      AND account_status = 'active'
  );
$function$;

CREATE OR REPLACE FUNCTION private.save_news_editorial_draft(
  p_news_item_id uuid,
  p_zh jsonb,
  p_en jsonb,
  p_risk_level text,
  p_risk_reasons jsonb,
  p_verification_questions jsonb,
  p_must_human_review boolean,
  p_source_content_sha256 text,
  p_model_id text,
  p_prompt_version text,
  p_evidence jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_news_status text;
  v_fact_check_status text;
  v_revision_zh integer;
  v_revision_en integer;
  v_zh_id uuid;
  v_en_id uuid;
  v_evidence jsonb := CASE WHEN jsonb_typeof(p_evidence)='array' THEN p_evidence ELSE '[]'::jsonb END;
  v_notes jsonb;
BEGIN
  IF v_actor_id IS NULL OR NOT public.is_staff() THEN
    RAISE EXCEPTION USING errcode='42501', message='Only active staff may save editorial drafts';
  END IF;
  IF p_news_item_id IS NULL THEN
    RAISE EXCEPTION USING errcode='22023', message='news_item_id is required';
  END IF;
  IF p_risk_level IS NULL OR p_risk_level NOT IN ('low','medium','high') THEN
    RAISE EXCEPTION USING errcode='22023', message='risk_level is invalid';
  END IF;
  IF jsonb_typeof(p_zh) <> 'object' OR jsonb_typeof(p_en) <> 'object' THEN
    RAISE EXCEPTION USING errcode='22023', message='Chinese and English draft objects are required';
  END IF;
  IF length(btrim(coalesce(p_zh->>'headline',''))) NOT BETWEEN 1 AND 300
     OR length(btrim(coalesce(p_en->>'headline',''))) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION USING errcode='22023', message='Both language headlines must be 1-300 characters';
  END IF;
  IF length(coalesce(p_zh->>'body_markdown','')) > 30000
     OR length(coalesce(p_en->>'body_markdown','')) > 30000 THEN
    RAISE EXCEPTION USING errcode='22023', message='Editorial body exceeds 30000 characters';
  END IF;
  IF coalesce(p_source_content_sha256,'') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION USING errcode='22023', message='A valid SHA-256 source hash is required';
  END IF;

  SELECT status INTO v_news_status
  FROM public.news_items
  WHERE id=p_news_item_id
  FOR UPDATE;
  IF NOT FOUND OR v_news_status NOT IN ('pending','filtered') THEN
    RAISE EXCEPTION USING errcode='22023', message='Only pending or filtered news items can receive drafts';
  END IF;

  SELECT coalesce(max(revision),0)+1 INTO v_revision_zh
  FROM public.news_editorial_versions
  WHERE news_item_id=p_news_item_id AND language_code='zh';
  SELECT coalesce(max(revision),0)+1 INTO v_revision_en
  FROM public.news_editorial_versions
  WHERE news_item_id=p_news_item_id AND language_code='en';

  v_fact_check_status := CASE
    WHEN p_risk_level='high' OR coalesce(p_must_human_review,true) THEN 'needs_human_review'
    ELSE 'pending'
  END;
  v_notes := jsonb_build_array(
    jsonb_build_object('kind','risk_reasons','items',CASE WHEN jsonb_typeof(p_risk_reasons)='array' THEN p_risk_reasons ELSE '[]'::jsonb END),
    jsonb_build_object('kind','verification_questions','items',CASE WHEN jsonb_typeof(p_verification_questions)='array' THEN p_verification_questions ELSE '[]'::jsonb END),
    jsonb_build_object('kind','human_review_required','value',true),
    jsonb_build_object('kind','editorial_boundary','text','AI draft is based only on the captured source title and summary. It is not independent fact verification and must not be auto-published.')
  );

  INSERT INTO public.news_editorial_versions (
    news_item_id,language_code,revision,headline,dek,body_markdown,seo_title,seo_description,
    editorial_status,fact_check_status,risk_level,evidence,editorial_notes,
    source_content_sha256,model_id,prompt_version
  ) VALUES (
    p_news_item_id,'zh',v_revision_zh,
    btrim(p_zh->>'headline'),left(coalesce(p_zh->>'dek',''),600),coalesce(p_zh->>'body_markdown',''),
    left(coalesce(p_zh->>'seo_title',''),300),left(coalesce(p_zh->>'seo_description',''),600),
    'draft',v_fact_check_status,p_risk_level,v_evidence,v_notes,
    p_source_content_sha256,left(coalesce(p_model_id,''),120),left(coalesce(p_prompt_version,''),80)
  ) RETURNING id INTO v_zh_id;

  INSERT INTO public.news_editorial_versions (
    news_item_id,language_code,revision,headline,dek,body_markdown,seo_title,seo_description,
    editorial_status,fact_check_status,risk_level,evidence,editorial_notes,
    source_content_sha256,model_id,prompt_version
  ) VALUES (
    p_news_item_id,'en',v_revision_en,
    btrim(p_en->>'headline'),left(coalesce(p_en->>'dek',''),600),coalesce(p_en->>'body_markdown',''),
    left(coalesce(p_en->>'seo_title',''),300),left(coalesce(p_en->>'seo_description',''),600),
    'draft',v_fact_check_status,p_risk_level,v_evidence,v_notes,
    p_source_content_sha256,left(coalesce(p_model_id,''),120),left(coalesce(p_prompt_version,''),80)
  ) RETURNING id INTO v_en_id;

  RETURN jsonb_build_object(
    'news_item_id',p_news_item_id,
    'fact_check_status',v_fact_check_status,
    'risk_level',p_risk_level,
    'zh',jsonb_build_object('id',v_zh_id,'revision',v_revision_zh),
    'en',jsonb_build_object('id',v_en_id,'revision',v_revision_en)
  );
END;
$function$;

-- Only the API-facing wrappers remain in the exposed public schema.
CREATE OR REPLACE FUNCTION public.get_news_reaction_counts(p_news_item_ids uuid[])
RETURNS TABLE(news_item_id uuid, reaction_count bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
  SELECT * FROM private.get_news_reaction_counts(p_news_item_ids);
$function$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
  SELECT private.is_admin();
$function$;

CREATE OR REPLACE FUNCTION public.is_email_verified()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
  SELECT private.is_email_verified();
$function$;

CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
  SELECT private.is_staff();
$function$;

CREATE OR REPLACE FUNCTION public.save_news_editorial_draft(
  p_news_item_id uuid,
  p_zh jsonb,
  p_en jsonb,
  p_risk_level text,
  p_risk_reasons jsonb,
  p_verification_questions jsonb,
  p_must_human_review boolean,
  p_source_content_sha256 text,
  p_model_id text,
  p_prompt_version text,
  p_evidence jsonb
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
  SELECT private.save_news_editorial_draft(
    p_news_item_id, p_zh, p_en, p_risk_level, p_risk_reasons,
    p_verification_questions, p_must_human_review, p_source_content_sha256,
    p_model_id, p_prompt_version, p_evidence
  );
$function$;

-- Private implementations are callable only through the public wrappers.
REVOKE ALL ON FUNCTION private.get_news_reaction_counts(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.is_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.is_email_verified() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.is_staff() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.save_news_editorial_draft(uuid,jsonb,jsonb,text,jsonb,jsonb,boolean,text,text,text,jsonb) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION private.get_news_reaction_counts(uuid[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_email_verified() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_staff() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.save_news_editorial_draft(uuid,jsonb,jsonb,text,jsonb,jsonb,boolean,text,text,text,jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_news_reaction_counts(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_email_verified() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_staff() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_news_editorial_draft(uuid,jsonb,jsonb,text,jsonb,jsonb,boolean,text,text,text,jsonb) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.get_news_reaction_counts(uuid[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_email_verified() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_staff() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_news_editorial_draft(uuid,jsonb,jsonb,text,jsonb,jsonb,boolean,text,text,text,jsonb) TO authenticated, service_role;
