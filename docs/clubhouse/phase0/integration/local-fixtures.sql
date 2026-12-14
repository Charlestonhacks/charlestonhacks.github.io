-- LOCAL SUPABASE STACK ONLY (supabase start). Never run against a hosted project.
-- Adds the minimum of the CharlestonHacks schema that the registry depends on, if absent.
CREATE TABLE IF NOT EXISTS public.community (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid UNIQUE REFERENCES auth.users (id) ON DELETE CASCADE,
  name text, is_disabled boolean DEFAULT false, is_hidden boolean DEFAULT false);
ALTER TABLE public.community ENABLE ROW LEVEL SECURITY;
CREATE SCHEMA IF NOT EXISTS private;
REVOKE CREATE ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO authenticated;
CREATE OR REPLACE FUNCTION private.current_active_community_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT c.id FROM public.community AS c WHERE c.user_id = (SELECT auth.uid()) AND COALESCE(c.is_disabled, false) = false LIMIT 1; $f$;
REVOKE ALL ON FUNCTION private.current_active_community_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.current_active_community_id() TO authenticated;
