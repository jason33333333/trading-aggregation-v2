-- Trading Aggregation V2: incremental news-ingestion schema (DRAFT)
-- Review before production use. This file has NOT been executed against Supabase.
-- Safe scope: creates the new ingestion tables and incrementally hardens their columns/policies.
-- Does not alter or delete forum, profile, platform, academy, or moderation records.
-- Sources default to disabled except the individually verified SEC feed seeded below.
-- The Cloudflare collector and auto-publish feature flags default to false.

begin;

create table if not exists public.information_sources (
  id uuid primary key default gen_random_uuid(),
  source_key text not null unique,
  name text not null,
  name_en text,
  source_type text not null check (source_type in ('regulator','exchange','news_provider','education','other')),
  country_code text,
  website_url text not null,
  feed_url text,
  collection_method text not null default 'manual'
    check (collection_method in ('manual','rss','atom','api')),
  allowed_hosts text[] not null default '{}'::text[],
  terms_url text,
  robots_url text,
  access_notes text not null default '',
  verification_status text not null default 'unverified'
    check (verification_status in ('unverified','verified','restricted','unavailable')),
  status text not null default 'disabled'
    check (status in ('disabled','pending_review','active','paused')),
  poll_interval_minutes integer,
  source_trust_score integer not null default 50 check (source_trust_score between 0 and 100),
  last_checked_at timestamptz,
  last_success_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint information_sources_website_https
    check (website_url ~* '^https://'),
  constraint information_sources_feed_https
    check (feed_url is null or feed_url ~* '^https://'),
  constraint information_sources_poll_interval
    check (poll_interval_minutes is null or poll_interval_minutes >= 15),
  constraint information_sources_active_verified
    check (status <> 'active' or (verification_status = 'verified' and collection_method <> 'manual' and feed_url is not null and cardinality(allowed_hosts) > 0))
);

create table if not exists public.news_items (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.information_sources(id) on delete restrict,
  source_name_snapshot text not null,
  source_website_url_snapshot text not null,
  external_id text,
  canonical_url text not null,
  title text not null check (length(title) between 1 and 500),
  summary text not null default '' check (length(summary) <= 500),
  language_code text not null default 'und' check (language_code in ('zh','en','und')),
  published_at timestamptz,
  fetched_at timestamptz not null default now(),
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','hidden','filtered')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint news_items_canonical_https check (canonical_url ~* '^https://')
);

-- Also supports an earlier run of the initial PR #7 draft: add new columns
-- and update only constraints/policies on these new ingestion tables.
alter table public.information_sources
  add column if not exists source_trust_score integer not null default 50
  check (source_trust_score between 0 and 100);
alter table public.news_items
  drop constraint if exists news_items_status_check;
alter table public.news_items
  add constraint news_items_status_check
  check (status in ('pending','approved','rejected','hidden','filtered'));

