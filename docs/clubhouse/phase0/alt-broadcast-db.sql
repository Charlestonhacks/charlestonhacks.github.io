-- Clubhouse presence permission suite. DISPOSABLE LOCAL DATABASE ONLY.
-- Calls the production realtime.authorize() exactly as the Realtime server does on join
-- and on every access-token refresh, so "read"/"write" below are what a socket would get.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', msg; END IF; RAISE NOTICE 'ok  %', msg; END $$;
-- Read/write decisions for broadcast and presence on a topic, for a role and user.
CREATE OR REPLACE FUNCTION pg_temp.authz(p_role text, p_sub text, p_topic text DEFAULT 'clubhouse:presence')
RETURNS TABLE (read_b boolean, read_p boolean, write_b boolean, write_p boolean) LANGUAGE sql AS $$
  SELECT a.read_allowed[1], a.read_allowed[2], a.write_allowed[1], a.write_allowed[2]
  FROM realtime.authorize(p_role, p_topic,
         json_build_object('role', p_role, 'sub', nullif(p_sub, ''))::text, coalesce(p_sub, ''), '{}',
         ARRAY['broadcast', 'presence'], ARRAY['broadcast', 'presence']) AS a $$;
CREATE OR REPLACE FUNCTION pg_temp.as_user(p_sub text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', coalesce(p_sub, ''), false) $$;
CREATE OR REPLACE FUNCTION pg_temp.rows(p_cid uuid) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM realtime.messages WHERE topic = 'clubhouse:presence' AND payload->>'cid' = p_cid::text $$;

-- Fixtures: two active members, one disabled, one signed-in account without a profile.
INSERT INTO public.community (id, user_id, name, is_disabled) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-00000000000a', 'Ada Test', false),
  ('c0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000b', 'Ben Test', false),
  ('c0000000-0000-4000-8000-00000000000d', 'd0000000-0000-4000-8000-00000000000d', 'Dee Disabled', true);
\set ADA 'a0000000-0000-4000-8000-00000000000a'
\set BEN 'b0000000-0000-4000-8000-00000000000b'
\set DEE 'd0000000-0000-4000-8000-00000000000d'
\set NOPROFILE 'e0000000-0000-4000-8000-00000000000e'

\echo '-- Private-channel authorization'
SELECT pg_temp.ok((SELECT NOT read_b AND NOT read_p AND NOT write_b AND NOT write_p FROM pg_temp.authz('anon', '')), 'visitor (anon) can neither receive nor send');
SELECT pg_temp.ok((SELECT NOT read_b AND NOT write_b FROM pg_temp.authz('authenticated', :'NOPROFILE')), 'signed in without a profile: no access');
SELECT pg_temp.ok((SELECT NOT read_b AND NOT write_b FROM pg_temp.authz('authenticated', :'DEE')), 'disabled member: no access');
SELECT pg_temp.ok((SELECT NOT read_b FROM pg_temp.authz('authenticated', :'ADA')), 'active member exploring invisibly does not receive presence');

\echo '-- Announcing (server-authored identity)'
SET ROLE authenticated; SELECT pg_temp.as_user(:'ADA');
SELECT pg_temp.ok((public.clubhouse_presence_announce('11111111-1111-4111-8111-111111111111', 'lounge', 'here')->>'ok')::boolean, 'active member can announce');
RESET ROLE;
SELECT pg_temp.ok((SELECT payload->>'cid' = 'c0000000-0000-4000-8000-00000000000a' AND payload->>'name' = 'Ada Test'
                          AND payload->>'room' = 'lounge' AND private AND extension = 'broadcast'
                          AND expires_at BETWEEN (now() AT TIME ZONE 'utc') + interval '4 minutes 55 seconds' AND (now() AT TIME ZONE 'utc') + interval '5 minutes 5 seconds'
                   FROM realtime.messages WHERE topic = 'clubhouse:presence' ORDER BY inserted_at DESC LIMIT 1),
  'row carries the caller''s own id and profile name, private, expiring in 5 minutes');
SELECT pg_temp.ok((SELECT read_b AND NOT read_p AND NOT write_b AND NOT write_p FROM pg_temp.authz('authenticated', :'ADA')),
  'visible member receives broadcasts; cannot send broadcasts or presence from the browser');
SELECT pg_temp.ok((SELECT NOT read_b FROM pg_temp.authz('authenticated', :'ADA', 'clubhouse:other')), 'access is scoped to clubhouse:presence only');
SELECT pg_temp.ok((SELECT NOT read_b FROM pg_temp.authz('authenticated', :'ADA', 'bbs_messages_channel')), 'BBS topic unaffected');
SELECT pg_temp.ok((SELECT NOT read_b FROM pg_temp.authz('authenticated', :'BEN')), 'reciprocity: an invisible member still cannot receive');

\echo '-- Spoofing'
SET ROLE authenticated; SELECT pg_temp.as_user(:'ADA');
SET client_min_messages = error;  -- realtime.send logs a WARNING when RLS refuses it
SELECT realtime.send(jsonb_build_object('cid', 'c0000000-0000-4000-8000-00000000000b', 'name', 'Ben Test', 'room', 'roof', 'state', 'here', 'session', gen_random_uuid()), 'presence', 'clubhouse:presence', true);
SET client_min_messages = notice;
DO $$ BEGIN
  INSERT INTO realtime.messages (topic, extension, event, private, payload)
  VALUES ('clubhouse:presence', 'broadcast', 'presence', true, '{"cid":"c0000000-0000-4000-8000-00000000000b","name":"Ben Test","state":"here"}');
  RAISE EXCEPTION 'FAIL: direct insert as a member succeeded';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  direct insert into realtime.messages refused by RLS';
END $$;
RESET ROLE;
SELECT pg_temp.ok(pg_temp.rows('c0000000-0000-4000-8000-00000000000b') = 0, 'member cannot appear as another member via realtime.send or insert');
SELECT pg_temp.ok((SELECT count(*) = 0 FROM pg_proc WHERE proname = 'clubhouse_presence_announce' AND pg_get_function_identity_arguments(oid) ~ '(cid|name)'),
  'announce accepts no identity or name argument');

\echo '-- Multiple tabs and rate limits'
SET ROLE authenticated; SELECT pg_temp.as_user(:'ADA');
SELECT pg_temp.ok(NOT (public.clubhouse_presence_announce('11111111-1111-4111-8111-111111111111', 'lobby', 'here')->>'ok')::boolean, 'same tab within 3 seconds is throttled');
SELECT pg_temp.ok((public.clubhouse_presence_announce('22222222-2222-4222-8222-222222222222', 'sandbox', 'here')->>'ok')::boolean, 'a second tab can announce');
SELECT pg_temp.ok((public.clubhouse_presence_announce('11111111-1111-4111-8111-111111111111', 'lounge', 'leave')->>'ok')::boolean, 'leave is never throttled');
RESET ROLE;
SELECT pg_temp.ok((SELECT read_b FROM pg_temp.authz('authenticated', :'ADA')), 'one tab leaving keeps the member visible while another tab is here');
SET ROLE authenticated; SELECT pg_temp.as_user(:'ADA');
SELECT pg_temp.ok((public.clubhouse_presence_announce('22222222-2222-4222-8222-222222222222', 'sandbox', 'leave')->>'ok')::boolean, 'second tab leaves');
RESET ROLE;
SELECT pg_temp.ok((SELECT NOT read_b FROM pg_temp.authz('authenticated', :'ADA')), 'after every tab leaves, the member stops receiving at next join or token refresh');

SET ROLE authenticated; SELECT pg_temp.as_user(:'ADA');
DO $$ BEGIN
  PERFORM public.clubhouse_presence_announce(gen_random_uuid(), 'parking lot', 'here');
  RAISE EXCEPTION 'FAIL: invalid room accepted';
EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'ok  only the seven virtual rooms are accepted';
END $$;
DO $$ BEGIN
  PERFORM public.clubhouse_presence_announce(gen_random_uuid(), 'lounge', 'sleeping');
  RAISE EXCEPTION 'FAIL: invalid state accepted';
EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'ok  only here/leave are accepted';
END $$;
DO $$ DECLARE r jsonb; n int := 0; BEGIN
  FOR i IN 1..45 LOOP r := public.clubhouse_presence_announce(gen_random_uuid(), 'roof', 'here'); IF (r->>'ok')::boolean THEN n := n + 1; END IF; END LOOP;
  IF n > 40 THEN RAISE EXCEPTION 'FAIL: per-member cap allowed %', n; END IF;
  RAISE NOTICE 'ok  per-member cap holds (% accepted of 45 tab announcements)', n;
END $$;
RESET ROLE;

\echo '-- Revocation, sign-out and expiry'
SET ROLE authenticated; SELECT pg_temp.as_user(:'BEN');
SELECT pg_temp.ok((public.clubhouse_presence_announce('33333333-3333-4333-8333-333333333333', 'workshop', 'here')->>'ok')::boolean, 'Ben announces');
RESET ROLE;
SELECT pg_temp.ok((SELECT read_b FROM pg_temp.authz('authenticated', :'BEN')), 'Ben receives while visible');
UPDATE public.community SET is_disabled = true WHERE user_id = :'BEN';
SELECT pg_temp.ok((SELECT NOT read_b FROM pg_temp.authz('authenticated', :'BEN')), 'disabling Ben denies him at the next join or token refresh');
SET ROLE authenticated; SELECT pg_temp.as_user(:'BEN');
DO $$ BEGIN
  PERFORM public.clubhouse_presence_announce(gen_random_uuid(), 'workshop', 'here');
  RAISE EXCEPTION 'FAIL: disabled member could announce';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  disabled member cannot announce (immediate)';
END $$;
SELECT pg_temp.as_user('');
DO $$ BEGIN
  PERFORM public.clubhouse_presence_announce(gen_random_uuid(), 'lobby', 'here');
  RAISE EXCEPTION 'FAIL: signed-out caller could announce';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  signed-out caller cannot announce';
END $$;
RESET ROLE;
SET ROLE anon;
DO $$ BEGIN
  PERFORM public.clubhouse_presence_announce(gen_random_uuid(), 'lobby', 'here');
  RAISE EXCEPTION 'FAIL: anon could execute announce';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  anon cannot execute announce';
END $$;
RESET ROLE;
UPDATE public.community SET is_disabled = false WHERE user_id = :'BEN';

-- A member whose only announcement has expired is not visible, and it is not replayable.
INSERT INTO realtime.messages (topic, extension, event, private, payload, inserted_at, expires_at) VALUES
  ('clubhouse:presence', 'broadcast', 'presence', true,
   '{"cid":"c0000000-0000-4000-8000-00000000000f","name":"Old Visit","room":"roof","state":"here","session":"44444444-4444-4444-8444-444444444444"}',
   (now() AT TIME ZONE 'utc') - interval '5 minutes 30 seconds', (now() AT TIME ZONE 'utc') - interval '30 seconds');
SELECT pg_temp.ok(NOT private.clubhouse_presence_visible('c0000000-0000-4000-8000-00000000000f'),
  'an expired announcement does not make a member visible (closed tab or crash ages out in 5 minutes)');
SELECT pg_temp.ok((SELECT count(*) FROM realtime.messages m
                   WHERE m.topic = 'clubhouse:presence' AND m.payload->>'session' = '44444444-4444-4444-8444-444444444444'
                     AND COALESCE(m.expires_at, 'infinity'::timestamp) > (now() AT TIME ZONE 'utc')) = 0,
  'Realtime replay filter (expires_at) excludes the expired announcement');

\echo '-- Table reads outside a Realtime join'
SET ROLE authenticated; SELECT pg_temp.as_user(:'ADA');
SELECT pg_temp.ok(public.clubhouse_presence_announce(gen_random_uuid(), 'porch', 'here') IS NOT NULL, 'Ada visible again');
SELECT pg_temp.ok((SELECT count(*) FROM realtime.messages) = 0, 'a direct table read (as through the Data API) returns nothing without the Realtime topic context');
RESET ROLE;

\echo '-- Clubhouse-wide ceiling'
INSERT INTO realtime.messages (topic, extension, event, private, payload, expires_at)
SELECT 'clubhouse:presence', 'broadcast', 'presence', true, jsonb_build_object('cid', gen_random_uuid(), 'state', 'here', 'session', gen_random_uuid()),
       (now() AT TIME ZONE 'utc') + interval '5 minutes' FROM generate_series(1, 300);
SET ROLE authenticated; SELECT pg_temp.as_user(:'BEN');
SELECT pg_temp.ok(NOT (public.clubhouse_presence_announce(gen_random_uuid(), 'lobby', 'here')->>'ok')::boolean, 'global ceiling of 300 updates per minute holds');
RESET ROLE;

\echo '-- Cost of one announcement with a busy messages table'
INSERT INTO realtime.messages (topic, extension, event, private, payload, inserted_at)
SELECT 'other:topic:' || (i % 50), 'broadcast', 'x', false, '{}'::jsonb, (now() AT TIME ZONE 'utc') - (i || ' seconds')::interval
FROM generate_series(1, 50000) AS i;
ANALYZE realtime.messages;
DELETE FROM realtime.messages WHERE topic = 'clubhouse:presence' AND payload ? 'cid' AND payload->>'name' IS NULL;
DO $$ DECLARE t0 timestamptz; ms numeric; BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-00000000000b', true);
  t0 := clock_timestamp();
  PERFORM public.clubhouse_presence_announce(gen_random_uuid(), 'lobby', 'here');
  ms := extract(epoch FROM clock_timestamp() - t0) * 1000;
  IF ms > 50 THEN RAISE EXCEPTION 'FAIL: announce took % ms', round(ms, 1); END IF;
  RAISE NOTICE 'ok  announce with 50,000 unrelated rows: % ms', round(ms, 2);
END $$;
