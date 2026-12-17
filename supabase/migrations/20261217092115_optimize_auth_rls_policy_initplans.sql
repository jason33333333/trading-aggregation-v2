-- Evaluate auth.uid() once per statement instead of once per row in RLS policies.
-- This is a semantics-preserving query-plan optimization; policy roles and predicates
-- remain unchanged, including public visibility and staff-only checks.
do $migration$
declare
  policy_row record;
  roles_sql text;
  qual_sql text;
  check_sql text;
  using_clause text;
  check_clause text;
  updated_count integer := 0;
begin
  for policy_row in
    select *
    from pg_policies
    where schemaname = 'public'
      and (
        coalesce(qual, '') like '%auth.uid()%'
        or coalesce(with_check, '') like '%auth.uid()%'
      )
  loop
    select string_agg(
      case when role_name = 'public' then 'PUBLIC' else quote_ident(role_name) end,
      ', ' order by role_name
    )
    into roles_sql
    from unnest(policy_row.roles) as role_list(role_name);

    -- Normalize existing scalar-subquery calls before replacing direct calls,
    -- making the migration safe to re-run without nested SELECT wrappers.
    qual_sql := case
      when policy_row.qual is null then null
      else replace(
        replace(replace(policy_row.qual, '(select auth.uid())', '__AUTH_UID_SCALAR__'),
          'auth.uid()', '(select auth.uid())'),
        '__AUTH_UID_SCALAR__', '(select auth.uid())'
      )
    end;
    check_sql := case
      when policy_row.with_check is null then null
      else replace(
        replace(replace(policy_row.with_check, '(select auth.uid())', '__AUTH_UID_SCALAR__'),
          'auth.uid()', '(select auth.uid())'),
        '__AUTH_UID_SCALAR__', '(select auth.uid())'
      )
    end;

    using_clause := case when qual_sql is null then '' else ' USING (' || qual_sql || ')' end;
    check_clause := case when check_sql is null then '' else ' WITH CHECK (' || check_sql || ')' end;

    execute format('drop policy %I on %I.%I',
      policy_row.policyname, policy_row.schemaname, policy_row.tablename);
    execute format(
      'create policy %I on %I.%I as %s for %s to %s%s%s',
      policy_row.policyname, policy_row.schemaname, policy_row.tablename,
      policy_row.permissive, policy_row.cmd, roles_sql, using_clause, check_clause
    );
    updated_count := updated_count + 1;
  end loop;

  raise notice 'Optimized % RLS policies to evaluate auth.uid() once per statement', updated_count;
end
$migration$;
