begin;

create table if not exists public.news_comments (
  id uuid primary key default gen_random_uuid(),
  news_item_id uuid not null references public.news_items(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (length(body) between 1 and 3000),
  status text not null default 'pending' check (status in ('pending','approved','rejected','hidden')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.news_reactions (
  id uuid primary key default gen_random_uuid(),
  news_item_id uuid not null references public.news_items(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint news_reactions_one_per_user unique(news_item_id,user_id)
);

create index if not exists news_comments_public_idx
  on public.news_comments(news_item_id,status,created_at);
create index if not exists news_reactions_item_idx
  on public.news_reactions(news_item_id,created_at desc);

alter table public.news_comments enable row level security;
alter table public.news_reactions enable row level security;

drop policy if exists news_comments_public_approved on public.news_comments;
drop policy if exists news_comments_verified_insert_pending on public.news_comments;
drop policy if exists news_comments_staff_manage on public.news_comments;
drop policy if exists news_reactions_public_count on public.news_reactions;
drop policy if exists news_reactions_verified_insert on public.news_reactions;
drop policy if exists news_reactions_owner_delete on public.news_reactions;

create policy news_comments_public_approved on public.news_comments
  for select using (status='approved' or author_id=auth.uid() or public.is_staff());

create policy news_comments_verified_insert_pending on public.news_comments
  for insert with check (
    author_id=auth.uid()
    and status='pending'
    and public.is_email_verified()
    and exists(select 1 from public.profiles p where p.id=auth.uid() and p.account_status='active')
    and exists(select 1 from public.news_items n where n.id=news_item_id and n.status='approved')
  );

create policy news_comments_staff_manage on public.news_comments
  for update using (public.is_staff()) with check (public.is_staff());

create policy news_reactions_public_count on public.news_reactions
  for select using (true);

create policy news_reactions_verified_insert on public.news_reactions
  for insert with check (
    user_id=auth.uid()
    and public.is_email_verified()
    and exists(select 1 from public.profiles p where p.id=auth.uid() and p.account_status='active')
    and exists(select 1 from public.news_items n where n.id=news_item_id and n.status='approved')
  );

create policy news_reactions_owner_delete on public.news_reactions
  for delete using (user_id=auth.uid() and public.is_email_verified());

grant select on public.news_comments, public.news_reactions to anon, authenticated;
grant insert on public.news_comments, public.news_reactions to authenticated;
grant update on public.news_comments to authenticated;
grant delete on public.news_reactions to authenticated;

commit;
