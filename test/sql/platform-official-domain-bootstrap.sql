create extension if not exists pgcrypto;
create schema if not exists auth;
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
create table auth.users (id uuid primary key);
create table public.profiles (
  id uuid primary key references auth.users(id),
  role text not null,
  account_status text not null
);
create table public.platforms (id uuid primary key);
create or replace function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function public.is_staff() returns boolean
language sql stable
as $$ select coalesce(current_setting('app.is_staff', true), 'false') = 'true' $$;
grant usage on schema public, auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
grant execute on function public.is_staff() to authenticated;
insert into auth.users(id) values
  ('11111111-1111-4111-8111-111111111111'),
  ('33333333-3333-4333-8333-333333333333');
insert into public.profiles(id, role, account_status) values
  ('11111111-1111-4111-8111-111111111111', 'admin', 'active'),
  ('33333333-3333-4333-8333-333333333333', 'moderator', 'active');
insert into public.platforms(id) values ('22222222-2222-4222-8222-222222222222');
