#!/usr/bin/env bash
# Phase 0 database checks for Clubhouse presence, on a throwaway local PostgreSQL cluster
# (same approach as innovation-engine scripts/tests/run-db-tests.sh). Never touches Supabase.
#   docs/clubhouse/phase0/run-phase0.sh      # needs initdb/pg_ctl/psql (PostgreSQL 15+) on PATH
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PORT="${PHASE0_PG_PORT:-54333}"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/clubhouse-phase0-XXXXXX")"
cleanup() { pg_ctl -D "$WORK/data" -m fast stop >/dev/null 2>&1 || true; case "$WORK" in */clubhouse-phase0-*) rm -rf "$WORK" ;; esac; }
trap cleanup EXIT
initdb -D "$WORK/data" -U postgres -A trust >/dev/null
pg_ctl -D "$WORK/data" -l "$WORK/log" -w -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" start >/dev/null
PSQL=(psql -h 127.0.0.1 -p "$PORT" -U postgres -X -q -v ON_ERROR_STOP=1 -d postgres)

echo "1. Production Realtime model"
"${PSQL[@]}" -f "$HERE/realtime-model.sql" >/dev/null

echo "2. Before the migration: every topic is closed, including clubhouse:presence"
"${PSQL[@]}" -At -c "SELECT 'clubhouse:presence read=' || (a.read_allowed)::text || ' write=' || (a.write_allowed)::text FROM realtime.authorize('authenticated','clubhouse:presence','{}','a0000000-0000-4000-8000-00000000000a','{}',ARRAY['broadcast'],ARRAY['broadcast']) a"
BEFORE="$("${PSQL[@]}" -At -c "SELECT string_agg(t || ':' || (a.read_allowed)::text || (a.write_allowed)::text, ' ') FROM unnest(ARRAY['bbs_messages_channel','room:lobby','clubhouse:other']) t, LATERAL realtime.authorize('authenticated', t, '{}', 'a0000000-0000-4000-8000-00000000000a', '{}', ARRAY['broadcast','presence'], ARRAY['broadcast','presence']) a")"

echo "3. Apply migration"
"${PSQL[@]}" -f "$HERE/20261215_clubhouse_presence.sql" >/dev/null

echo "4. Permission suite"
"${PSQL[@]}" -f "$HERE/clubhouse-presence-db.sql" 2>&1 | sed -n 's/^psql:.*NOTICE:  /   /p; s/^-- /   - /p' | sed 's/^   ok  /   ok  /'

AFTER="$("${PSQL[@]}" -At -c "SELECT string_agg(t || ':' || (a.read_allowed)::text || (a.write_allowed)::text, ' ') FROM unnest(ARRAY['bbs_messages_channel','room:lobby','clubhouse:other']) t, LATERAL realtime.authorize('authenticated', t, '{}', 'a0000000-0000-4000-8000-00000000000a', '{}', ARRAY['broadcast','presence'], ARRAY['broadcast','presence']) a")"
[ "$BEFORE" = "$AFTER" ] || { echo "FAIL: other topics changed: $BEFORE -> $AFTER"; exit 1; }
echo "   ok  authorization for other topics is identical before and after"

echo "5. Rollback"
"${PSQL[@]}" -f "$HERE/20261215_clubhouse_presence_rollback.sql" >/dev/null
LEFT="$("${PSQL[@]}" -At -c "SELECT (SELECT count(*) FROM pg_policies WHERE schemaname='realtime') + (SELECT count(*) FROM pg_proc WHERE proname IN ('clubhouse_presence_announce','clubhouse_presence_visible'))")"
[ "$LEFT" = "0" ] || { echo "FAIL: rollback left $LEFT objects"; exit 1; }
echo "   ok  rollback removes every policy and function"
echo "All Phase 0 database checks passed."
