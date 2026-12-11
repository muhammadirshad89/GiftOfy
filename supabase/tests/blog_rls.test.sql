-- Executes the blog migrations' security rules against a real PostgreSQL. Run with supabase/tests/run-blog-rls.sh.
-- Prints "PASS:"/"FAIL:" lines; the runner exits non-zero if any FAIL appears.
\set ON_ERROR_STOP on
create schema t;
create function t.check(name text, ok boolean, detail text default '') returns void language plpgsql as $$
begin raise notice '%: % %', case when ok then 'PASS' else 'FAIL' end, name, case when ok then '' else '(' || detail || ')' end; end $$;
grant usage on schema t to public; grant execute on function t.check(text, boolean, text) to public;

-- fixtures (superuser) -------------------------------------------------------------------------------
insert into auth.users (id, email) values ('aaaaaaaa-0000-4000-8000-000000000001', 'admin@x.test'), ('aaaaaaaa-0000-4000-8000-000000000002', 'plain@x.test');
insert into public.admin_users (user_id) values ('aaaaaaaa-0000-4000-8000-000000000001');
insert into public.blog_posts (title, slug, excerpt, content, featured_image, category, status, published_at) values
  ('Published post one', 'published-one', 'An excerpt that is long enough to pass.', '{"type":"doc","content":[]}', 'https://x.test/a.webp', 'Birthday ideas', 'published', now() - interval '1 day'),
  ('Published post two', 'published-two', 'An excerpt that is long enough to pass.', '{"type":"doc","content":[]}', 'https://x.test/b.webp', 'Weddings', 'published', now() - interval '2 days'),
  ('A secret draft post', 'secret-draft', 'An excerpt that is long enough to pass.', '{"type":"doc","content":[]}', null, 'Birthday ideas', 'draft', null),
  ('Scheduled for later', 'future-post', 'An excerpt that is long enough to pass.', '{"type":"doc","content":[]}', 'https://x.test/c.webp', 'Weddings', 'published', now() + interval '10 days');

-- ANONYMOUS ------------------------------------------------------------------------------------------
begin; set local role anon; select set_config('request.jwt.claim.sub', '', true);
do $$ declare slugs text; begin
  select string_agg(slug, ',' order by slug) into slugs from public.blog_posts;
  perform t.check('anon reads published posts only (no draft, no future-dated)', slugs = 'published-one,published-two', coalesce(slugs, 'null'));
  perform t.check('anon cannot read a draft by slug', not exists (select 1 from public.blog_posts where slug = 'secret-draft'));
  perform t.check('blog_categories() counts published only', (select string_agg(category || ':' || count, ',' order by category) from public.blog_categories()) = 'Birthday ideas:1,Weddings:1', '');
  perform t.check('is_admin() is false for anon', public.is_admin() = false);
end $$;
do $$ begin begin insert into public.blog_posts (title, slug, excerpt, content, category) values ('Hacked post title', 'hacked', 'An excerpt that is long enough to pass.', '{}', 'x1');
  perform t.check('anon INSERT is rejected', false, 'inserted'); exception when insufficient_privilege then perform t.check('anon INSERT is rejected', true); end; end $$;
do $$ begin begin update public.blog_posts set title = 'Defaced title here'; perform t.check('anon UPDATE is rejected', false, 'updated'); exception when insufficient_privilege then perform t.check('anon UPDATE is rejected', true); end; end $$;
do $$ begin begin delete from public.blog_posts; perform t.check('anon DELETE is rejected', false, 'deleted'); exception when insufficient_privilege then perform t.check('anon DELETE is rejected', true); end; end $$;
rollback;

-- SIGNED-IN, NOT AN ADMIN ----------------------------------------------------------------------------
begin; set local role authenticated; select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000002', true);
do $$ declare n int; begin
  select count(*) into n from public.blog_posts;
  perform t.check('non-admin user sees published posts only', n = 2, n::text);
  perform t.check('is_admin() is false for a normal user', public.is_admin() = false);
end $$;
do $$ begin begin insert into public.blog_posts (title, slug, excerpt, content, category) values ('Sneaky post title', 'sneaky', 'An excerpt that is long enough to pass.', '{"type":"doc"}', 'x1');
  perform t.check('non-admin INSERT is rejected by RLS', false, 'inserted'); exception when insufficient_privilege then perform t.check('non-admin INSERT is rejected by RLS', true); end; end $$;
