-- Link reviewed regulatory candidates to a non-public draft platform record.
ALTER TABLE public.platform_regulatory_discovery_candidates
  ADD COLUMN IF NOT EXISTS linked_platform_id uuid
  REFERENCES public.platforms(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS platform_regulatory_discovery_candidates_linked_platform_idx
  ON public.platform_regulatory_discovery_candidates(linked_platform_id)
  WHERE linked_platform_id IS NOT NULL;

CREATE OR REPLACE FUNCTION private.create_platform_draft_from_regulatory_candidate(p_candidate_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_candidate public.platform_regulatory_discovery_candidates%ROWTYPE;
  v_platform_id uuid;
  v_existing_platform_id uuid;
  v_slug_base text;
  v_slug text;
  v_name text;
BEGIN
  IF v_actor_id IS NULL OR NOT public.is_staff() THEN
    RAISE EXCEPTION USING errcode='42501', message='Only active staff may create platform drafts from regulatory candidates';
  END IF;

  SELECT * INTO v_candidate
  FROM public.platform_regulatory_discovery_candidates
  WHERE id=p_candidate_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode='P0002', message='Regulatory discovery candidate was not found';
  END IF;

  IF v_candidate.linked_platform_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'created',false,
      'candidate_id',v_candidate.id,
      'platform_id',v_candidate.linked_platform_id,
      'message','Candidate is already linked to a draft platform'
    );
  END IF;

  IF v_candidate.candidate_status NOT IN ('pending_review','accepted') THEN
    RAISE EXCEPTION USING errcode='22023', message='Only pending or accepted candidates can create a draft platform';
  END IF;

  IF coalesce(v_candidate.source_url,'') !~ '^https://' THEN
    RAISE EXCEPTION USING errcode='22023', message='Candidate must have an HTTPS official source URL';
  END IF;

  IF nullif(btrim(v_candidate.registration_number),'') IS NOT NULL THEN
    SELECT r.platform_id INTO v_existing_platform_id
    FROM public.platform_regulatory_records r
    WHERE lower(btrim(r.entity_name)) = lower(btrim(coalesce(v_candidate.legal_entity_name,v_candidate.candidate_name)))
      AND lower(btrim(r.jurisdiction)) = lower(btrim(v_candidate.jurisdiction))
      AND btrim(r.registration_number) = btrim(v_candidate.registration_number)
    ORDER BY r.created_at DESC
    LIMIT 1;
    IF v_existing_platform_id IS NOT NULL THEN
      UPDATE public.platform_regulatory_discovery_candidates
      SET candidate_status='accepted',linked_platform_id=v_existing_platform_id,updated_at=now()
      WHERE id=v_candidate.id;
      RETURN jsonb_build_object(
        'created',false,'linked_existing',true,
        'candidate_id',v_candidate.id,'platform_id',v_existing_platform_id,
        'candidate_status','accepted'
      );
    END IF;
  END IF;

  v_name := left(coalesce(nullif(btrim(v_candidate.platform_name),''),nullif(btrim(v_candidate.legal_entity_name),''),v_candidate.candidate_name),240);
  v_slug_base := trim(both '-' from regexp_replace(lower(v_name),'[^a-z0-9]+','-','g'));
  IF v_slug_base = '' THEN
    v_slug_base := 'licensed-entity';
  END IF;
  v_slug := left(v_slug_base,72) || '-' || left(replace(v_candidate.id::text,'-',''),8);

  INSERT INTO public.platforms (
    name,name_en,slug,category,region,website_url,
    description_zh,description_en,verification_status,published,
    legal_entities,regulators,created_by,updated_by
  ) VALUES (
    v_name,NULL,v_slug,'other',left(v_candidate.jurisdiction,120),NULL,
    '此档案由官方监管登记候选创建，目前尚未确认其是否为面向客户的交易平台。牌照状态、具体许可活动、官方网站和品牌关系仍需人工核验。该档案尚未公开。',
    'Draft created from an official regulator discovery candidate. It is not yet confirmed as a customer-facing trading platform. Licence status, exact permissions, official website, and brand relationship require human verification. This draft is not public.',
    'under_review',false,
    jsonb_build_array(jsonb_build_object(
      'legal_name',coalesce(v_candidate.legal_entity_name,v_candidate.candidate_name),
      'registration_number',coalesce(v_candidate.registration_number,''),
      'jurisdiction',v_candidate.jurisdiction
    )),
    jsonb_build_array(jsonb_build_object(
      'regulator',v_candidate.regulator_name,
      'source_key',v_candidate.source_key,
      'source_url',v_candidate.source_url
    )),
    v_actor_id,v_actor_id
  )
  RETURNING id INTO v_platform_id;

  INSERT INTO public.platform_regulatory_records (
    platform_id,entity_name,jurisdiction,regulator_name,registration_number,
    register_url,authorization_scope,record_status,verification_status,
    source_checked_at,notes,created_by
  ) VALUES (
    v_platform_id,
    left(coalesce(v_candidate.legal_entity_name,v_candidate.candidate_name),240),
    left(v_candidate.jurisdiction,120),
    left(v_candidate.regulator_name,200),
    left(coalesce(v_candidate.registration_number,''),160),
    v_candidate.source_url,
    left(coalesce(v_candidate.permitted_activities,''),2000),
    'unknown','unverified',
    v_candidate.last_seen_at,
    left('Created from regulator discovery candidate; source evidence is not yet individually re-checked. Manual verification required. '||coalesce(v_candidate.evidence_quote,''),2000),
    v_actor_id
  );

  UPDATE public.platform_regulatory_discovery_candidates
  SET candidate_status='accepted',
      linked_platform_id=v_platform_id,
      updated_at=now()
  WHERE id=v_candidate.id;

  RETURN jsonb_build_object(
    'created',true,
    'candidate_id',v_candidate.id,
    'platform_id',v_platform_id,
    'slug',v_slug,
    'candidate_status','accepted',
    'published',false,
    'verification_status','under_review'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_platform_draft_from_regulatory_candidate(p_candidate_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
  SELECT private.create_platform_draft_from_regulatory_candidate(p_candidate_id);
$function$;

REVOKE ALL ON FUNCTION private.create_platform_draft_from_regulatory_candidate(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.create_platform_draft_from_regulatory_candidate(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_platform_draft_from_regulatory_candidate(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_platform_draft_from_regulatory_candidate(uuid) TO authenticated, service_role;
