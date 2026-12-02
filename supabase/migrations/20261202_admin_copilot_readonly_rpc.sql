-- Admin Copilot: bounded, privacy-minimized SECURITY DEFINER read RPCs.
-- These functions are callable only by authenticated active staff/admin users.
-- They expose fixed columns and bounded rows; no broad table grants or RLS changes.

begin;

create or replace function public.get_admin_copilot_snapshot()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  result jsonb;
begin
  if auth.uid() is null or not public.is_staff() then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'news', jsonb_build_object(
      'records', coalesce((
        select jsonb_agg(to_jsonb(q)) from (
          select title, summary, source_name_snapshot, canonical_url, status, fetched_at
          from public.news_items
          where status in ('pending', 'filtered', 'approved')
          order by fetched_at desc
          limit 20
        ) q
      ), '[]'::jsonb),
      'readError', null
    ),
    'forum', jsonb_build_object(
      'records', coalesce((
        select jsonb_agg(to_jsonb(q)) from (
          select title, post_type, status, evidence_urls, created_at
          from public.forum_posts
          where status = 'pending'
          order by created_at desc
          limit 20
        ) q
      ), '[]'::jsonb),
      'readError', null
    ),
    'platforms', jsonb_build_object(
      'records', coalesce((
        select jsonb_agg(to_jsonb(q)) from (
          select name, category, verification_status, published, website_url, source_urls, regulators
          from public.platforms
          order by name
          limit 30
        ) q
      ), '[]'::jsonb),
      'readError', null
    ),
    'academy', jsonb_build_object(
      'records', coalesce((
        select jsonb_agg(to_jsonb(q)) from (
          select title_zh, title_en, stage, published
          from public.academy_articles
          order by stage asc, sort_order asc
          limit 30
        ) q
      ), '[]'::jsonb),
      'readError', null
    )
  ) into result;

  return result;
end;
$$;

create or replace function public.get_admin_copilot_report_history()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  result jsonb;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id,
    'createdAt', q.created_at,
    'report', coalesce(q.details->>'report', ''),
    'scope', coalesce(q.details->>'scope', ''),
    'coverage', q.details->'coverage'
  ) order by q.created_at desc), '[]'::jsonb)
  into result
  from (
    select id, created_at, details
    from public.admin_audit_logs
    where action = 'ai_site_quality_review'
    order by created_at desc
    limit 10
  ) q;

  return result;
end;
$$;

create or replace function public.save_admin_copilot_report(
  p_report text,
  p_generated_at timestamptz,
  p_scope text,
  p_coverage jsonb,
  p_model text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if p_report is null or length(p_report) < 1 or length(p_report) > 12000 then
    raise exception 'invalid report length' using errcode = '22023';
  end if;

  insert into public.admin_audit_logs (
    actor_id, action, target_type, target_id, details
  ) values (
    auth.uid(),
    'ai_site_quality_review',
    'website_quality_report',
    p_generated_at::text,
    jsonb_build_object(
      'report', p_report,
      'scope', left(coalesce(p_scope, ''), 500),
      'coverage', coalesce(p_coverage, '{}'::jsonb),
      'generated_at', p_generated_at,
      'model', left(coalesce(p_model, ''), 120)
    )
  );

  return true;
end;
$$;

revoke all on function public.get_admin_copilot_snapshot() from public, anon;
revoke all on function public.get_admin_copilot_report_history() from public, anon;
revoke all on function public.save_admin_copilot_report(text, timestamptz, text, jsonb, text) from public, anon;

grant execute on function public.get_admin_copilot_snapshot() to authenticated;
grant execute on function public.get_admin_copilot_report_history() to authenticated;
grant execute on function public.save_admin_copilot_report(text, timestamptz, text, jsonb, text) to authenticated;

commit;
