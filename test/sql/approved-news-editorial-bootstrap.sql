create schema if not exists private;
create table public.news_items (
  id uuid primary key,
  status text not null
);

create or replace function private.save_news_editorial_draft(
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
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $function$
declare
  v_news_status text;
begin
  select status into v_news_status
  from public.news_items
  where id = p_news_item_id
  for update;

  if not found or v_news_status not in ('pending', 'filtered') then
    raise exception 'Only pending or filtered news items can receive drafts';
  end if;

  return '{}'::jsonb;
end;
$function$;
