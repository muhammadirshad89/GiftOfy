-- GiftOfy blog: storage bucket for featured and in-article images. RUN THIS in the Supabase SQL Editor after 008.
-- Safe to re-run. Depends on schema.sql (public.is_admin()).
--
-- The bucket is PUBLIC FOR READING (so <img> tags work and crawlers can fetch images) and WRITABLE ONLY BY ADMINS.
-- Anonymous visitors cannot upload, replace, delete or list files. There is no service-role key in the app: uploads
-- use the signed-in admin's own session, and the policies below check public.is_admin().
-- (There was no existing bucket to reuse: the earlier photo-upload feature for wishes was never shipped.)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('blog-images', 'blog-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists blog_images_admin_select on storage.objects;
create policy blog_images_admin_select on storage.objects for select to authenticated
  using (bucket_id = 'blog-images' and public.is_admin());
drop policy if exists blog_images_admin_insert on storage.objects;
create policy blog_images_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'blog-images' and public.is_admin());
drop policy if exists blog_images_admin_update on storage.objects;
create policy blog_images_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'blog-images' and public.is_admin()) with check (bucket_id = 'blog-images' and public.is_admin());
drop policy if exists blog_images_admin_delete on storage.objects;
create policy blog_images_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'blog-images' and public.is_admin());
