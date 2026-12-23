do $$
declare
  v_definition text;
  v_security_definer boolean;
begin
  select pg_get_functiondef(
    'private.save_news_editorial_draft(uuid,jsonb,jsonb,text,jsonb,jsonb,boolean,text,text,text,jsonb)'::regprocedure
  ) into v_definition;

  select prosecdef into v_security_definer
  from pg_proc
  where oid = 'private.save_news_editorial_draft(uuid,jsonb,jsonb,text,jsonb,jsonb,boolean,text,text,text,jsonb)'::regprocedure;

  if position('v_news_status NOT IN (''pending'', ''filtered'', ''approved'')' in v_definition) = 0 then
    raise exception 'Approved status is not present in the editorial draft guard';
  end if;
  if position('v_news_status NOT IN (''pending'', ''filtered'')' in v_definition) > 0 then
    raise exception 'The old restricted status guard remains';
  end if;
  if not coalesce(v_security_definer, false) then
    raise exception 'SECURITY DEFINER was not preserved';
  end if;
end
$$;
