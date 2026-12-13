-- Repair Photo Albums Storage permissions and enforce at most three sync
-- sessions per Colombo day, with a two-hour minimum interval between starts.

-- Storage policies are required even though Photo Albums is a public bucket.
-- This client uses the public Supabase key, so Storage sees role anon.
drop policy if exists "Allow Photo Albums marker uploads" on storage.objects;
drop policy if exists "Allow Photo Albums uploads" on storage.objects;

create policy "Allow Photo Albums uploads"
on storage.objects
for insert
to anon
with check (
  bucket_id = 'Photo Albums'
  and name ~ '^[a-z0-9][a-z0-9-]{0,119}/(album[.]json|Cover Photo[.](jpg|jpeg|png|webp|gif|avif)|cover[.](jpg|jpeg|png|webp|gif|avif)|photo-[0-9]{1,6}[.](jpg|jpeg|png|webp|gif|avif))$'
);

-- The cover editor overwrites the deterministic Cover Photo object when its
-- source URL changes. Keep that access limited to recognized album file paths.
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

alter table public.travel_bucket_list
  add column if not exists supabase_album_sync_attempted_at timestamptz null;

-- Remove the old one-album-per-day limit. The singleton row and RPC below
-- serialize reservations across tabs and browsers.
drop index if exists public.idx_travel_bucket_list_one_photo_album_sync_per_colombo_day;

create table if not exists public.photo_album_sync_schedule (
  schedule_id smallint primary key default 1 check (schedule_id = 1),
  last_sync_at timestamptz null,
  colombo_sync_date date null,
  daily_sync_count integer not null default 0 check (daily_sync_count between 0 and 3),
  last_location_id uuid null references public.travel_bucket_list(id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.photo_album_sync_schedule (schedule_id)
values (1)
on conflict (schedule_id) do nothing;

alter table public.photo_album_sync_schedule enable row level security;
revoke all on table public.photo_album_sync_schedule from public, anon, authenticated;

create or replace function public.reserve_photo_album_sync(p_location_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now at time zone 'Asia/Colombo')::date;
  v_schedule public.photo_album_sync_schedule%rowtype;
  v_count integer;
  v_next_allowed_at timestamptz;
  v_location_id uuid;
begin
  if p_location_id is null then
    return jsonb_build_object('allowed', false, 'reason', 'invalid_location');
  end if;

  if not exists (
    select 1 from public.travel_bucket_list where id = p_location_id
  ) then
    return jsonb_build_object('allowed', false, 'reason', 'location_not_found');
  end if;

  select * into v_schedule
  from public.photo_album_sync_schedule
  where schedule_id = 1
  for update;

  if not found then
    insert into public.photo_album_sync_schedule (schedule_id)
    values (1)
    on conflict (schedule_id) do nothing;
    select * into v_schedule
    from public.photo_album_sync_schedule
    where schedule_id = 1
    for update;
  end if;

  v_count := case
    when v_schedule.colombo_sync_date = v_today then v_schedule.daily_sync_count
    else 0
  end;

  if v_count >= 3 then
    v_next_allowed_at := greatest(
      ((v_today + 1)::timestamp without time zone) at time zone 'Asia/Colombo',
      coalesce(v_schedule.last_sync_at + interval '2 hours', '-infinity'::timestamptz)
    );
    return jsonb_build_object(
      'allowed', false,
      'reason', 'daily_limit',
      'daily_count', v_count,
      'daily_limit', 3,
      'minimum_interval_hours', 2,
      'next_allowed_at', v_next_allowed_at
    );
  end if;

  if v_schedule.last_sync_at is not null
     and v_now < v_schedule.last_sync_at + interval '2 hours' then
    v_next_allowed_at := v_schedule.last_sync_at + interval '2 hours';
    return jsonb_build_object(
      'allowed', false,
      'reason', 'interval',
      'daily_count', v_count,
      'daily_limit', 3,
      'minimum_interval_hours', 2,
      'next_allowed_at', v_next_allowed_at
    );
  end if;

  update public.travel_bucket_list
  set supabase_album_sync_attempted_at = v_now
  where id = p_location_id
  returning id into v_location_id;

  if v_location_id is null then
    return jsonb_build_object('allowed', false, 'reason', 'location_not_found');
  end if;

  update public.photo_album_sync_schedule
  set last_sync_at = v_now,
      colombo_sync_date = v_today,
      daily_sync_count = v_count + 1,
      last_location_id = p_location_id,
      updated_at = v_now
  where schedule_id = 1;

  return jsonb_build_object(
    'allowed', true,
    'reason', 'reserved',
    'location_id', p_location_id,
    'synced_at', v_now,
    'daily_count', v_count + 1,
    'daily_limit', 3,
    'minimum_interval_hours', 2,
    'next_allowed_at', v_now + interval '2 hours'
  );
end;
$$;

revoke all on function public.reserve_photo_album_sync(uuid) from public, anon, authenticated;
grant execute on function public.reserve_photo_album_sync(uuid) to anon, authenticated;

-- Make the RPC visible immediately to PostgREST after the SQL is applied.
notify pgrst, 'reload schema';
