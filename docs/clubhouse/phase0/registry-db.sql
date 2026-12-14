-- Clubhouse presence registry permission suite. DISPOSABLE LOCAL DATABASE ONLY.
-- Each block runs as the role and user a PostgREST request would use (SET ROLE + JWT sub).
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', msg; END IF; RAISE NOTICE 'ok  %', msg; END $$;
CREATE OR REPLACE FUNCTION pg_temp.as_user(p_sub text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', coalesce(p_sub, ''), false) $$;
CREATE OR REPLACE FUNCTION pg_temp.names(j jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg((e->>'name') || '@' || (e->>'room'), ',' ORDER BY e->>'name'), '') FROM jsonb_array_elements(j->'people') e $$;
GRANT EXECUTE ON FUNCTION pg_temp.names(jsonb) TO authenticated;

INSERT INTO public.community (id, user_id, name, is_disabled) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-00000000000a', 'Ada Test', false),
  ('c0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000b', 'Ben Test', false),
  ('c0000000-0000-4000-8000-00000000000d', 'd0000000-0000-4000-8000-00000000000d', 'Dee Disabled', true);
\set ADA 'a0000000-0000-4000-8000-00000000000a'
\set BEN 'b0000000-0000-4000-8000-00000000000b'
\set DEE 'd0000000-0000-4000-8000-00000000000d'
\set NOPROFILE 'e0000000-0000-4000-8000-00000000000e'
\set S1 '11111111-1111-4111-8111-111111111111'
\set S2 '22222222-2222-4222-8222-222222222222'
\set SB '33333333-3333-4333-8333-333333333333'

\echo '-- Opt-in, and invisible members see nothing'
SET ROLE authenticated; SELECT pg_temp.as_user(:'ADA');
SELECT pg_temp.ok((SELECT NOT (r->>'visible')::boolean AND jsonb_array_length(r->'people') = 0 FROM public.clubhouse_presence_list() r), 'off by default: an active member is not visible and sees no one');
RESET ROLE;
SET ROLE anon;
DO $$ BEGIN PERFORM public.clubhouse_presence_list(); RAISE EXCEPTION 'FAIL: anon listed';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  visitors (anon) cannot call any presence function'; END $$;
RESET ROLE;
SET ROLE authenticated; SELECT pg_temp.as_user(:'NOPROFILE');
DO $$ BEGIN PERFORM public.clubhouse_presence_heartbeat(gen_random_uuid(), 'lobby'); RAISE EXCEPTION 'FAIL: profileless became visible';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  signed in without a profile cannot become visible'; END $$;
SELECT pg_temp.as_user(:'DEE');
DO $$ BEGIN PERFORM public.clubhouse_presence_heartbeat(gen_random_uuid(), 'lobby'); RAISE EXCEPTION 'FAIL: disabled became visible';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  disabled member cannot become visible'; END $$;

\echo '-- Verified names, virtual rooms'
SELECT pg_temp.as_user(:'ADA');
SELECT pg_temp.ok((public.clubhouse_presence_heartbeat(:'S1', 'lounge')->>'ok')::boolean, 'Ada opts in, in the lounge');
SELECT pg_temp.ok(pg_temp.names(public.clubhouse_presence_list()) = 'Ada Test@lounge', 'Ada sees herself with her profile name and virtual room');
SELECT pg_temp.as_user(:'BEN');
SELECT pg_temp.ok(pg_temp.names(public.clubhouse_presence_list()) = '', 'Ben, still invisible, cannot see Ada');
SELECT pg_temp.ok((public.clubhouse_presence_heartbeat(:'SB', 'workshop')->>'ok')::boolean, 'Ben opts in');
SELECT pg_temp.ok(pg_temp.names(public.clubhouse_presence_list()) = 'Ada Test@lounge,Ben Test@workshop', 'once visible, Ben sees Ada');
RESET ROLE;
UPDATE public.community SET name = 'Ada Lovelace' WHERE user_id = :'ADA';
SET ROLE authenticated; SELECT pg_temp.as_user(:'BEN');
SELECT pg_temp.ok(pg_temp.names(public.clubhouse_presence_list()) LIKE 'Ada Lovelace@lounge%', 'names come live from the profile (rename shows on next poll)');
SELECT pg_temp.as_user(:'ADA');
DO $$ BEGIN PERFORM public.clubhouse_presence_heartbeat(gen_random_uuid(), 'King Street'); RAISE EXCEPTION 'FAIL: free-text room accepted';
EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'ok  only the seven virtual rooms are accepted'; END $$;
RESET ROLE;
SELECT pg_temp.ok((SELECT array_agg(attname::text ORDER BY attnum) = ARRAY['session_id','community_id','room','seen_at','expires_at']
                   FROM pg_attribute WHERE attrelid = 'private.clubhouse_presence'::regclass AND attnum > 0 AND NOT attisdropped),
  'the registry stores no name, location, device or history columns');

\echo '-- No impersonation'
SET ROLE authenticated; SELECT pg_temp.as_user(:'BEN');
DO $$ BEGIN PERFORM 1 FROM private.clubhouse_presence; RAISE EXCEPTION 'FAIL: member read the registry';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  members cannot read the registry table'; END $$;
DO $$ BEGIN INSERT INTO private.clubhouse_presence VALUES (gen_random_uuid(), 'c0000000-0000-4000-8000-00000000000a', 'roof', now(), now() + interval '1 hour');
  RAISE EXCEPTION 'FAIL: member wrote the registry';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  members cannot write the registry table (cannot appear as anyone)'; END $$;
DO $$ BEGIN PERFORM public.clubhouse_presence_heartbeat('11111111-1111-4111-8111-111111111111', 'roof'); RAISE EXCEPTION 'FAIL: hijacked a session';
EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'ok  reusing another member''s session id is refused'; END $$;
SELECT public.clubhouse_presence_leave(:'S1');
RESET ROLE;
SELECT pg_temp.ok((SELECT room FROM private.clubhouse_presence WHERE session_id = :'S1') = 'lounge', 'another member cannot move or remove Ada''s session');
SELECT pg_temp.ok((SELECT count(*) = 0 FROM pg_proc WHERE proname LIKE 'clubhouse_presence_%' AND pg_get_function_identity_arguments(oid) ~ '(cid|community|name|user)'),
  'no function accepts an identity or name');

\echo '-- Multiple tabs'
SET ROLE authenticated; SELECT pg_temp.as_user(:'ADA');
SELECT pg_temp.ok((public.clubhouse_presence_heartbeat(:'S2', 'sandbox')->>'ok')::boolean, 'Ada opens a second tab in the sandbox');
SELECT pg_temp.ok(pg_temp.names(public.clubhouse_presence_list()) = 'Ada Lovelace@sandbox,Ben Test@workshop', 'a member appears once, in their most recent room');
SELECT public.clubhouse_presence_leave(:'S2');
SELECT pg_temp.ok(pg_temp.names(public.clubhouse_presence_list()) = 'Ada Lovelace@lounge,Ben Test@workshop', 'closing one tab keeps the other visible');
DO $$ DECLARE r jsonb; n int := 0; BEGIN
  FOR i IN 1..7 LOOP r := public.clubhouse_presence_heartbeat(gen_random_uuid(), 'roof'); IF (r->>'ok')::boolean THEN n := n + 1; END IF; END LOOP;
  IF n <> 4 THEN RAISE EXCEPTION 'FAIL: tab cap allowed % extra tabs', n; END IF;
  RAISE NOTICE 'ok  at most 5 visible tabs per member';
END $$;
SELECT public.clubhouse_presence_leave(NULL);
SELECT pg_temp.ok(NOT (public.clubhouse_presence_list()->>'visible')::boolean, 'leaving from all tabs makes Ada invisible, and she stops seeing others');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM private.clubhouse_presence WHERE community_id = 'c0000000-0000-4000-8000-00000000000a') = 0, 'leaving deletes the rows: nothing is kept');

