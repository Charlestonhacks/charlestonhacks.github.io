-- Lets someone who isn't signed in see the newest pictures and tunes hanging in the Clubhouse's Lounge.
--
-- It returns only what kind each piece is and its code (the squares). No names, dates, ids or accounts, and
-- no written notes: a message counts only if it is exactly the sentence the Clubhouse posts when a piece is
-- hung, with nothing added, and its code is a real piece (not blank; clubhouse/making.js has the format). Pieces a moderator deletes, and those of disabled members, are gone at once.
-- It adds no table, changes no data and leaves the existing rules for reading and posting as they are.
--
-- To undo it:  DROP FUNCTION public.clubhouse_art();
CREATE OR REPLACE FUNCTION public.clubhouse_art()
RETURNS TABLE (kind text, code text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT p.piece[1], p.piece[2]
  FROM public.bbs_messages AS m
  CROSS JOIN LATERAL (
    SELECT COALESCE(
      regexp_match(m.text, '^I painted this in the Clubhouse: https://charlestonhacks\.com/clubhouse/#(paint)=((?!A+$)[A-Za-z0-9_-]{72})$'),
      regexp_match(m.text, '^I made this tune in the Clubhouse: https://charlestonhacks\.com/clubhouse/#(tune)=((?!A+$)[A-Za-z0-9_-]{10}[AEIMQUYcgkosw048])$')
    ) AS piece
  ) AS p
  WHERE p.piece IS NOT NULL
    AND m.channel_id IS NULL
    AND EXISTS (SELECT 1 FROM public.community AS c WHERE c.user_id = m.user_id AND COALESCE(c.is_disabled, false) = false)
  ORDER BY m.created_at DESC, m.id DESC
  LIMIT 12;
$function$;

REVOKE ALL ON FUNCTION public.clubhouse_art() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.clubhouse_art() TO anon, authenticated;
