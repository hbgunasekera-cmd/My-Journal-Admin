-- Expand the marker-only policy to permit this app to back up images from
-- travel_bucket_list.album_photos into their matching location folders.
-- The public client has no Supabase Auth session, so uploads use role anon.
drop policy if exists "Allow Photo Albums marker uploads" on storage.objects;
drop policy if exists "Allow Photo Albums uploads" on storage.objects;

create policy "Allow Photo Albums uploads"
on storage.objects
for insert
to anon
with check (
  bucket_id = 'Photo Albums'
  and name ~ '^[a-z0-9][a-z0-9-]{0,119}/(album[.]json|cover[.](jpg|jpeg|png|webp|gif|avif)|photo-[0-9]{1,6}[.](jpg|jpeg|png|webp|gif|avif))$'
);