create table if not exists public.ingestion_runs (
  id uuid primary key default gen_random_uuid(),
  source_id uuid references public.information_sources(id) on delete set null,
  source_key_snapshot text not null,
  status text not null default 'running'
    check (status in ('running','succeeded','partial','failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  fetched_count integer not null default 0 check (fetched_count >= 0),
  inserted_count integer not null default 0 check (inserted_count >= 0),
  duplicate_count integer not null default 0 check (duplicate_count >= 0),
  skipped_count integer not null default 0 check (skipped_count >= 0),
  error_summary text not null default '',
  details jsonb not null default '{}'::jsonb,
  constraint ingestion_runs_finish_consistency check (
    (status = 'running' and finished_at is null)
    or (status <> 'running' and finished_at is not null)
  )
);

-- One source cannot ingest the same normalized URL twice.
create unique index if not exists news_items_source_url_uidx
  on public.news_items(source_id, canonical_url);
-- Some feeds provide no GUID; enforce GUID uniqueness only when present.
create unique index if not exists news_items_source_external_id_uidx
  on public.news_items(source_id, external_id)
  where external_id is not null;
create index if not exists news_items_public_feed_idx
  on public.news_items(status, published_at desc nulls last, created_at desc);
create index if not exists news_items_source_status_idx
  on public.news_items(source_id, status, fetched_at desc);
create index if not exists information_sources_status_idx
  on public.information_sources(status, verification_status, source_type);
create index if not exists ingestion_runs_source_started_idx
  on public.ingestion_runs(source_id, started_at desc);
create index if not exists ingestion_runs_status_started_idx
  on public.ingestion_runs(status, started_at desc);
-- Prevent overlapping scheduled runs for the same source.
create unique index if not exists ingestion_runs_one_running_per_source_uidx
  on public.ingestion_runs(source_id)
  where source_id is not null and status='running';

create table if not exists public.news_screening_events (
  id uuid primary key default gen_random_uuid(),
  news_item_id uuid not null references public.news_items(id) on delete cascade,
  engine_version text not null,
  rule_version text not null,
  source_score integer not null check (source_score between 0 and 100),
  quality_score integer not null check (quality_score between 0 and 100),
  relevance_score integer not null check (relevance_score between 0 and 100),
  risk_score integer not null check (risk_score between 0 and 100),
  risk_level text not null check (risk_level in ('low','medium','high')),
  decision text not null check (decision in ('auto_approved','manual_review','filtered')),
  corroboration_count integer not null default 0 check (corroboration_count >= 0),
  matched_signals text[] not null default '{}'::text[],
  reasons jsonb not null default '[]'::jsonb,
  content_sha256 text not null,
  created_at timestamptz not null default now()
);

do $body$
begin
  if not exists (select 1 from pg_trigger where tgname='information_sources_set_updated_at' and tgrelid='public.information_sources'::regclass) then
    create trigger information_sources_set_updated_at
      before update on public.information_sources
      for each row execute procedure public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname='news_items_set_updated_at' and tgrelid='public.news_items'::regclass) then
    create trigger news_items_set_updated_at
      before update on public.news_items
      for each row execute procedure public.set_updated_at();
  end if;
end $body$;

create index if not exists news_screening_events_item_created_idx
  on public.news_screening_events(news_item_id, created_at desc);
create index if not exists news_screening_events_decision_created_idx
  on public.news_screening_events(decision, created_at desc);

-- Remove broader policies from the initial draft if it was applied previously.
drop policy if exists information_sources_staff_manage on public.information_sources;
drop policy if exists news_items_staff_manage on public.news_items;
drop policy if exists news_items_staff_update on public.news_items;

alter table public.information_sources enable row level security;
alter table public.news_items enable row level security;
alter table public.ingestion_runs enable row level security;
alter table public.news_screening_events enable row level security;

-- Idempotently create only the policies introduced by this migration.
do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='information_sources' and policyname='information_sources_staff_select') then
    create policy information_sources_staff_select on public.information_sources
      for select using (public.is_staff());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='information_sources' and policyname='information_sources_admin_manage') then
    create policy information_sources_admin_manage on public.information_sources
      for all using (public.is_admin()) with check (public.is_admin());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='news_items' and policyname='news_items_public_approved') then
    create policy news_items_public_approved on public.news_items
      for select using (status='approved');
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='news_items' and policyname='news_items_staff_select') then
    create policy news_items_staff_select on public.news_items
      for select using (public.is_staff());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='ingestion_runs' and policyname='ingestion_runs_staff_select') then
    create policy ingestion_runs_staff_select on public.ingestion_runs
      for select using (public.is_staff());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='news_screening_events' and policyname='news_screening_events_staff_select') then
    create policy news_screening_events_staff_select on public.news_screening_events
      for select using (public.is_staff());
  end if;
end $$;

-- news_items deliberately contains only fields safe to return for approved rows.
-- Human moderation decisions are written to moderation_actions by the audited RPC.
-- No client write policy is created for ingestion_runs. A future collector must
-- write through the separate server-side Worker using a service-role secret; never expose it to browsers.
-- Seed one verified official SEC press-release feed. The feed URL is linked
-- from SEC's official RSS directory. Poll every 30 minutes; never crawl article pages.
-- The scheduled collector remains separately disabled by its Cloudflare feature flag.
insert into public.information_sources (
  source_key, name, name_en, source_type, country_code, website_url, feed_url,
  collection_method, allowed_hosts, terms_url, access_notes,
  verification_status, status, poll_interval_minutes, source_trust_score
) values (
  'SEC_PRESS_RELEASES',
  '美国证券交易委员会新闻稿',
  'U.S. Securities and Exchange Commission — Press Releases',
  'regulator',
  'US',
  'https://www.sec.gov/newsroom/press-releases',
  'https://www.sec.gov/news/pressreleases.rss',
  'rss',
  array['www.sec.gov']::text[],
  'https://www.sec.gov/files/about/secrss.shtml',
  'Official RSS feed listed by SEC. Poll every 30 minutes; use a declared User-Agent; store headlines and short summaries only.',
  'verified',
  'active',
  30,
  95
) on conflict (source_key) do nothing;

-- The screening event table is append-only from application policy perspective.
-- No browser insert/update/delete policy is created. Only staff can inspect it.
-- No source beyond the SEC feed above is activated by this draft.

create or replace function public.moderate_news_item(
  p_news_item_id uuid,
  p_decision text,
  p_reason text default ''
)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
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
    v_actor, 'news', p_news_item_id::text, v_action, left(coalesce(p_reason,''),2000)
  );
  return true;
end;
$function$;

revoke all on function public.moderate_news_item(uuid,text,text) from public, anon;
grant execute on function public.moderate_news_item(uuid,text,text) to authenticated;

commit;
