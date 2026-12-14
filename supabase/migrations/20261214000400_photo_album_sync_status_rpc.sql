-- Expose a read-only summary so the Automation tab can show persistent sync
-- progress after Admin is reopened. The scheduler table itself stays private.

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