\echo '-- Prompt revocation'
SET ROLE authenticated; SELECT pg_temp.as_user(:'ADA');
SELECT public.clubhouse_presence_heartbeat(:'S1', 'lobby');
RESET ROLE;
UPDATE public.community SET is_disabled = true WHERE user_id = :'BEN';
SET ROLE authenticated; SELECT pg_temp.as_user(:'ADA');
SELECT pg_temp.ok(pg_temp.names(public.clubhouse_presence_list()) = 'Ada Lovelace@lobby', 'a disabled member vanishes from everyone''s next poll');
SELECT pg_temp.as_user(:'BEN');
SELECT pg_temp.ok((SELECT NOT (r->>'visible')::boolean AND jsonb_array_length(r->'people') = 0 FROM public.clubhouse_presence_list() r), 'a disabled member sees no one on their next poll');
DO $$ BEGIN PERFORM public.clubhouse_presence_heartbeat('33333333-3333-4333-8333-333333333333', 'workshop'); RAISE EXCEPTION 'FAIL: disabled heartbeat';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  a disabled member cannot stay visible'; END $$;
SELECT public.clubhouse_presence_leave(NULL);
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM private.clubhouse_presence WHERE community_id = 'c0000000-0000-4000-8000-00000000000b') = 0, 'a disabled member can still remove their own rows');
UPDATE public.community SET is_disabled = false WHERE user_id = :'BEN';

