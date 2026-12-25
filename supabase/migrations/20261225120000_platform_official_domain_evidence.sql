-- Auditable brand-to-official-domain evidence. HTTPS syntax alone is never proof of ownership.
begin;
create table if not exists public.platform_official_domain_evidence (
  id uuid primary key default gen_random_uuid(),
  platform_id uuid not null references public.platforms(id) on delete cascade,
  website_host text not null check (
    website_host = lower(website_host)
    and website_host ~ '^[a-z0-9]+([.-][a-z0-9]+)*(\\.[a-z0-9]+([.-][a-z0-9]+)*)+
  evidence_source_url text not null check (evidence_source_url ~ '^https://'),
  evidence_summary text not null check (length(trim(evidence_summary)) between 20 and 2000),
  verification_status text not null default 'pending' check (verification_status in ('pending','verified','rejected','revoked')),
  expires_at timestamptz,
  submitted_by uuid references auth.users(id),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_note text not null default '' check (length(review_note) <= 1000),
  constraint platform_official_domain_verified_requires_audit check (
    verification_status <> 'verified'
    or (reviewed_by is not null and reviewed_at is not null and length(trim(review_note)) >= 8)
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists platform_official_domain_evidence_public_idx
  on public.platform_official_domain_evidence(platform_id, website_host, expires_at)
  where verification_status = 'verified';
create index if not exists platform_official_domain_evidence_review_idx
  on public.platform_official_domain_evidence(verification_status, created_at desc);
alter table public.platform_official_domain_evidence enable row level security;
drop policy if exists platform_official_domain_public_verified on public.platform_official_domain_evidence;
create policy platform_official_domain_public_verified on public.platform_official_domain_evidence
  for select to anon, authenticated
  using (verification_status = 'verified' and (expires_at is null or expires_at > now()));
drop policy if exists platform_official_domain_staff_read on public.platform_official_domain_evidence;
create policy platform_official_domain_staff_read on public.platform_official_domain_evidence
  for select to authenticated using (public.is_staff());
drop policy if exists platform_official_domain_staff_insert on public.platform_official_domain_evidence;
create policy platform_official_domain_staff_insert on public.platform_official_domain_evidence
  for insert to authenticated with check (public.is_staff() and submitted_by = auth.uid() and verification_status = 'pending');
drop policy if exists platform_official_domain_staff_update on public.platform_official_domain_evidence;
create policy platform_official_domain_staff_update on public.platform_official_domain_evidence
  for update to authenticated using (public.is_staff()) with check (public.is_staff());
grant select on public.platform_official_domain_evidence to anon, authenticated;
grant insert, update on public.platform_official_domain_evidence to authenticated;
commit;

    and length(website_host) <= 253
  ),
  website_url text not null check (
    website_url ~ '^https://'
    and lower(substring(website_url from '^https://([^/:?#]+)')) = website_host
  ),
  evidence_source_url text not null check (evidence_source_url ~ '^https://'),
  evidence_summary text not null check (length(trim(evidence_summary)) between 20 and 2000),
  verification_status text not null default 'pending' check (verification_status in ('pending','verified','rejected','revoked')),
  expires_at timestamptz,
  submitted_by uuid references auth.users(id),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_note text not null default '' check (length(review_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists platform_official_domain_evidence_public_idx
  on public.platform_official_domain_evidence(platform_id, website_host, expires_at)
  where verification_status = 'verified';
create index if not exists platform_official_domain_evidence_review_idx
  on public.platform_official_domain_evidence(verification_status, created_at desc);
alter table public.platform_official_domain_evidence enable row level security;
drop policy if exists platform_official_domain_public_verified on public.platform_official_domain_evidence;
create policy platform_official_domain_public_verified on public.platform_official_domain_evidence
  for select to anon, authenticated
  using (verification_status = 'verified' and (expires_at is null or expires_at > now()));
drop policy if exists platform_official_domain_staff_read on public.platform_official_domain_evidence;
create policy platform_official_domain_staff_read on public.platform_official_domain_evidence
  for select to authenticated using (public.is_staff());
drop policy if exists platform_official_domain_staff_insert on public.platform_official_domain_evidence;
create policy platform_official_domain_staff_insert on public.platform_official_domain_evidence
  for insert to authenticated with check (public.is_staff() and submitted_by = auth.uid() and verification_status = 'pending');
drop policy if exists platform_official_domain_staff_update on public.platform_official_domain_evidence;
create policy platform_official_domain_staff_update on public.platform_official_domain_evidence
  for update to authenticated using (public.is_staff()) with check (public.is_staff());
grant select on public.platform_official_domain_evidence to anon, authenticated;
grant insert, update on public.platform_official_domain_evidence to authenticated;
commit;
