-- GiftOfy blog: posts table + row-level security. RUN THIS in the Supabase SQL Editor before deploying the
-- blog. Safe to re-run. Depends on schema.sql (public.admin_users, public.is_admin(), public.set_updated_at()).
--
-- Who can do what (enforced HERE, in the database -- the admin screens' checks are only a convenience):
--   anonymous visitors / signed-in non-admins : read PUBLISHED posts only. No insert, update or delete, ever.
--   admins (a row in public.admin_users)      : read everything, create, edit, publish, unpublish, delete.

-- Tag list rule used by a CHECK constraint (CHECK cannot contain a sub-query, so it lives in a function).
create or replace function public.blog_tags_ok(tags text[]) returns boolean
language sql immutable as $$
  select coalesce(cardinality(tags), 0) <= 12
     and not exists (select 1 from unnest(tags) as t where char_length(t) < 1 or char_length(t) > 30)
$$;

create table if not exists public.blog_posts (
  id               uuid primary key default gen_random_uuid(),
  title            text not null check (char_length(title) between 5 and 160),
  slug             text not null unique
                   check (char_length(slug) between 3 and 100 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  excerpt          text not null check (char_length(excerpt) between 20 and 320),
  -- The editor's JSON document (not HTML). It is rendered through an allow-list renderer, so stored content is never trusted as markup.
  content          jsonb not null check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 400000),
  featured_image   text check (featured_image is null or featured_image ~ '^https://'),
  image_alt        text check (image_alt is null or char_length(image_alt) <= 200),
  image_width      integer check (image_width is null or image_width between 1 and 6000),
  image_height     integer check (image_height is null or image_height between 1 and 6000),
  category         text not null check (char_length(category) between 2 and 40),
  tags             text[] not null default '{}' check (public.blog_tags_ok(tags)),
  author           text not null default 'GiftOfy' check (char_length(author) between 1 and 80),
  status           text not null default 'draft' check (status in ('draft', 'published')),
  seo_title        text check (seo_title is null or char_length(seo_title) <= 70),
  meta_description text check (meta_description is null or char_length(meta_description) <= 170),
  seo_keywords     text check (seo_keywords is null or char_length(seo_keywords) <= 200),
  canonical_url    text check (canonical_url is null or canonical_url ~ '^https://'),
  published_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- A published article always has a date and a featured image.
  constraint blog_posts_published_complete check (status <> 'published' or (published_at is not null and featured_image is not null))
);

create index if not exists blog_posts_published_idx on public.blog_posts (published_at desc) where status = 'published';
create index if not exists blog_posts_category_idx  on public.blog_posts (category) where status = 'published';
create index if not exists blog_posts_tags_idx      on public.blog_posts using gin (tags);

-- updated_at on every edit; published_at is set the first time a post is published and kept if it is unpublished and republished.
drop trigger if exists blog_posts_updated_at on public.blog_posts;
create trigger blog_posts_updated_at before update on public.blog_posts
  for each row execute function public.set_updated_at();

create or replace function public.blog_posts_before_write() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.created_at := old.created_at;
    if new.published_at is null then new.published_at := old.published_at; end if;
  end if;
  if new.status = 'published' and new.published_at is null then new.published_at := now(); end if;
  return new;
end $$;
drop trigger if exists blog_posts_before_write on public.blog_posts;
create trigger blog_posts_before_write before insert or update on public.blog_posts
  for each row execute function public.blog_posts_before_write();

alter table public.blog_posts enable row level security;
revoke all on public.blog_posts from anon, authenticated;

-- Reads: everyone sees published posts; admins additionally see drafts.
grant select on public.blog_posts to anon, authenticated;
drop policy if exists blog_posts_public_select on public.blog_posts;
create policy blog_posts_public_select on public.blog_posts for select to anon, authenticated
  using (status = 'published' and published_at <= now());
drop policy if exists blog_posts_admin_select on public.blog_posts;
create policy blog_posts_admin_select on public.blog_posts for select to authenticated
  using (public.is_admin());

-- Writes: signed-in users only reach these grants, and the policies then require an admin. Anonymous visitors have no write grant at all.
grant insert (title, slug, excerpt, content, featured_image, image_alt, image_width, image_height, category, tags, author,
              status, seo_title, meta_description, seo_keywords, canonical_url, published_at)
  on public.blog_posts to authenticated;
grant update (title, slug, excerpt, content, featured_image, image_alt, image_width, image_height, category, tags, author,
              status, seo_title, meta_description, seo_keywords, canonical_url, published_at)
  on public.blog_posts to authenticated;
grant delete on public.blog_posts to authenticated;
drop policy if exists blog_posts_admin_insert on public.blog_posts;
create policy blog_posts_admin_insert on public.blog_posts for insert to authenticated
  with check (public.is_admin());
drop policy if exists blog_posts_admin_update on public.blog_posts;
create policy blog_posts_admin_update on public.blog_posts for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists blog_posts_admin_delete on public.blog_posts;
create policy blog_posts_admin_delete on public.blog_posts for delete to authenticated
  using (public.is_admin());

-- Category list with counts for the public filter. SECURITY INVOKER (the default): RLS applies, so it can only ever count published posts.
create or replace function public.blog_categories() returns table (category text, count bigint)
language sql stable security invoker as $$
  select p.category, count(*) from public.blog_posts p
  where p.status = 'published' and p.published_at <= now()
  group by p.category order by count(*) desc, p.category
$$;
revoke all on function public.blog_categories() from public;
grant execute on function public.blog_categories() to anon, authenticated;
