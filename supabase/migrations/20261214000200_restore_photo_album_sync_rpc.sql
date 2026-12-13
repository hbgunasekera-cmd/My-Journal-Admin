-- Install the database reservation RPC used by the Admin app's album sync.
-- This is incremental so it still runs if the earlier migration was marked
-- applied before the function reached the production schema.

alter table public.travel_bucket_list
  add column if not exists supabase_album_sync_attempted_at timestamptz null;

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
set search_path = pg_catalog, public, pg_temp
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

notify pgrst, 'reload schema';
