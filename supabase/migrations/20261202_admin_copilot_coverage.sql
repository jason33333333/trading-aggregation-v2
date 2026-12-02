-- Expand the admin Copilot snapshot with honest totals and status coverage.
-- Additive replacement of the existing bounded read RPC; no business rows are changed.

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
      'total', (select count(*)::int from public.news_items),
      'statusCounts', coalesce((
        select jsonb_object_agg(coalesce(s.status, 'unknown'), s.total)
        from (
          select status::text as status, count(*)::int as total
          from public.news_items
          group by status
        ) s
      ), '{}'::jsonb),
      'sampleLimit', 20,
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
      'total', (select count(*)::int from public.forum_posts),
      'statusCounts', coalesce((
        select jsonb_object_agg(coalesce(s.status, 'unknown'), s.total)
        from (
          select status::text as status, count(*)::int as total
          from public.forum_posts
          group by status
        ) s
      ), '{}'::jsonb),
      'sampleLimit', 30,
      'records', coalesce((
        select jsonb_agg(to_jsonb(q)) from (
          select title, post_type, status, evidence_urls, created_at
          from public.forum_posts
          order by created_at desc
          limit 30
        ) q
      ), '[]'::jsonb),
      'readError', null
    ),
    'platforms', jsonb_build_object(
      'total', (select count(*)::int from public.platforms),
      'statusCounts', jsonb_build_object(
        'published', (select count(*)::int from public.platforms where published is true),
        'unpublished', (select count(*)::int from public.platforms where published is not true)
      ),
      'sampleLimit', 30,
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
      'total', (select count(*)::int from public.academy_articles),
      'statusCounts', jsonb_build_object(
        'published', (select count(*)::int from public.academy_articles where published is true),
        'unpublished', (select count(*)::int from public.academy_articles where published is not true)
      ),
      'sampleLimit', 30,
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

revoke all on function public.get_admin_copilot_snapshot() from public, anon;
grant execute on function public.get_admin_copilot_snapshot() to authenticated;

commit;
