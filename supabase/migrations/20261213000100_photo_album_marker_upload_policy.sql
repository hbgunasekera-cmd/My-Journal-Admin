-- The admin app currently uses the public Supabase client and does not create
-- a Supabase Auth session. Permit anonymous creation only at the album marker
-- path; public bucket access alone does not grant object uploads.
drop policy if exists "Allow Photo Albums marker uploads" on storage.objects;

create policy "Allow Photo Albums marker uploads"
on storage.objects
for insert
to anon
with check (
  bucket_id = 'Photo Albums'
  and name ~ '^[a-z0-9][a-z0-9-]{0,119}/album[.]json$'
);
