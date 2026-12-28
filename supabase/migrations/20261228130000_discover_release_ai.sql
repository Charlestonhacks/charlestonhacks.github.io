CREATE OR REPLACE FUNCTION public.discover_release_ai(p_actor uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  d date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(782319, 2);
  IF p_actor IS NULL THEN
    RETURN false;
  END IF;
  UPDATE public.discover_ai_usage
     SET requests = requests - 1
   WHERE day = d AND user_id = p_actor AND requests > 0;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  DELETE FROM public.discover_ai_usage
   WHERE day = d AND user_id = p_actor AND requests = 0;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.discover_release_ai(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.discover_release_ai(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.discover_release_ai(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.discover_release_ai(uuid) TO service_role;
