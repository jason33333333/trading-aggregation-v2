-- AI News Editorial Operations (additive migration)
-- Review and apply manually in Supabase only after backup and schema verification.
-- This migration does NOT publish existing news, activate sources, or change collector flags.
-- It adds bilingual editorial drafts, source evidence, publication audit, and source-discovery review.

begin;

create table if not exists public.news_editorial_versions (
  id uuid primary key default gen_random_uuid(),
  news_item_id uuid not null references public.news_items(id) on delete restrict,
  language_code text not null check (language_code in ('zh','en')),
  revision integer not null check (revision > 0),
  headline text not null check (length(headline) between 1 and 300),
  dek text not null default '' check (length(dek) <= 600),
  body_markdown text not null default '' check (length(body_markdown) <= 30000),
  seo_title text not null default '' check (length(seo_title) <= 300),
  seo_description text not null default '' check (length(seo_description) <= 600),
  editorial_status text not null default 'draft'
    check (editorial_status in ('draft','ready','published','withdrawn')),
  fact_check_status text not null default 'pending'
    check (fact_check_status in ('pending','verified','needs_human_review','rejected')),
  risk_level text not null default 'medium'
    check (risk_level in ('low','medium','high')),
  evidence jsonb not null default '[]'::jsonb,
  editorial_notes jsonb not null default '[]'::jsonb,
  source_content_sha256 text not null,
  model_id text not null default '',
  prompt_version text not null default '',
  published_at timestamptz,
  withdrawn_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(news_item_id, language_code, revision),
  constraint news_editorial_published_requires_check
    check (editorial_status <> 'published' or fact_check_status = 'verified')
);

create index if not exists news_editorial_publication_idx
  on public.news_editorial_versions(language_code, editorial_status, published_at desc);
create index if not exists news_editorial_item_revision_idx
  on public.news_editorial_versions(news_item_id, language_code, revision desc);

create table if not exists public.news_publication_events (
  id uuid primary key default gen_random_uuid(),
  editorial_version_id uuid not null references public.news_editorial_versions(id) on delete restrict,
  action text not null check (action in ('published','withdrawn','corrected','republished')),
  actor_type text not null check (actor_type in ('ai','admin','system')),
  actor_id uuid references auth.users(id) on delete set null,
  reason text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists news_publication_events_version_idx
  on public.news_publication_events(editorial_version_id, created_at desc);

create table if not exists public.news_source_discovery_candidates (
  id uuid primary key default gen_random_uuid(),
  proposed_name text not null,
  proposed_website_url text not null check (proposed_website_url ~* '^https://'),
  proposed_feed_url text check (proposed_feed_url is null or proposed_feed_url ~* '^https://'),
  proposed_source_type text not null default 'other'
    check (proposed_source_type in ('regulator','exchange','news_provider','education','other')),
  country_code text,
  discovery_reason text not null default '',
  evidence_urls jsonb not null default '[]'::jsonb,
  verification_notes jsonb not null default '[]'::jsonb,
  status text not null default 'pending_review'
    check (status in ('pending_review','approved','rejected','duplicate')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint source_candidate_review_consistency check (
    (status = 'pending_review' and reviewed_at is null)
    or (status <> 'pending_review' and reviewed_at is not null)
  )
);
create index if not exists news_source_candidates_status_idx
  on public.news_source_discovery_candidates(status, created_at desc);

alter table public.news_editorial_versions enable row level security;
alter table public.news_publication_events enable row level security;
alter table public.news_source_discovery_candidates enable row level security;

-- Published bilingual articles are public. Drafts and evidence are staff-only.
do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='news_editorial_versions' and policyname='news_editorial_public_published') then
    create policy news_editorial_public_published on public.news_editorial_versions
      for select using (editorial_status='published' and fact_check_status='verified');
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='news_editorial_versions' and policyname='news_editorial_staff_select') then
    create policy news_editorial_staff_select on public.news_editorial_versions
      for select using (public.is_staff());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='news_publication_events' and policyname='news_publication_events_staff_select') then
    create policy news_publication_events_staff_select on public.news_publication_events
      for select using (public.is_staff());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='news_source_discovery_candidates' and policyname='news_source_candidates_staff_select') then
    create policy news_source_candidates_staff_select on public.news_source_discovery_candidates
      for select using (public.is_staff());
  end if;
end $$;

-- No browser write policies are intentionally created. The server-side Worker uses
-- the service-role credential. Source candidates never activate a source automatically.
-- A published version must be explicitly marked fact_check_status='verified'.
-- High-risk content must remain needs_human_review and cannot satisfy the publish constraint.

commit;
