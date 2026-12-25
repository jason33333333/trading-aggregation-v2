do $$
declare
  article_count integer;
  lesson_count integer;
  short_lesson_count integer;
begin
  select count(*) into article_count
  from public.academy_articles
  where published = true;

  select count(*) into lesson_count
  from public.academy_lessons l
  join public.academy_articles a on a.id = l.article_id
  where a.published = true and l.published = true;

  select count(*) into short_lesson_count
  from public.academy_lessons l
  join public.academy_articles a on a.id = l.article_id
  where a.published = true and l.published = true
    and length(trim(l.body_zh)) < 250;

  if article_count <> 6 or lesson_count <> 12 or short_lesson_count <> 0 then
    raise exception 'Academy migration fixture failed: articles %, lessons %, short Chinese lessons %',
      article_count, lesson_count, short_lesson_count;
  end if;
end $$;

-- Authenticated users need the table privileges used by the progress loader/upsert.
-- RLS must remain enabled and the owner predicate must remain in place.
do $$
begin
  if not has_table_privilege('authenticated', 'public.academy_progress', 'SELECT')
     or not has_table_privilege('authenticated', 'public.academy_progress', 'INSERT')
     or not has_table_privilege('authenticated', 'public.academy_progress', 'UPDATE') then
    raise exception 'academy_progress is missing authenticated SELECT/INSERT/UPDATE grants';
  end if;

  if has_table_privilege('anon', 'public.academy_progress', 'SELECT') then
    raise exception 'academy_progress must not grant anonymous SELECT';
  end if;

  if not exists (
    select 1 from pg_class
    where oid = 'public.academy_progress'::regclass and relrowsecurity
  ) then
    raise exception 'academy_progress RLS must remain enabled';
  end if;

  if not exists (
    select 1
    from pg_policy p
    where p.polrelid = 'public.academy_progress'::regclass
      and p.polname = 'progress_owner_all'
      and pg_get_expr(p.polqual, p.polrelid) like '%auth.uid%'
      and pg_get_expr(p.polwithcheck, p.polrelid) like '%auth.uid%'
  ) then
    raise exception 'academy_progress owner RLS policy is missing or weakened';
  end if;
end $$;
