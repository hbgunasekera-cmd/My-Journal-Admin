-- Store the public Supabase URLs for the transferred photos in album order.
alter table public.travel_bucket_list
  add column if not exists supabase_album_photos jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.travel_bucket_list'::regclass
      and conname = 'travel_bucket_list_supabase_album_photos_array'
  ) then
    alter table public.travel_bucket_list
      add constraint travel_bucket_list_supabase_album_photos_array
      check (jsonb_typeof(supabase_album_photos) = 'array');
  end if;
end
$$;
