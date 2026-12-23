-- Allow active staff to save bilingual editorial drafts for already-approved news.
-- Preserve the existing SECURITY DEFINER implementation and change only its status guard.
begin;

do $$
declare
  v_definition text;
  v_old_guard text := 'v_news_status NOT IN (''pending'', ''filtered'')';
  v_new_guard text := 'v_news_status NOT IN (''pending'', ''filtered'', ''approved'')';
begin
  select pg_get_functiondef(
    'private.save_news_editorial_draft(uuid,jsonb,jsonb,text,jsonb,jsonb,boolean,text,text,text,jsonb)'::regprocedure
  ) into v_definition;

  if position(v_new_guard in v_definition) > 0 then
    return;
  end if;

  if position(v_old_guard in v_definition) = 0 then
    raise exception 'Expected news editorial draft status guard was not found; refusing to rewrite function';
  end if;

  v_definition := replace(v_definition, v_old_guard, v_new_guard);
  v_definition := replace(
    v_definition,
    'Only pending or filtered news items can receive drafts',
    'Only pending, filtered or approved news items can receive drafts'
  );

  execute v_definition;
end
$$;

commit;
