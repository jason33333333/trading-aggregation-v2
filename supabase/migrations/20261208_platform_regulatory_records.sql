-- Exact legal-entity and jurisdiction-specific regulatory register records.
begin;
create table if not exists public.platform_regulatory_records (
  id uuid primary key default gen_random_uuid(),
  platform_id uuid not null references public.platforms(id) on delete cascade,
  entity_name text not null check (length(trim(entity_name)) between 2 and 240),
  jurisdiction text not null check (length(trim(jurisdiction)) between 2 and 120),
  regulator_name text not null check (length(trim(regulator_name)) between 2 and 200),
  registration_number text not null default '' check (length(registration_number) <= 160),
  register_url text not null check (register_url ~ '^https://'),
  authorization_scope text not null default '' check (length(authorization_scope) <= 2000),
  record_status text not null default 'unknown' check (record_status in ('active','restricted','suspended','withdrawn','not_found','unknown')),
  verification_status text not null default 'unverified' check (verification_status in ('unverified','verified','corroborated','disputed')),
  checked_at timestamptz,
  source_checked_at timestamptz,
  notes text not null default '' check (length(notes) <= 2000),
  created_by uuid references auth.users(id),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists platform_regulatory_records_platform_idx
  on public.platform_regulatory_records(platform_id, jurisdiction, regulator_name);
create index if not exists platform_regulatory_records_public_idx
  on public.platform_regulatory_records(platform_id, verification_status, checked_at desc);
alter table public.platform_regulatory_records enable row level security;
drop policy if exists platform_regulatory_records_public_verified on public.platform_regulatory_records;
create policy platform_regulatory_records_public_verified on public.platform_regulatory_records
  for select to anon, authenticated using (verification_status = 'verified');
drop policy if exists platform_regulatory_records_staff_all on public.platform_regulatory_records;
create policy platform_regulatory_records_staff_all on public.platform_regulatory_records
  for select to authenticated using (public.is_staff());
drop policy if exists platform_regulatory_records_staff_insert on public.platform_regulatory_records;
create policy platform_regulatory_records_staff_insert on public.platform_regulatory_records
  for insert to authenticated with check (public.is_staff() and created_by = auth.uid());
drop policy if exists platform_regulatory_records_staff_update on public.platform_regulatory_records;
create policy platform_regulatory_records_staff_update on public.platform_regulatory_records
  for update to authenticated using (public.is_staff()) with check (public.is_staff());
grant select on public.platform_regulatory_records to anon, authenticated;
grant insert, update on public.platform_regulatory_records to authenticated;
commit;