do $$ declare n int; begin update public.blog_posts set title = 'Defaced by a user'; get diagnostics n = row_count;
  perform t.check('non-admin UPDATE changes 0 rows', n = 0, n::text); end $$;
do $$ declare n int; begin delete from public.blog_posts; get diagnostics n = row_count;
  perform t.check('non-admin DELETE removes 0 rows', n = 0, n::text); end $$;
rollback;

-- ADMIN ----------------------------------------------------------------------------------------------
begin; set local role authenticated; select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000001', true);
do $$ declare n int; begin
  select count(*) into n from public.blog_posts;
  perform t.check('admin sees every post including drafts and scheduled', n = 4, n::text);
  perform t.check('is_admin() is true for an admin', public.is_admin() = true);
end $$;
do $$ declare pid uuid; pub timestamptz; pub2 timestamptz; begin
  insert into public.blog_posts (title, slug, excerpt, content, category) values ('Admin draft article', 'admin-draft', 'An excerpt that is long enough to pass.', '{"type":"doc","content":[]}', 'Writing tips') returning id into pid;
  perform t.check('admin can create a draft (no image needed)', pid is not null);
  perform t.check('a draft has no published_at', (select published_at is null from public.blog_posts where id = pid));
  begin update public.blog_posts set status = 'published' where id = pid; perform t.check('publishing without an image is rejected', false, 'allowed'); exception when check_violation then perform t.check('publishing without an image is rejected', true); end;
end $$;
do $$ declare pid uuid; pub timestamptz; pub2 timestamptz; begin
  select id into pid from public.blog_posts where slug = 'admin-draft';
  update public.blog_posts set status = 'published', featured_image = 'https://x.test/d.webp' where id = pid;
  select published_at into pub from public.blog_posts where id = pid;
  perform t.check('publishing sets published_at automatically', pub is not null);
  update public.blog_posts set status = 'draft' where id = pid;
  perform t.check('unpublish keeps the original published_at', (select published_at = pub from public.blog_posts where id = pid));
  update public.blog_posts set status = 'published' where id = pid;
  select published_at into pub2 from public.blog_posts where id = pid;
  perform t.check('republishing keeps the original date', pub2 = pub, pub::text || ' vs ' || pub2::text);
  update public.blog_posts set title = 'Admin draft article (edited)' where id = pid;
  perform t.check('updated_at moves forward on edit', (select updated_at >= created_at from public.blog_posts where id = pid));
end $$;
do $$ begin begin insert into public.blog_posts (title, slug, excerpt, content, category) values ('Duplicate slug post', 'published-one', 'An excerpt that is long enough to pass.', '{"type":"doc"}', 'x1');
  perform t.check('duplicate slug is rejected', false, 'inserted'); exception when unique_violation then perform t.check('duplicate slug is rejected', true); end; end $$;
do $$ declare bad text; begin
  foreach bad in array array['Has Caps', 'a_b', '-lead', 'trail-', 'dou--ble', 'ab', '_article', 'x y'] loop
    begin insert into public.blog_posts (title, slug, excerpt, content, category) values ('Slug format check', bad, 'An excerpt that is long enough to pass.', '{"type":"doc"}', 'x1');
      perform t.check('invalid slug rejected: ' || bad, false, 'inserted'); exception when check_violation then perform t.check('invalid slug rejected: ' || bad, true); end;
  end loop; end $$;
