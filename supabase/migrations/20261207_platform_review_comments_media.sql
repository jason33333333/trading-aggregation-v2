begin;

alter table public.platform_reviews
  add column if not exists image_paths text[] not null default '{}';

create table if not exists public.platform_review_comments (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.platform_reviews(id) on delete cascade,
  parent_comment_id uuid references public.platform_review_comments(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (length(body) between 1 and 10000),
  image_paths text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending','approved','hidden')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint platform_review_comment_not_self check (parent_comment_id is null or parent_comment_id <> id)
);

create index if not exists platform_review_comments_thread_idx
  on public.platform_review_comments(review_id, parent_comment_id, status, created_at);

create or replace function public.validate_platform_review_comment_parent()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if new.parent_comment_id is not null and not exists (
    select 1 from public.platform_review_comments p
    where p.id = new.parent_comment_id
      and p.review_id = new.review_id
      and p.status = 'approved'
  ) then
    raise exception 'Reply target must be an approved comment on the same review';
  end if;
  if not exists (
    select 1 from public.platform_reviews r
    where r.id = new.review_id and r.status = 'approved'
  ) then
    raise exception 'Comments can only be added to approved reviews';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_platform_review_comment_parent on public.platform_review_comments;
create trigger validate_platform_review_comment_parent
  before insert or update of review_id, parent_comment_id
  on public.platform_review_comments
  for each row execute function public.validate_platform_review_comment_parent();

alter table public.platform_review_comments enable row level security;

drop policy if exists platform_review_comments_visible on public.platform_review_comments;
create policy platform_review_comments_visible on public.platform_review_comments
  for select using (
    status = 'approved' or author_id = auth.uid() or public.is_staff()
  );

drop policy if exists platform_review_comments_verified_insert on public.platform_review_comments;
create policy platform_review_comments_verified_insert on public.platform_review_comments
  for insert with check (
    author_id = auth.uid()
    and public.is_email_verified()
    and status = 'pending'
    and exists(select 1 from public.profiles p where p.id=auth.uid() and p.account_status='active')
  );

drop policy if exists platform_review_comments_staff_update on public.platform_review_comments;
create policy platform_review_comments_staff_update on public.platform_review_comments
  for update using (public.is_staff()) with check (public.is_staff());

grant select, insert on public.platform_review_comments to authenticated;
grant select on public.platform_review_comments to anon;
grant usage on schema public to anon, authenticated;

-- Private media bucket. Files are only readable when attached to approved public content,
-- or by the uploading owner / staff. Upload paths must begin with the authenticated user UUID.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('platform-review-images','platform-review-images',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=false,file_size_limit=5242880,allowed_mime_types=array['image/jpeg','image/png','image/webp'];

drop policy if exists platform_review_images_upload_owner on storage.objects;
create policy platform_review_images_upload_owner on storage.objects
for insert to authenticated with check (
  bucket_id='platform-review-images'
  and (storage.foldername(name))[1]=auth.uid()::text
  and public.is_email_verified()
  and exists(select 1 from public.profiles p where p.id=auth.uid() and p.account_status='active')
);

drop policy if exists platform_review_images_read_approved on storage.objects;
create policy platform_review_images_read_approved on storage.objects
for select to anon, authenticated using (
  bucket_id='platform-review-images'
  and (
    (storage.foldername(name))[1]=auth.uid()::text
    or public.is_staff()
    or exists(
      select 1 from public.platform_reviews r
      join public.platforms p on p.id=r.platform_id
      where r.status='approved' and p.published=true and name=any(r.image_paths)
    )
    or exists(
      select 1 from public.platform_review_comments c
      join public.platform_reviews r on r.id=c.review_id
      join public.platforms p on p.id=r.platform_id
      where c.status='approved' and r.status='approved' and p.published=true and name=any(c.image_paths)
    )
  )
);

drop policy if exists platform_review_images_delete_owner on storage.objects;
create policy platform_review_images_delete_owner on storage.objects
for delete to authenticated using (
  bucket_id='platform-review-images'
  and ((storage.foldername(name))[1]=auth.uid()::text or public.is_staff())
);

commit;
