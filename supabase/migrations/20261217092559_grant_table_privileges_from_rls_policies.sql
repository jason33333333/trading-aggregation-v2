-- Remove unnecessary table-level powers from API roles, then grant only
-- the SQL operations that are explicitly represented by their RLS policies.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

do $grant_policy_privileges$
declare
  policy_group record;
  privileges_sql text;
begin
  for policy_group in
    select p.tablename, role_name, array_agg(distinct p.cmd) as commands
    from pg_policies p
    cross join lateral unnest(p.roles) as role_list(role_name)
    where p.schemaname = 'public'
      and role_name in ('anon', 'authenticated')
    group by p.tablename, role_name
  loop
    if 'ALL' = any(policy_group.commands) then
      privileges_sql := 'SELECT, INSERT, UPDATE, DELETE';
    else
      select string_agg(mapped.privilege_name, ', ' order by mapped.sort_order)
      into privileges_sql
      from (
        select distinct
          case command_name
            when 'SELECT' then 'SELECT'
            when 'INSERT' then 'INSERT'
            when 'UPDATE' then 'UPDATE'
            when 'DELETE' then 'DELETE'
          end as privilege_name,
          case command_name
            when 'SELECT' then 1
            when 'INSERT' then 2
            when 'UPDATE' then 3
            when 'DELETE' then 4
          end as sort_order
        from unnest(policy_group.commands) as command_list(command_name)
        where command_name in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
      ) mapped;
    end if;

    if privileges_sql is not null then
      execute format('GRANT %s ON TABLE public.%I TO %I',
        privileges_sql, policy_group.tablename, policy_group.role_name);
    end if;
  end loop;
end
$grant_policy_privileges$;
