-- Official platform software download directory.
-- Additive: no existing platform rows are modified.
begin;
create table if not exists public.platform_downloads (
 id uuid primary key default gen_random_uuid(),
 platform_id uuid not null references public.platforms(id) on delete cascade,
 device_type text not null check (device_type in ('android','ios','windows','macos','web')),
 distribution text not null check (distribution in ('official_site','google_play','apple_app_store','direct_download','web_app')),
 label_zh text not null,
 label_en text not null default '',
 download_url text not null check (download_url ~* '^https://'),
 official_source_url text not null check (official_source_url ~* '^https://'),
 verification_status text not null default 'pending'
   check (verification_status in ('pending','verified','rejected','expired')),
 version_label text,
 minimum_os text,
 region_notes text not null default '',
 checksum_sha256 text,
 verified_at timestamptz,
 expires_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint platform_download_verified_has_date check (verification_status <> 'verified' or verified_at is not null)
);
create index if not exists platform_downloads_platform_device_idx
 on public.platform_downloads(platform_id, device_type, verification_status);
alter table public.platform_downloads enable row level security;
do $$
begin
 if not exists (select 1 from pg_policies where schemaname='public' and tablename='platform_downloads' and policyname='platform_downloads_public_verified') then
  create policy platform_downloads_public_verified on public.platform_downloads
   for select using (verification_status='verified' and (expires_at is null or expires_at > now()));
 end if;
 if not exists (select 1 from pg_policies where schemaname='public' and tablename='platform_downloads' and policyname='platform_downloads_staff_select') then
  create policy platform_downloads_staff_select on public.platform_downloads
   for select using (public.is_staff());
 end if;
 if not exists (select 1 from pg_policies where schemaname='public' and tablename='platform_downloads' and policyname='platform_downloads_staff_manage') then
  create policy platform_downloads_staff_manage on public.platform_downloads
   for all using (public.is_staff()) with check (public.is_staff());
 end if;
end $$;
commit;
