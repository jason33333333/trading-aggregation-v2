-- Fix the moderation action target type: moderation_actions.target_id is UUID.
-- Keep the RPC as SECURITY INVOKER so staff permissions remain enforced by RLS.
create or replace function public.moderate_news_item(
  p_news_item_id uuid,
  p_decision text,
  p_reason text default ''
)
returns boolean
language plpgsql
security invoker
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

  update public.news_items
    set status = p_decision
    where id = p_news_item_id
      and status in ('pending','filtered');
  if not found then
    return false;
  end if;

  insert into public.moderation_actions(
    moderator_id, target_type, target_id, action, reason
  ) values (
    v_actor, 'news', p_news_item_id, v_action, left(coalesce(p_reason,''),2000)
  );
  return true;
end;
$function$;
