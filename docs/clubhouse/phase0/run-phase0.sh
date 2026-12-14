#!/usr/bin/env bash
# Database checks for Clubhouse presence on a throwaway local PostgreSQL cluster
# (same approach as innovation-engine scripts/tests/run-db-tests.sh). Never touches Supabase.
#   docs/clubhouse/phase0/run-phase0.sh             # registry design (recommended)
#   SUITE=broadcast docs/clubhouse/phase0/run-phase0.sh   # the alternative, for comparison
# Needs initdb/pg_ctl/psql (PostgreSQL 15+) on PATH, run as a non-root user.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SUITE="${SUITE:-registry}"
case "$SUITE" in
  registry)  MIGRATION=20261215_clubhouse_presence_registry.sql; ROLLBACK=20261215_clubhouse_presence_registry_rollback.sql; TESTS=registry-db.sql ;;
  broadcast) MIGRATION=alt-broadcast_clubhouse_presence.sql; ROLLBACK=alt-broadcast_clubhouse_presence_rollback.sql; TESTS=alt-broadcast-db.sql ;;
  *) echo "unknown SUITE"; exit 2 ;;
esac
PORT="${PHASE0_PG_PORT:-54333}"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/clubhouse-phase0-XXXXXX")"
cleanup() { pg_ctl -D "$WORK/data" -m fast stop >/dev/null 2>&1 || true; case "$WORK" in */clubhouse-phase0-*) rm -rf "$WORK" ;; esac; }
trap cleanup EXIT
initdb -D "$WORK/data" -U postgres -A trust >/dev/null
pg_ctl -D "$WORK/data" -l "$WORK/log" -w -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" start >/dev/null
PSQL=(psql -h 127.0.0.1 -p "$PORT" -U postgres -X -q -v ON_ERROR_STOP=1 -d postgres)
SNAPSHOT="SELECT md5(string_agg(x, '|' ORDER BY x)) FROM (
  SELECT 'pol:' || schemaname || '.' || tablename || '.' || policyname || ':' || cmd || ':' || coalesce(qual,'') || ':' || coalesce(with_check,'') AS x FROM pg_policies
  UNION ALL SELECT 'grant:' || table_schema || '.' || table_name || ':' || grantee || ':' || privilege_type FROM information_schema.role_table_grants WHERE table_name NOT LIKE 'clubhouse_presence%'
  UNION ALL SELECT 'fn:' || n.nspname || '.' || p.proname || ':' || md5(pg_get_functiondef(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public','private','realtime','auth') AND p.proname NOT LIKE 'clubhouse_presence%' AND p.prokind = 'f'
  UNION ALL SELECT 'auth:' || t || ':' || a.read_allowed::text || a.write_allowed::text FROM unnest(ARRAY['bbs_messages_channel','room:lobby','clubhouse:presence']) t,
    LATERAL realtime.authorize('authenticated', t, '{}', 'a0000000-0000-4000-8000-00000000000a', '{}', ARRAY['broadcast','presence'], ARRAY['broadcast','presence']) a
) s"

echo "Suite: $SUITE"
echo "1. Production Realtime model"
"${PSQL[@]}" -f "$HERE/realtime-model.sql" >/dev/null
BEFORE="$("${PSQL[@]}" -At -c "$SNAPSHOT")"
echo "2. Apply migration"
"${PSQL[@]}" -f "$HERE/$MIGRATION" >/dev/null
AFTER_MIGRATION="$("${PSQL[@]}" -At -c "$SNAPSHOT")"
echo "3. Permission suite"
OUT="$("${PSQL[@]}" -f "$HERE/$TESTS" 2>&1)" || { echo "$OUT" | grep -E 'ERROR|FAIL' | head -5; exit 1; }
echo "$OUT" | sed -n 's/^psql:.*NOTICE:  /   /p; s/^-- /   - /p'
if [ "$SUITE" = registry ]; then
  [ "$BEFORE" = "$AFTER_MIGRATION" ] || { echo "FAIL: existing policies, grants, functions or Realtime authorization changed"; exit 1; }
  echo "   ok  existing policies, grants, functions and Realtime authorization are byte-for-byte unchanged"
fi
echo "4. Rollback"
"${PSQL[@]}" -f "$HERE/$ROLLBACK" >/dev/null
LEFT="$("${PSQL[@]}" -At -c "SELECT (SELECT count(*) FROM pg_policies WHERE policyname LIKE 'clubhouse%') + (SELECT count(*) FROM pg_proc WHERE proname LIKE 'clubhouse_presence%') + (SELECT count(*) FROM pg_class WHERE relname = 'clubhouse_presence')")"
[ "$LEFT" = "0" ] || { echo "FAIL: rollback left $LEFT objects"; exit 1; }
echo "   ok  rollback removes every object it added"
echo "All $SUITE checks passed."
