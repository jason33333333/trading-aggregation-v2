create or replace function public.get_news_reaction_counts(p_news_item_ids uuid[])
returns table(news_item_id uuid, reaction_count bigint)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare
  requested_ids uuid[] := coalesce(p_news_item_ids, '{}'::uuid[]);
begin
  if cardinality(requested_ids) > 50 then
    raise exception 'At most 50 news item IDs may be requested'
      using errcode = '22023';
  end if;

  return query
  select r.news_item_id, count(*)::bigint
  from public.news_reactions r
  join public.news_items n on n.id = r.news_item_id
  where r.news_item_id = any(requested_ids)
    and n.status = 'approved'
  group by r.news_item_id;
end;
$function$;

revoke execute on function public.get_news_reaction_counts(uuid[]) from public;
grant execute on function public.get_news_reaction_counts(uuid[]) to anon, authenticated;
