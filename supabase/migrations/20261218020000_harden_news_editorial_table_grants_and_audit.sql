-- Explicitly scope privileges for the AI news editorial tables.
-- Default public-schema privileges include TRUNCATE/TRIGGER/REFERENCES; revoke them.
-- Browser roles receive read-only access protected by the tables' RLS policies.
-- Service role receives only the operations required by the server-side editorial worker.

begin;
revoke all on table
  public.news_editorial_versions,
  public.news_publication_events,
  public.news_source_discovery_candidates
from anon, authenticated, service_role;

grant select on table public.news_editorial_versions to anon, authenticated;
grant select on table public.news_publication_events, public.news_source_discovery_candidates to authenticated;
grant select, insert, update on table public.news_editorial_versions, public.news_source_discovery_candidates to service_role;
grant select, insert on table public.news_publication_events to service_role;

alter table public.news_source_discovery_candidates
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname='audit_content_mutation'
      and tgrelid='public.news_editorial_versions'::regclass
      and not tgisinternal
  ) then
    create trigger audit_content_mutation
      after insert or update or delete on public.news_editorial_versions
      for each row execute function audit_private.capture_content_mutation_audit();
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgname='audit_content_mutation'
      and tgrelid='public.news_publication_events'::regclass
      and not tgisinternal
  ) then
    create trigger audit_content_mutation
      after insert or update or delete on public.news_publication_events
      for each row execute function audit_private.capture_content_mutation_audit();
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgname='audit_content_mutation'
      and tgrelid='public.news_source_discovery_candidates'::regclass
      and not tgisinternal
  ) then
    create trigger audit_content_mutation
      after insert or update or delete on public.news_source_discovery_candidates
      for each row execute function audit_private.capture_content_mutation_audit();
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgname='news_editorial_versions_set_updated_at'
      and tgrelid='public.news_editorial_versions'::regclass
      and not tgisinternal
  ) then
    create trigger news_editorial_versions_set_updated_at
      before update on public.news_editorial_versions
      for each row execute function public.set_updated_at();
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgname='news_source_candidates_set_updated_at'
      and tgrelid='public.news_source_discovery_candidates'::regclass
      and not tgisinternal
  ) then
    create trigger news_source_candidates_set_updated_at
      before update on public.news_source_discovery_candidates
      for each row execute function public.set_updated_at();
  end if;
end $$;
commit;
