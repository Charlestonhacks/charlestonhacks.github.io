-- Clubhouse opt-in presence: a minimal server-controlled registry. DRAFT FOR REVIEW.
-- Not applied anywhere. On approval this file, its rollback and its tests move into
-- innovation-engine supabase/sql/migrations, supabase/sql/rollback and scripts/tests
-- (CI runs them via run-db-tests.sh), and a database owner applies it there.
--
-- Design
--   * One UNLOGGED table in the private schema (not exposed by the Data API, no client grants).
--     Rows are current visibility only: one row per open, visible browser tab. No names,
--     no history columns. Unlogged rows are not WAL-logged, so they never reach replication
--     or point-in-time recovery, and they are emptied after a crash.
--   * Three SECURITY DEFINER functions are the only access path. Identity always comes from
--     the caller's session (auth.uid() -> active community profile). Names are read live
--     from public.community on every listing, so they are verified and current.
--   * Every call re-checks membership: a disabled member disappears and loses access on
--     their next poll (seconds), not at a token refresh.
--   * Invisible members (no live row) receive nothing.
--   * No Realtime: clients poll. Zero Realtime messages, nothing in realtime.messages.
-- Depends on private.current_active_community_id(), deployed (verified read-only, 14 Dec 2026).
-- Adds 1 table and 3 functions. Changes no existing table, policy, grant or setting.

BEGIN;

CREATE UNLOGGED TABLE private.clubhouse_presence (
  session_id   uuid PRIMARY KEY,
  community_id uuid NOT NULL REFERENCES public.community (id) ON DELETE CASCADE,
  room         text NOT NULL CHECK (room IN ('porch', 'lobby', 'lounge', 'workshop', 'sandbox', 'roof', 'cellar')),
  seen_at      timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX clubhouse_presence_member_idx ON private.clubhouse_presence (community_id);
CREATE INDEX clubhouse_presence_expiry_idx ON private.clubhouse_presence (expires_at);
ALTER TABLE private.clubhouse_presence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.clubhouse_presence FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE private.clubhouse_presence IS
  'Clubhouse opt-in visibility. Current state only; rows expire after 90 seconds without a heartbeat. No client access.';

-- Become (or stay) visible in a room. Called on opt-in, on room change and every 30 seconds.
CREATE OR REPLACE FUNCTION public.clubhouse_presence_heartbeat(p_session uuid, p_room text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_cid uuid := private.current_active_community_id();
BEGIN
  IF v_cid IS NULL THEN
    RAISE EXCEPTION 'An active CharlestonHacks member profile is required' USING ERRCODE = '42501';
  END IF;
  IF p_session IS NULL OR p_room IS NULL
     OR p_room NOT IN ('porch', 'lobby', 'lounge', 'workshop', 'sandbox', 'roof', 'cellar') THEN
    RAISE EXCEPTION 'Invalid presence update' USING ERRCODE = '22023';
  END IF;

  DELETE FROM private.clubhouse_presence WHERE expires_at <= now();

  -- A session id belongs to the member who created it.
  IF EXISTS (SELECT 1 FROM private.clubhouse_presence
             WHERE session_id = p_session AND community_id <> v_cid) THEN
    RAISE EXCEPTION 'Invalid presence update' USING ERRCODE = '22023';
  END IF;
  -- At most 5 visible tabs per member.
  IF NOT EXISTS (SELECT 1 FROM private.clubhouse_presence WHERE session_id = p_session)
     AND (SELECT count(*) FROM private.clubhouse_presence WHERE community_id = v_cid) >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_many_tabs');
  END IF;
  -- At most 200 visible tabs in the whole Clubhouse.
  IF NOT EXISTS (SELECT 1 FROM private.clubhouse_presence WHERE session_id = p_session)
     AND (SELECT count(*) FROM private.clubhouse_presence) >= 200 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'clubhouse_full');
  END IF;

  INSERT INTO private.clubhouse_presence AS p (session_id, community_id, room, seen_at, expires_at)
  VALUES (p_session, v_cid, p_room, now(), now() + interval '90 seconds')
  ON CONFLICT (session_id) DO UPDATE
    SET room = EXCLUDED.room, seen_at = EXCLUDED.seen_at, expires_at = EXCLUDED.expires_at
    WHERE p.community_id = v_cid;

  RETURN jsonb_build_object('ok', true, 'expires_in', 90);
END;
$function$;

-- Stop being visible from one tab, or from every tab when p_session is null.
-- Works for any signed-in account, including one that was just disabled.
CREATE OR REPLACE FUNCTION public.clubhouse_presence_leave(p_session uuid DEFAULT NULL)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
  DELETE FROM private.clubhouse_presence AS p
  USING public.community AS c
  WHERE c.id = p.community_id
    AND c.user_id = (SELECT auth.uid())
    AND (p_session IS NULL OR p.session_id = p_session);
$function$;

-- Who is visible, and where. Empty unless the caller is an active member who is visible.
-- p_known lets a client skip the list when nothing changed since its last poll.
CREATE OR REPLACE FUNCTION public.clubhouse_presence_list(p_known text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_cid uuid := private.current_active_community_id();
  v_people jsonb;
  v_tag text;
BEGIN
  IF v_cid IS NULL OR NOT EXISTS (
       SELECT 1 FROM private.clubhouse_presence
       WHERE community_id = v_cid AND expires_at > now()) THEN
    RETURN jsonb_build_object('visible', false, 'people', '[]'::jsonb);
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'room', x.room, 'you', x.you) ORDER BY x.you DESC, x.name), '[]'::jsonb)
  INTO v_people
  FROM (
    SELECT DISTINCT ON (p.community_id)
           c.name, p.room, (p.community_id = v_cid) AS you
    FROM private.clubhouse_presence AS p
    JOIN public.community AS c ON c.id = p.community_id
    WHERE p.expires_at > now()
      AND COALESCE(c.is_disabled, false) = false
    ORDER BY p.community_id, p.seen_at DESC
  ) AS x;

  v_tag := md5(v_people::text);
  IF p_known IS NOT NULL AND p_known = v_tag THEN
    RETURN jsonb_build_object('visible', true, 'tag', v_tag, 'unchanged', true);
  END IF;
  RETURN jsonb_build_object('visible', true, 'tag', v_tag, 'people', v_people);
END;
$function$;

REVOKE ALL ON FUNCTION public.clubhouse_presence_heartbeat(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clubhouse_presence_leave(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clubhouse_presence_list(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clubhouse_presence_heartbeat(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clubhouse_presence_leave(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clubhouse_presence_list(text) TO authenticated;

COMMIT;
