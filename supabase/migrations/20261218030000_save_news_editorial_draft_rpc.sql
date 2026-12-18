-- Staff-only RPC for creating immutable bilingual editorial draft revisions.
-- The browser role cannot insert directly into editorial tables; this SECURITY DEFINER
-- function re-checks staff status and writes two draft rows in one transaction.

create or replace function public.save_news_editorial_draft(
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
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_actor_id uuid := auth.uid();
  v_news_status text;
  v_fact_check_status text;
  v_revision_zh integer;
  v_revision_en integer;
  v_zh_id uuid;
  v_en_id uuid;
  v_evidence jsonb := case when jsonb_typeof(p_evidence)='array' then p_evidence else '[]'::jsonb end;
  v_notes jsonb;
begin
  if v_actor_id is null or not public.is_staff() then
    raise exception using errcode='42501', message='Only active staff may save editorial drafts';
  end if;
  if p_news_item_id is null then
    raise exception using errcode='22023', message='news_item_id is required';
  end if;
  if p_risk_level is null or p_risk_level not in ('low','medium','high') then
    raise exception using errcode='22023', message='risk_level is invalid';
  end if;
  if jsonb_typeof(p_zh) <> 'object' or jsonb_typeof(p_en) <> 'object' then
    raise exception using errcode='22023', message='Chinese and English draft objects are required';
  end if;
  if length(btrim(coalesce(p_zh->>'headline',''))) not between 1 and 300
     or length(btrim(coalesce(p_en->>'headline',''))) not between 1 and 300 then
    raise exception using errcode='22023', message='Both language headlines must be 1-300 characters';
  end if;
  if length(coalesce(p_zh->>'body_markdown','')) > 30000
     or length(coalesce(p_en->>'body_markdown','')) > 30000 then
    raise exception using errcode='22023', message='Editorial body exceeds 30000 characters';
  end if;
  if coalesce(p_source_content_sha256,'') !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023', message='A valid SHA-256 source hash is required';
  end if;

  select status into v_news_status
  from public.news_items
  where id=p_news_item_id
  for update;
  if not found or v_news_status not in ('pending','filtered') then
    raise exception using errcode='22023', message='Only pending or filtered news items can receive drafts';
  end if;

  select coalesce(max(revision),0)+1 into v_revision_zh
  from public.news_editorial_versions
  where news_item_id=p_news_item_id and language_code='zh';
  select coalesce(max(revision),0)+1 into v_revision_en
  from public.news_editorial_versions
  where news_item_id=p_news_item_id and language_code='en';

  v_fact_check_status := case
    when p_risk_level='high' or coalesce(p_must_human_review,true) then 'needs_human_review'
    else 'pending'
  end;
  v_notes := jsonb_build_array(
    jsonb_build_object('kind','risk_reasons','items',case when jsonb_typeof(p_risk_reasons)='array' then p_risk_reasons else '[]'::jsonb end),
    jsonb_build_object('kind','verification_questions','items',case when jsonb_typeof(p_verification_questions)='array' then p_verification_questions else '[]'::jsonb end),
    jsonb_build_object('kind','human_review_required','value',true),
    jsonb_build_object('kind','editorial_boundary','text','AI draft is based only on the captured source title and summary. It is not independent fact verification and must not be auto-published.')
  );

  insert into public.news_editorial_versions (
    news_item_id,language_code,revision,headline,dek,body_markdown,seo_title,seo_description,
    editorial_status,fact_check_status,risk_level,evidence,editorial_notes,
    source_content_sha256,model_id,prompt_version
  ) values (
    p_news_item_id,'zh',v_revision_zh,
    btrim(p_zh->>'headline'),left(coalesce(p_zh->>'dek',''),600),coalesce(p_zh->>'body_markdown',''),
    left(coalesce(p_zh->>'seo_title',''),300),left(coalesce(p_zh->>'seo_description',''),600),
    'draft',v_fact_check_status,p_risk_level,v_evidence,v_notes,
    p_source_content_sha256,left(coalesce(p_model_id,''),120),left(coalesce(p_prompt_version,''),80)
  ) returning id into v_zh_id;

  insert into public.news_editorial_versions (
    news_item_id,language_code,revision,headline,dek,body_markdown,seo_title,seo_description,
    editorial_status,fact_check_status,risk_level,evidence,editorial_notes,
    source_content_sha256,model_id,prompt_version
  ) values (
    p_news_item_id,'en',v_revision_en,
    btrim(p_en->>'headline'),left(coalesce(p_en->>'dek',''),600),coalesce(p_en->>'body_markdown',''),
    left(coalesce(p_en->>'seo_title',''),300),left(coalesce(p_en->>'seo_description',''),600),
    'draft',v_fact_check_status,p_risk_level,v_evidence,v_notes,
    p_source_content_sha256,left(coalesce(p_model_id,''),120),left(coalesce(p_prompt_version,''),80)
  ) returning id into v_en_id;

  return jsonb_build_object(
    'news_item_id',p_news_item_id,
    'fact_check_status',v_fact_check_status,
    'risk_level',p_risk_level,
    'zh',jsonb_build_object('id',v_zh_id,'revision',v_revision_zh),
    'en',jsonb_build_object('id',v_en_id,'revision',v_revision_en)
  );
end;
$function$;

alter function public.save_news_editorial_draft(uuid,jsonb,jsonb,text,jsonb,jsonb,boolean,text,text,text,jsonb) owner to postgres;
revoke all on function public.save_news_editorial_draft(uuid,jsonb,jsonb,text,jsonb,jsonb,boolean,text,text,text,jsonb) from public, anon;
grant execute on function public.save_news_editorial_draft(uuid,jsonb,jsonb,text,jsonb,jsonb,boolean,text,text,text,jsonb) to authenticated;
