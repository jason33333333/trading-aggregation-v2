-- Expand the Admin Copilot snapshot to report table totals and status distributions.
-- Read-only, bounded samples only. No business rows are inserted, updated, or deleted.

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
      'totalCount', (select count(*) from public.news_items),
      'statusCounts', coalesce((
        select jsonb_object_agg(status_key, row_count)
        from (
          select coalesce(status::text, 'unknown') as status_key, count(*) as row_count
          from public.news_items
          group by status
        ) counts
      ), '{}'::jsonb),
      'records', coalesce((
        select jsonb_agg(to_jsonb(q)) from (
          select title, summary, source_name_snapshot, canonical_url, status, fetched_at
          from public.news_items
          order by fetched_at desc
          limit 20
        ) q
      ), '[]'::jsonb),
      'readError', null
    ),
    'forum', jsonb_build_object(
      'totalCount', (select count(*) from public.forum_posts),
      'statusCounts', coalesce((
        select jsonb_object_agg(status_key, row_count)
        from (
          select coalesce(status::text, 'unknown') as status_key, count(*) as row_count
          from public.forum_posts
          group by status
        ) counts
      ), '{}'::jsonb),
      'records', coalesce((
        select jsonb_agg(to_jsonb(q)) from (
          select title, post_type, status, evidence_urls, created_at
          from public.forum_posts
          order by created_at desc
          limit 20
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
        )
        from public.platforms
      ), '{}'::jsonb),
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
      'totalCount', (select count(*) from public.academy_articles),
      'statusCounts', coalesce((
        select jsonb_build_object(
          'published', count(*) filter (where published is true),
          'unpublished', count(*) filter (where published is not true)
        )
        from public.academy_articles
      ), '{}'::jsonb),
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
