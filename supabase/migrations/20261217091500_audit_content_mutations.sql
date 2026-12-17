create schema if not exists audit_private;\nrevoke all on schema audit_private from public, anon, authenticated;\ngrant usage on schema audit_private to authenticated, service_role;\ngrant insert on public.audit_events to service_role;\n\ncreate or replace function audit_private.capture_content_mutation_audit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_actor_id uuid := auth.uid();
  v_actor_type text;
  v_row jsonb;
  v_target_id text;
  v_action text := lower(TG_OP);
begin
  if TG_OP = 'DELETE' then
    v_row := to_jsonb(OLD);
  else
    v_row := to_jsonb(NEW);
  end if;

  v_target_id := coalesce(v_row ->> 'id', v_row ->> 'slug', v_row ->> 'platform_id');

  if v_actor_id is not null then
    select p.role into v_actor_type
    from public.profiles p
    where p.id = v_actor_id;
    if v_actor_type not in ('admin', 'moderator') then
      v_actor_type := 'user';
    end if;
  elsif current_setting('request.jwt.claim.role', true) = 'service_role' then
    v_actor_type := 'service';
  else
    v_actor_type := 'system';
  end if;

  insert into public.audit_events (
    event_type, actor_id, actor_type, module, action,
    target_type, target_id, status, correlation_id,
    environment, metadata
  ) values (
    'content.change', v_actor_id, v_actor_type, TG_TABLE_NAME, v_action,
    TG_TABLE_NAME, v_target_id, 'success', txid_current()::text,
    'production', '{}'::jsonb
  );

  if TG_OP = 'DELETE' then
    return OLD;
  end if;
  return NEW;
end;
$$;

revoke all on function audit_private.capture_content_mutation_audit() from public, anon, authenticated;\ngrant execute on function audit_private.capture_content_mutation_audit() to authenticated, service_role;

do $$
declare
  table_name text;
  audited_tables text[] := array[
    'platforms',
    'platform_evidence',
    'platform_observations',
    'platform_reviews',
    'platform_regulatory_records',
    'platform_ranking_metrics',
    'platform_downloads',
    'platform_regulatory_sources',
    'information_sources',
    'forum_posts',
    'forum_comments',
    'content_reports',
    'moderation_actions',
    'academy_articles',
    'academy_lessons',
    'news_items',
    'news_comments',
    'news_reactions'
  ];
begin
  foreach table_name in array audited_tables loop
    if to_regclass('public.' || table_name) is not null then
      execute format('drop trigger if exists audit_content_mutation on public.%I', table_name);
      execute format(
        'create trigger audit_content_mutation after insert or update or delete on public.%I for each row execute function audit_private.capture_content_mutation_audit()',
        table_name
      );
    end if;
  end loop;
end;
$$;

comment on function audit_private.capture_content_mutation_audit() is
  'Writes minimal, content-free audit events for approved business content/configuration tables. Does not copy row contents or user-submitted text.';
