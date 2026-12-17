-- Keep SECURITY DEFINER only for narrow RLS helper functions.
-- Admin RPCs run as the caller so their table grants and RLS policies are enforced.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path to pg_catalog, public
as $function$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and account_status = 'active'
  );
$function$;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path to pg_catalog, public
as $function$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role in ('moderator','admin')
      and account_status = 'active'
  );
$function$;

create or replace function public.is_email_verified()
returns boolean
language sql
stable
security definer
set search_path to pg_catalog, public, auth
as $function$
  select exists (
    select 1 from auth.users
    where id = auth.uid() and email_confirmed_at is not null
  );
$function$;

create or replace function public.get_admin_copilot_report_history()
returns jsonb language plpgsql security invoker
set search_path to pg_catalog, public
as $function$
declare result jsonb;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id, 'createdAt', q.created_at,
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
$function$;

create or replace function public.get_admin_copilot_snapshot()
returns jsonb language plpgsql security invoker
set search_path to pg_catalog, public
as $function$
declare result jsonb;
begin
  if auth.uid() is null or not public.is_staff() then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'news', jsonb_build_object(
      'totalCount', (select count(*) from public.news_items),
      'statusCounts', coalesce((
        select jsonb_object_agg(status_key, row_count) from (
          select coalesce(status::text, 'unknown') status_key, count(*) row_count
          from public.news_items group by status
        ) counts
      ), '{}'::jsonb),
      'records', coalesce((
        select jsonb_agg(to_jsonb(q)) from (
          select title, summary, source_name_snapshot, canonical_url, status, fetched_at
          from public.news_items order by fetched_at desc limit 20
        ) q
      ), '[]'::jsonb),
      'readError', null
    ),
    'forum', jsonb_build_object(
      'totalCount', (select count(*) from public.forum_posts),
      'statusCounts', coalesce((
        select jsonb_object_agg(status_key, row_count) from (
          select coalesce(status::text, 'unknown') status_key, count(*) row_count
          from public.forum_posts group by status
        ) counts
      ), '{}'::jsonb),
      'records', coalesce((
        select jsonb_agg(to_jsonb(q)) from (
          select title, post_type, status, evidence_urls, created_at
          from public.forum_posts order by created_at desc limit 20
        ) q
      ), '[]'::jsonb),
      'readError', null
    ),
    'platforms', jsonb_build_object(
      'totalCount', (select count(*) from public.platforms),
      'statusCounts', coalesce((
        select jsonb_build_object(
          'published', count(*) filter (where published is true),
          'unpublished', count(*) filter (where published is not true)
        ) from public.platforms
      ), '{}'::jsonb),
      'records', coalesce((
        select jsonb_agg(to_jsonb(q)) from (
          select name, category, verification_status, published, website_url, source_urls, regulators
          from public.platforms order by name limit 30
        ) q
      ), '[]'::jsonb),
      'readError', null
    ),
    'academy', jsonb_build_object(
      'totalCount', (select count(*) from public.academy_articles),
      'statusCounts', coalesce((
        select jsonb_build_object(
          'published', count(*) filter (where published is true),
          'unpublished', count(*) filter (where published is not true)
        ) from public.academy_articles
      ), '{}'::jsonb),
      'records', coalesce((
        select jsonb_agg(to_jsonb(q)) from (
          select title_zh, title_en, stage, published
          from public.academy_articles order by stage asc, sort_order asc limit 30
        ) q
      ), '[]'::jsonb),
      'readError', null
    )
  ) into result;
  return result;
end;
$function$;

create or replace function public.save_admin_copilot_report(
  p_report text, p_generated_at timestamp with time zone,
  p_scope text, p_coverage jsonb, p_model text
)
returns boolean language plpgsql security invoker
set search_path to pg_catalog, public
as $function$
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
    auth.uid(), 'ai_site_quality_review', 'website_quality_report',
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
$function$;

drop policy if exists news_items_staff_update on public.news_items;
create policy news_items_staff_update on public.news_items
for update to authenticated
using (public.is_staff() and status in ('pending','filtered'))
with check (public.is_staff() and status in ('approved','rejected','hidden'));
grant update (status) on table public.news_items to authenticated;

create or replace function public.moderate_news_item(
  p_news_item_id uuid, p_decision text, p_reason text default ''
)
returns boolean language plpgsql security invoker
set search_path to pg_catalog, public, auth
as $function$
declare
  v_actor uuid := auth.uid();
  v_action text;
begin
  if v_actor is null or not public.is_staff() then
    raise exception 'staff permission required' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approved','rejected','hidden') then
    raise exception 'invalid moderation decision' using errcode = '22023';
  end if;
  v_action := case p_decision
    when 'approved' then 'approve'
    when 'rejected' then 'reject'
    else 'hide'
  end;
  update public.news_items set status = p_decision
  where id = p_news_item_id and status in ('pending','filtered');
  if not found then return false; end if;
  insert into public.moderation_actions(
    moderator_id, target_type, target_id, action, reason
  ) values (
    v_actor, 'news', p_news_item_id::text, v_action, left(coalesce(p_reason,''),2000)
  );
  return true;
end;
$function$;
