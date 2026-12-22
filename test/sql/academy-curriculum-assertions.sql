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
