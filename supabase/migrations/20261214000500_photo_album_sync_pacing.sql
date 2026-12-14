-- Increase the browser-initiated photo album sync pace to six starts per
-- Colombo day, with at least one hour between album starts.

do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select constraint_row.conname
    from pg_constraint as constraint_row
    where constraint_row.conrelid = 'public.photo_album_sync_schedule'::regclass
      and constraint_row.contype = 'c'
      and pg_get_constraintdef(constraint_row.oid) ilike '%daily_sync_count%'
  loop
    execute format(
      'alter table public.photo_album_sync_schedule drop constraint %I',
      v_constraint.conname
    );
  end loop;
end;
$$;

alter table public.photo_album_sync_schedule
  add constraint photo_album_sync_schedule_daily_sync_count_check
  check (daily_sync_count between 0 and 6);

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

  if v_count >= 6 then
    v_next_allowed_at := greatest(
      ((v_today + 1)::timestamp without time zone) at time zone 'Asia/Colombo',
      coalesce(v_schedule.last_sync_at + interval '1 hour', '-infinity'::timestamptz)
    );
    return jsonb_build_object(
      'allowed', false,
      'reason', 'daily_limit',
      'daily_count', v_count,
      'daily_limit', 6,
      'minimum_interval_hours', 1,
      'next_allowed_at', v_next_allowed_at
    );
  end if;

  if v_schedule.last_sync_at is not null
     and v_now < v_schedule.last_sync_at + interval '1 hour' then
    v_next_allowed_at := v_schedule.last_sync_at + interval '1 hour';
    return jsonb_build_object(
      'allowed', false,
      'reason', 'interval',
      'daily_count', v_count,
      'daily_limit', 6,
      'minimum_interval_hours', 1,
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
    'daily_limit', 6,
    'minimum_interval_hours', 1,
    'next_allowed_at', v_now + interval '1 hour'
  );
end;
$$;

revoke all on function public.reserve_photo_album_sync(uuid) from public, anon, authenticated;
grant execute on function public.reserve_photo_album_sync(uuid) to anon, authenticated;

create or replace function public.get_photo_album_sync_status()
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'last_sync_at', schedule.last_sync_at,
    'last_location_id', schedule.last_location_id,
    'daily_count', case
      when schedule.colombo_sync_date = (now() at time zone 'Asia/Colombo')::date
        then schedule.daily_sync_count
      else 0
    end,
    'daily_limit', 6,
    'minimum_interval_hours', 1,
    'next_allowed_at', case
      when schedule.last_sync_at is null then null
      when schedule.colombo_sync_date = (now() at time zone 'Asia/Colombo')::date
        and schedule.daily_sync_count >= 6
        then greatest(
          (((now() at time zone 'Asia/Colombo')::date + 1)::timestamp without time zone)
            at time zone 'Asia/Colombo',
          schedule.last_sync_at + interval '1 hour'
        )
      else schedule.last_sync_at + interval '1 hour'
    end
  )
  from public.photo_album_sync_schedule as schedule
  where schedule.schedule_id = 1;
$$;

revoke all on function public.get_photo_album_sync_status() from public;
grant execute on function public.get_photo_album_sync_status() to anon, authenticated;

notify pgrst, 'reload schema';