do $$ begin
  begin insert into public.blog_posts (title, slug, excerpt, content, category) values ('Content must be object', 'bad-content-1', 'An excerpt that is long enough to pass.', '[1,2]', 'x1'); perform t.check('non-object content rejected', false, 'inserted'); exception when check_violation then perform t.check('non-object content rejected', true); end;
  begin insert into public.blog_posts (title, slug, excerpt, content, category) values ('Oversized content body', 'bad-content-2', 'An excerpt that is long enough to pass.', jsonb_build_object('type', 'doc', 'pad', repeat('x', 400100)), 'x1'); perform t.check('oversized content rejected', false, 'inserted'); exception when check_violation then perform t.check('oversized content rejected', true); end;
  begin insert into public.blog_posts (title, slug, excerpt, content, category, featured_image) values ('Insecure image url x', 'bad-img', 'An excerpt that is long enough to pass.', '{"type":"doc"}', 'x1', 'http://insecure.test/a.png'); perform t.check('non-https image rejected', false, 'inserted'); exception when check_violation then perform t.check('non-https image rejected', true); end;
  begin insert into public.blog_posts (title, slug, excerpt, content, category, canonical_url) values ('Bad canonical url x', 'bad-canon', 'An excerpt that is long enough to pass.', '{"type":"doc"}', 'x1', 'javascript:alert(1)'); perform t.check('non-https canonical rejected', false, 'inserted'); exception when check_violation then perform t.check('non-https canonical rejected', true); end;
  begin insert into public.blog_posts (title, slug, excerpt, content, category, tags) values ('Too many tags here', 'bad-tags', 'An excerpt that is long enough to pass.', '{"type":"doc"}', 'x1', array(select 't' || i from generate_series(1, 13) i)); perform t.check('more than 12 tags rejected', false, 'inserted'); exception when check_violation then perform t.check('more than 12 tags rejected', true); end;
  begin insert into public.blog_posts (title, slug, excerpt, content, category, status) values ('Bad status value x', 'bad-status', 'An excerpt that is long enough to pass.', '{"type":"doc"}', 'x1', 'archived'); perform t.check('unknown status rejected', false, 'inserted'); exception when check_violation then perform t.check('unknown status rejected', true); end;
end $$;
do $$ begin
  begin update public.blog_posts set id = gen_random_uuid() where slug = 'published-one'; perform t.check('admin cannot rewrite id (no column grant)', false, 'updated'); exception when insufficient_privilege then perform t.check('admin cannot rewrite id (no column grant)', true); end;
  begin update public.blog_posts set created_at = '2000-01-01' where slug = 'published-one'; perform t.check('admin cannot rewrite created_at (no column grant)', false, 'updated'); exception when insufficient_privilege then perform t.check('admin cannot rewrite created_at (no column grant)', true); end;
end $$;
do $$ declare n int; begin delete from public.blog_posts where slug = 'admin-draft'; get diagnostics n = row_count; perform t.check('admin can delete a post', n = 1, n::text); end $$;
rollback;

-- STORAGE --------------------------------------------------------------------------------------------
do $$ begin perform t.check('bucket exists, is public-read, 5 MB, image types only', exists (select 1 from storage.buckets where id = 'blog-images' and public and file_size_limit = 5242880 and allowed_mime_types = array['image/jpeg','image/png','image/webp'])); end $$;
begin; set local role anon; select set_config('request.jwt.claim.sub', '', true);
do $$ begin begin insert into storage.objects (bucket_id, name) values ('blog-images', 'posts/evil.webp'); perform t.check('anon cannot upload to blog-images', false, 'inserted'); exception when insufficient_privilege then perform t.check('anon cannot upload to blog-images', true); end; end $$;
do $$ declare n int; begin select count(*) into n from storage.objects; perform t.check('anon cannot list files', n = 0, n::text); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000002', true);
do $$ begin begin insert into storage.objects (bucket_id, name) values ('blog-images', 'posts/evil.webp'); perform t.check('non-admin cannot upload to blog-images', false, 'inserted'); exception when insufficient_privilege then perform t.check('non-admin cannot upload to blog-images', true); end; end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000001', true);
do $$ declare n int; begin
  insert into storage.objects (bucket_id, name) values ('blog-images', 'posts/ok.webp');
  perform t.check('admin can upload to blog-images', true);
  select count(*) into n from storage.objects; perform t.check('admin can list files', n = 1, n::text);
  delete from storage.objects where name = 'posts/ok.webp'; get diagnostics n = row_count; perform t.check('admin can delete files', n = 1, n::text);
end $$;
do $$ begin begin insert into storage.objects (bucket_id, name) values ('some-other-bucket', 'x.webp'); perform t.check('admin policy does not cover other buckets', false, 'inserted'); exception when insufficient_privilege or foreign_key_violation then perform t.check('admin policy does not cover other buckets', true); end; end $$;
rollback;
