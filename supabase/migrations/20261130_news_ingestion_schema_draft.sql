-- Trading Aggregation V2: incremental news-ingestion schema (DRAFT)
-- Review before production use. This file has NOT been executed against Supabase.
-- Safe scope: adds new tables and indexes only; does not alter or delete existing rows.
-- Sources default to disabled. No feeds, schedules, or automatic publication are enabled.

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
    check (status <> 'active' or (verification_status = 'verified' and collection_method <> 'manual' and feed_url is not null))
);

create table if not exists public.news_items (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.information_sources(id) on delete restrict,
  external_id text,
  canonical_url text not null,
  title text not null check (length(title) between 1 and 500),
  summary text not null default '' check (length(summary) <= 500),
  language_code text not null default 'und' check (language_code in ('zh','en','und')),
  published_at timestamptz,
  fetched_at timestamptz not null default now(),
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','hidden')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  review_note text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint news_items_canonical_https check (canonical_url ~* '^https://'),
  constraint news_items_review_consistency check (
    (status = 'pending' and reviewed_at is null)
    or (status <> 'pending' and reviewed_at is not null)
  )
);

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

alter table public.information_sources enable row level security;
alter table public.news_items enable row level security;
alter table public.ingestion_runs enable row level security;

-- Idempotently create only the policies introduced by this migration.
do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='information_sources' and policyname='information_sources_staff_select') then
    create policy information_sources_staff_select on public.information_sources
      for select using (public.is_staff());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='information_sources' and policyname='information_sources_staff_manage') then
    create policy information_sources_staff_manage on public.information_sources
      for all using (public.is_staff()) with check (public.is_staff());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='news_items' and policyname='news_items_public_approved') then
    create policy news_items_public_approved on public.news_items
      for select using (status='approved');
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='news_items' and policyname='news_items_staff_manage') then
    create policy news_items_staff_manage on public.news_items
      for all using (public.is_staff()) with check (public.is_staff());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='ingestion_runs' and policyname='ingestion_runs_staff_select') then
    create policy ingestion_runs_staff_select on public.ingestion_runs
      for select using (public.is_staff());
  end if;
end $$;

-- No client write policy is created for ingestion_runs. A future collector must
-- write through a server-side service-role client; never expose that key to browsers.
-- No source is activated here. Human review is required before a news item is public.

commit;
