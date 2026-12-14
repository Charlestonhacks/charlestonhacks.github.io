-- Rollback for 20261215_clubhouse_presence_registry.sql. Removes everything it added.
-- Dropping the table removes all presence state immediately; nothing else holds a copy.
BEGIN;
DROP FUNCTION IF EXISTS public.clubhouse_presence_list(text);
DROP FUNCTION IF EXISTS public.clubhouse_presence_leave(uuid);
DROP FUNCTION IF EXISTS public.clubhouse_presence_heartbeat(uuid, text);
DROP TABLE IF EXISTS private.clubhouse_presence;
COMMIT;
