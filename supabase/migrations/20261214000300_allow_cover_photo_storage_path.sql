-- The production Storage policy predates the human-readable cover filename.
-- Keep the anonymous write access confined to deterministic Photo Albums paths.
drop policy if exists "Allow Photo Albums uploads" on storage.objects;
create policy "Allow Photo Albums uploads"
on storage.objects
for insert
to anon
with check (
  bucket_id = 'Photo Albums'
  and name ~ '^[a-z0-9][a-z0-9-]{0,119}/(album[.]json|Cover Photo[.](jpg|jpeg|png|webp|gif|avif)|cover[.](jpg|jpeg|png|webp|gif|avif)|photo-[0-9]{1,6}[.](jpg|jpeg|png|webp|gif|avif))$'
);

-- Supabase's upsert flow checks for an existing object and updates the cover.
drop policy if exists "Allow Photo Albums file reads for overwrite" on storage.objects;
create policy "Allow Photo Albums file reads for overwrite"
on storage.objects
for select
to anon
using (
  bucket_id = 'Photo Albums'
  and name ~ '^[a-z0-9][a-z0-9-]{0,119}/(album[.]json|Cover Photo[.](jpg|jpeg|png|webp|gif|avif)|cover[.](jpg|jpeg|png|webp|gif|avif)|photo-[0-9]{1,6}[.](jpg|jpeg|png|webp|gif|avif))$'
);

drop policy if exists "Allow Photo Albums cover replacement" on storage.objects;
create policy "Allow Photo Albums cover replacement"
on storage.objects
for update
to anon
using (
  bucket_id = 'Photo Albums'
  and name ~ '^[a-z0-9][a-z0-9-]{0,119}/(Cover Photo[.](jpg|jpeg|png|webp|gif|avif)|cover[.](jpg|jpeg|png|webp|gif|avif))$'
)
with check (
  bucket_id = 'Photo Albums'
  and name ~ '^[a-z0-9][a-z0-9-]{0,119}/(Cover Photo[.](jpg|jpeg|png|webp|gif|avif)|cover[.](jpg|jpeg|png|webp|gif|avif))$'
);

notify pgrst, 'reload schema';
