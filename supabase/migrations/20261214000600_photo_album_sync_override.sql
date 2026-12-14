-- Keep six album starts per Colombo day as the default. A deliberate manual
-- override may raise the current day's cap to twelve. The one-hour spacing
-- and sequential per-photo delay remain unchanged.

DO $$
DECLARE
  v_constraint record;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.photo_album_sync_schedule'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%daily_sync_count%'
  LOOP
    EXECUTE format(
      'ALTER TABLE public.photo_album_sync_schedule DROP CONSTRAINT %I',
      v_constraint.conname
    );
  END LOOP;
END;
$$;

ALTER TABLE public.photo_album_sync_schedule
  ADD CONSTRAINT photo_album_sync_schedule_daily_sync_count_check
  CHECK (daily_sync_count BETWEEN 0 AND 12);

ALTER TABLE public.photo_album_sync_schedule
  ADD COLUMN IF NOT EXISTS daily_sync_limit integer NOT NULL DEFAULT 6;

ALTER TABLE public.photo_album_sync_schedule
  ALTER COLUMN daily_sync_limit SET DEFAULT 6,
  ALTER COLUMN daily_sync_limit SET NOT NULL;

DO $$
DECLARE
  v_constraint record;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.photo_album_sync_schedule'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%daily_sync_limit%'
  LOOP
    EXECUTE format(
      'ALTER TABLE public.photo_album_sync_schedule DROP CONSTRAINT %I',
      v_constraint.conname
    );
  END LOOP;
END;
$$;

ALTER TABLE public.photo_album_sync_schedule
  ADD CONSTRAINT photo_album_sync_schedule_daily_sync_limit_check
  CHECK (daily_sync_limit BETWEEN 6 AND 12);

INSERT INTO public.photo_album_sync_schedule (schedule_id)
VALUES (1)
ON CONFLICT (schedule_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public._reserve_photo_album_sync(
  p_location_id uuid,
  p_requested_daily_limit integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now AT TIME ZONE 'Asia/Colombo')::date;
  v_schedule public.photo_album_sync_schedule%rowtype;
  v_count integer;
  v_daily_limit integer;
  v_next_allowed_at timestamptz;
  v_location_id uuid;
BEGIN
  IF p_requested_daily_limit NOT BETWEEN 6 AND 12 THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'invalid_daily_limit');
  END IF;

  IF p_location_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.travel_bucket_list WHERE id = p_location_id
  ) THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'location_not_found');
  END IF;

  SELECT * INTO v_schedule
  FROM public.photo_album_sync_schedule
  WHERE schedule_id = 1
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.photo_album_sync_schedule (schedule_id)
    VALUES (1)
    ON CONFLICT (schedule_id) DO NOTHING;

    SELECT * INTO v_schedule
    FROM public.photo_album_sync_schedule
    WHERE schedule_id = 1
    FOR UPDATE;
  END IF;

  v_count := CASE
    WHEN v_schedule.colombo_sync_date = v_today THEN v_schedule.daily_sync_count
    ELSE 0
  END;
  v_daily_limit := CASE
    WHEN v_schedule.colombo_sync_date = v_today
      THEN GREATEST(v_schedule.daily_sync_limit, p_requested_daily_limit)
    ELSE p_requested_daily_limit
  END;

  -- Persist today's selected cap. The normal one-argument RPC requests six;
  -- once manually raised, the cap stays raised until the next Colombo day.
  UPDATE public.photo_album_sync_schedule
  SET colombo_sync_date = v_today,
      daily_sync_count = v_count,
      daily_sync_limit = v_daily_limit,
      updated_at = v_now
  WHERE schedule_id = 1;

  IF v_count >= v_daily_limit THEN
    v_next_allowed_at := GREATEST(
      ((v_today + 1)::timestamp without time zone) AT TIME ZONE 'Asia/Colombo',
      COALESCE(v_schedule.last_sync_at + interval '1 hour', '-infinity'::timestamptz)
    );
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'daily_limit',
      'daily_count', v_count,
      'daily_limit', v_daily_limit,
      'minimum_interval_hours', 1,
      'next_allowed_at', v_next_allowed_at
    );
  END IF;

  IF v_schedule.last_sync_at IS NOT NULL
     AND v_now < v_schedule.last_sync_at + interval '1 hour' THEN
    v_next_allowed_at := v_schedule.last_sync_at + interval '1 hour';
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'interval',
      'daily_count', v_count,
      'daily_limit', v_daily_limit,
      'minimum_interval_hours', 1,
      'next_allowed_at', v_next_allowed_at
    );
  END IF;

  UPDATE public.travel_bucket_list
  SET supabase_album_sync_attempted_at = v_now
  WHERE id = p_location_id
  RETURNING id INTO v_location_id;

  IF v_location_id IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'location_not_found');
  END IF;

  UPDATE public.photo_album_sync_schedule
  SET last_sync_at = v_now,
      colombo_sync_date = v_today,
      daily_sync_count = v_count + 1,
      daily_sync_limit = v_daily_limit,
      last_location_id = p_location_id,
      updated_at = v_now
  WHERE schedule_id = 1;

  RETURN jsonb_build_object(
    'allowed', true,
    'reason', 'reserved',
    'location_id', p_location_id,
    'synced_at', v_now,
    'daily_count', v_count + 1,
    'daily_limit', v_daily_limit,
    'minimum_interval_hours', 1,
    'next_allowed_at', v_now + interval '1 hour'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_photo_album_sync(p_location_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT public._reserve_photo_album_sync(p_location_id, 6);
$$;

CREATE OR REPLACE FUNCTION public.reserve_photo_album_sync_override(
  p_location_id uuid,
  p_daily_limit integer
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT public._reserve_photo_album_sync(p_location_id, p_daily_limit);
$$;

CREATE OR REPLACE FUNCTION public.get_photo_album_sync_status()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'last_sync_at', schedule.last_sync_at,
    'last_location_id', schedule.last_location_id,
    'daily_count', CASE
      WHEN schedule.colombo_sync_date = (now() AT TIME ZONE 'Asia/Colombo')::date
        THEN schedule.daily_sync_count
      ELSE 0
    END,
    'daily_limit', CASE
      WHEN schedule.colombo_sync_date = (now() AT TIME ZONE 'Asia/Colombo')::date
        THEN schedule.daily_sync_limit
      ELSE 6
    END,
    'minimum_interval_hours', 1,
    'next_allowed_at', CASE
      WHEN schedule.last_sync_at IS NULL THEN NULL
      WHEN schedule.colombo_sync_date = (now() AT TIME ZONE 'Asia/Colombo')::date
           AND schedule.daily_sync_count >= schedule.daily_sync_limit
        THEN GREATEST(
          (((now() AT TIME ZONE 'Asia/Colombo')::date + 1)::timestamp without time zone)
            AT TIME ZONE 'Asia/Colombo',
          schedule.last_sync_at + interval '1 hour'
        )
      ELSE schedule.last_sync_at + interval '1 hour'
    END
  )
  FROM public.photo_album_sync_schedule AS schedule
  WHERE schedule.schedule_id = 1;
$$;

REVOKE ALL ON FUNCTION public._reserve_photo_album_sync(uuid, integer)
  FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_photo_album_sync(uuid)
  FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_photo_album_sync_override(uuid, integer)
  FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_photo_album_sync_status()
  FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reserve_photo_album_sync(uuid)
  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_photo_album_sync_override(uuid, integer)
  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_photo_album_sync_status()
  TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
