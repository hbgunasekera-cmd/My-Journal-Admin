alter table public.travel_bucket_list
  add column if not exists published_patreon_at timestamptz null;

comment on column public.travel_bucket_list.published_patreon_at is
  'Timestamp when the Patreon post composer was opened and the article/cover were prepared from the admin portal; manual publication is not automatically verified.';
