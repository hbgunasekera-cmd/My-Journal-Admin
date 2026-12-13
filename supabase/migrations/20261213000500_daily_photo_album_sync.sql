-- Reserve at most one Google Photos album transfer attempt per Colombo day.
-- A failed or interrupted album is resumed before a new album on a later day.
alter table public.travel_bucket_list
  add column if not exists supabase_album_sync_attempted_at timestamptz null;

-- A unique daily key prevents another browser tab/session from starting a
-- second album on the same Colombo calendar day.
create unique index if not exists idx_travel_bucket_list_one_photo_album_sync_per_colombo_day
  on public.travel_bucket_list (
    ((supabase_album_sync_attempted_at at time zone 'Asia/Colombo')::date)
  )
  where supabase_album_sync_attempted_at is not null;
