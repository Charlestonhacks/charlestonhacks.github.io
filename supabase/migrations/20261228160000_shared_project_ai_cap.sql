-- Keep a single 150-request daily project cap across Discover and newsletters,
-- while preserving separate per-member allowances for each feature.
CREATE OR REPLACE FUNCTION public.newsletter_reserve_ai(p_actor uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE d date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(782319, 2);
  IF p_actor IS NULL THEN RETURN false; END IF;
  DELETE FROM public.newsletter_ai_usage WHERE day < d;
  IF (
    (SELECT COALESCE(SUM(requests), 0) FROM public.discover_ai_usage WHERE day = d) +
    (SELECT COALESCE(SUM(requests), 0) FROM public.newsletter_ai_usage WHERE day = d)
  ) >= 150 THEN
    RETURN false;
  END IF;
  INSERT INTO public.newsletter_ai_usage(day, user_id, requests, last_at)
  VALUES (d, p_actor, 1, now())
  ON CONFLICT (day, user_id) DO UPDATE
    SET requests = public.newsletter_ai_usage.requests + 1, last_at = now()
    WHERE public.newsletter_ai_usage.requests < 8
      AND (public.newsletter_ai_usage.last_at IS NULL OR public.newsletter_ai_usage.last_at < now() - interval '15 seconds');
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.newsletter_release_ai(p_actor uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE d date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(782319, 2);
  IF p_actor IS NULL THEN RETURN false; END IF;
  UPDATE public.newsletter_ai_usage
     SET requests = requests - 1
   WHERE day = d AND user_id = p_actor AND requests > 0;
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM public.newsletter_ai_usage WHERE day = d AND user_id = p_actor AND requests = 0;
  RETURN true;
END;
$function$;

-- Make Discover's existing reservation enforce the same combined project cap.
CREATE OR REPLACE FUNCTION public.discover_reserve_ai(p_actor uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE d date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(782319, 2);
  IF p_actor IS NULL THEN RETURN false; END IF;
  DELETE FROM public.discover_ai_usage WHERE day < d;
  IF (
    (SELECT COALESCE(SUM(requests), 0) FROM public.discover_ai_usage WHERE day = d) +
    (SELECT COALESCE(SUM(requests), 0) FROM public.newsletter_ai_usage WHERE day = d)
  ) >= 150 THEN
    RETURN false;
  END IF;
  INSERT INTO public.discover_ai_usage(day, user_id, requests, last_at)
  VALUES (d, p_actor, 1, now())
  ON CONFLICT (day, user_id) DO UPDATE
    SET requests = public.discover_ai_usage.requests + 1, last_at = now()
    WHERE public.discover_ai_usage.requests < 8
      AND public.discover_ai_usage.last_at < now() - interval '15 seconds';
  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.newsletter_reserve_ai(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.newsletter_release_ai(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.discover_reserve_ai(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.newsletter_reserve_ai(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.newsletter_release_ai(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.discover_reserve_ai(uuid) TO service_role;
