-- Clubhouse opt-in presence: server-authored, members only. PHASE 0 DRAFT FOR REVIEW.
-- Not applied anywhere. On approval this file, its rollback and its tests move into
-- innovation-engine supabase/sql/migrations, supabase/sql/rollback and scripts/tests
-- (CI runs them in run-db-tests.sh), and a database owner applies it there.
--
-- What it does
--   * Active members announce their own Clubhouse room through one SECURITY DEFINER
--     function. The database, not the browser, writes their community id and name.
--   * Announcements are Realtime broadcasts on the PRIVATE topic clubhouse:presence,
--     with a 5-minute expires_at, so replay shows only current visitors.
--   * Members may receive that topic only while their own latest announcement says
--     they are visible (reciprocity). Nobody may send on it from a browser.
-- What it does not do
--   * No new tables, no project setting changes, no anon access, no chat, no guests.
--   * Touches no BBS, Innovation Engine or Nearify table or policy. Other topics are unaffected.
-- Depends on private.current_active_community_id() and private.current_active_community_name(),
-- both deployed (verified read-only, 14 December 2026).

BEGIN;

-- True when the member has at least one session whose latest unexpired announcement is "here".
CREATE OR REPLACE FUNCTION private.clubhouse_presence_visible(p_cid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT p_cid IS NOT NULL AND EXISTS (
    SELECT 1
    FROM (
      SELECT DISTINCT ON (m.payload->>'session') m.payload->>'state' AS state
      FROM realtime.messages AS m
      WHERE m.topic = 'clubhouse:presence'
        AND m.extension = 'broadcast'
        AND m.private
        AND m.inserted_at > (now() AT TIME ZONE 'utc') - interval '6 minutes'
        AND COALESCE(m.expires_at, 'infinity'::timestamp) > (now() AT TIME ZONE 'utc')
        AND m.payload->>'cid' = p_cid::text
      ORDER BY m.payload->>'session', m.inserted_at DESC
    ) AS latest
    WHERE latest.state = 'here'
  );
$function$;
REVOKE ALL ON FUNCTION private.clubhouse_presence_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.clubhouse_presence_visible(uuid) TO authenticated;

-- Receive only. There is intentionally no INSERT policy for this topic.
CREATE POLICY clubhouse_presence_visible_member_read
  ON realtime.messages
  FOR SELECT
  TO authenticated
  USING (
    (SELECT realtime.topic()) = 'clubhouse:presence'
    AND topic = 'clubhouse:presence'
    AND extension = 'broadcast'
    AND private.clubhouse_presence_visible((SELECT private.current_active_community_id()))
  );

-- The only way to appear. Identity and name come from the caller's own active profile.
CREATE OR REPLACE FUNCTION public.clubhouse_presence_announce(p_session uuid, p_room text, p_state text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_cid uuid := private.current_active_community_id();
  v_now timestamp := now() AT TIME ZONE 'utc';
BEGIN
  IF v_cid IS NULL THEN
    RAISE EXCEPTION 'An active CharlestonHacks member profile is required' USING ERRCODE = '42501';
  END IF;
  IF p_session IS NULL
     OR p_room IS NULL OR p_room NOT IN ('porch', 'lobby', 'lounge', 'workshop', 'sandbox', 'roof', 'cellar')
     OR p_state IS NULL OR p_state NOT IN ('here', 'leave') THEN
    RAISE EXCEPTION 'Invalid presence update' USING ERRCODE = '22023';
  END IF;

  -- One "here" per tab every 3 seconds. "leave" is never throttled.
  IF p_state = 'here' AND EXISTS (
    SELECT 1 FROM realtime.messages AS m
    WHERE m.topic = 'clubhouse:presence' AND m.inserted_at > v_now - interval '3 seconds'
      AND m.payload->>'cid' = v_cid::text AND m.payload->>'session' = p_session::text) THEN
    RETURN jsonb_build_object('ok', false, 'retry_after_ms', 3000);
  END IF;
  -- Per member across tabs: 40 updates per 10 minutes.
  IF (SELECT count(*) FROM realtime.messages AS m
      WHERE m.topic = 'clubhouse:presence' AND m.inserted_at > v_now - interval '10 minutes'
        AND m.payload->>'cid' = v_cid::text) >= 40 THEN
    RETURN jsonb_build_object('ok', false, 'retry_after_ms', 60000);
  END IF;
  -- Whole Clubhouse: 300 updates per minute, a ceiling that protects the free-plan quota.
  IF (SELECT count(*) FROM realtime.messages AS m
      WHERE m.topic = 'clubhouse:presence' AND m.inserted_at > v_now - interval '1 minute') >= 300 THEN
    RETURN jsonb_build_object('ok', false, 'retry_after_ms', 30000);
  END IF;

  INSERT INTO realtime.messages (topic, extension, event, private, payload, expires_at)
  VALUES (
    'clubhouse:presence', 'broadcast', 'presence', true,
    jsonb_build_object(
      'v', 1,
      'cid', v_cid,
      'name', private.current_active_community_name(),
      'room', p_room,
      'state', p_state,
      'session', p_session,
      'at', to_char(v_now, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
    v_now + interval '5 minutes');

  RETURN jsonb_build_object('ok', true);
END;
$function$;
REVOKE ALL ON FUNCTION public.clubhouse_presence_announce(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clubhouse_presence_announce(uuid, text, text) TO authenticated;

COMMIT;