\echo '-- Sign-out and expiry'
SET ROLE authenticated; SELECT pg_temp.as_user('');
DO $$ BEGIN PERFORM public.clubhouse_presence_heartbeat(gen_random_uuid(), 'lobby'); RAISE EXCEPTION 'FAIL: signed-out heartbeat';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  a signed-out session cannot become visible'; END $$;
SELECT pg_temp.ok(NOT (public.clubhouse_presence_list()->>'visible')::boolean, 'a signed-out session sees no one');
SELECT pg_temp.as_user(:'BEN');
SELECT public.clubhouse_presence_heartbeat(:'SB', 'roof');
RESET ROLE;
UPDATE private.clubhouse_presence SET expires_at = now() - interval '1 second' WHERE session_id = :'S1';  -- Ada's tab closed 90 s ago
SET ROLE authenticated; SELECT pg_temp.as_user(:'BEN');
SELECT pg_temp.ok(pg_temp.names(public.clubhouse_presence_list()) = 'Ben Test@roof', 'a closed or crashed tab disappears when its 90-second lease lapses');
SELECT public.clubhouse_presence_heartbeat(:'SB', 'roof');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM private.clubhouse_presence WHERE session_id = :'S1') = 0, 'expired rows are deleted on the next heartbeat');
SELECT pg_temp.ok((SELECT relpersistence = 'u' FROM pg_class WHERE oid = 'private.clubhouse_presence'::regclass), 'the table is UNLOGGED: no WAL, replication or point-in-time copies');

\echo '-- Polling cost'
SET ROLE authenticated; SELECT pg_temp.as_user(:'BEN');
SELECT set_config('clubhouse.tag', public.clubhouse_presence_list()->>'tag', false);
SELECT pg_temp.ok((public.clubhouse_presence_list(current_setting('clubhouse.tag'))->>'unchanged')::boolean, 'an unchanged poll returns a tiny "unchanged" reply');
RESET ROLE;
INSERT INTO public.community (id, user_id, name)
SELECT gen_random_uuid(), gen_random_uuid(), 'Member ' || i FROM generate_series(1, 199) AS i;  -- with Ben, 200 visible tabs
INSERT INTO private.clubhouse_presence (session_id, community_id, room, expires_at)
SELECT gen_random_uuid(), c.id, (ARRAY['lobby','lounge','workshop','sandbox'])[1 + (row_number() OVER () % 4)], now() + interval '90 seconds'
FROM public.community c WHERE c.name LIKE 'Member %';
ANALYZE private.clubhouse_presence;
SET ROLE authenticated; SELECT pg_temp.as_user(:'ADA');
SELECT pg_temp.ok(NOT (public.clubhouse_presence_heartbeat(gen_random_uuid(), 'lobby')->>'ok')::boolean, 'the Clubhouse-wide limit of 200 visible tabs holds');
SELECT pg_temp.as_user(:'BEN');
DO $$ DECLARE t0 timestamptz; a numeric; b numeric; n int; BEGIN
  t0 := clock_timestamp(); PERFORM public.clubhouse_presence_heartbeat('33333333-3333-4333-8333-333333333333', 'lounge'); a := extract(epoch FROM clock_timestamp() - t0) * 1000;
  t0 := clock_timestamp(); n := jsonb_array_length(public.clubhouse_presence_list()->'people'); b := extract(epoch FROM clock_timestamp() - t0) * 1000;
  IF a > 20 OR b > 50 THEN RAISE EXCEPTION 'FAIL: heartbeat % ms, list % ms', round(a, 1), round(b, 1); END IF;
  RAISE NOTICE 'ok  with 200 visible tabs: heartbeat % ms, full list of % people % ms', round(a, 2), n, round(b, 2);
END $$;
RESET ROLE;
