begin;

-- Keep member identity private: public clients receive aggregate counts only.
drop policy if exists news_reactions_public_count on public.news_reactions;
drop policy if exists news_reactions_owner_select on public.news_reactions;
create policy news_reactions_owner_select on public.news_reactions
  for select to authenticated using (user_id = auth.uid());

revoke select on public.news_reactions from anon;
grant select on public.news_reactions to authenticated;

create or replace function public.get_news_reaction_counts(p_news_item_ids uuid[])
returns table(news_item_id uuid, reaction_count bigint)
language sql
stable
security definer
set search_path = public
as $$
  select r.news_item_id, count(*)::bigint
  from public.news_reactions r
  where r.news_item_id = any(coalesce(p_news_item_ids, '{}'::uuid[]))
  group by r.news_item_id;
$$;

revoke all on function public.get_news_reaction_counts(uuid[]) from public;
grant execute on function public.get_news_reaction_counts(uuid[]) to anon, authenticated;

commit;
