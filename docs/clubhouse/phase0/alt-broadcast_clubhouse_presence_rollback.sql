-- Rollback for 20261215_clubhouse_presence.sql. Restores the previous state exactly:
-- realtime.messages had no policies, and none of these functions existed.
-- Presence rows already written expire from replay within 5 minutes and are
-- dropped by Realtime's own cleanup within 72 hours.
BEGIN;
DROP POLICY IF EXISTS clubhouse_presence_visible_member_read ON realtime.messages;
DROP FUNCTION IF EXISTS public.clubhouse_presence_announce(uuid, text, text);
DROP FUNCTION IF EXISTS private.clubhouse_presence_visible(uuid);
COMMIT;
