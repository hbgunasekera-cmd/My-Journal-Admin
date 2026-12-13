-- The admin app currently uses the public Supabase client and does not create
-- a Supabase Auth session. Permit only small JSON album marker files in the
-- Photo Albums bucket; do not grant general photo uploads through the anon key.
drop policy if exists "Allow Photo Albums marker uploads" on storage.objects;

create policy "Allow Photo Albums marker uploads"
on storage.objects
for insert
to anon
with check (
  bucket_id = 'Photo Albums'
  and name ~ '^[a-z0-9][a-z0-9-]{0,119}/album[.]json$'
  and metadata ->> 'mimetype' = 'application/json'
  and metadata ->> 'size' ~ '^[0-9]{1,4}$'
  and (metadata ->> 'size')::integer <= 4096
);
