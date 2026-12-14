-- DISPOSABLE LOCAL DATABASE ONLY. Never run this against a Supabase project.
-- Minimum Supabase + Realtime surface for testing Clubhouse presence policies offline.
-- realtime.authorize, realtime.send and realtime.topic are copied verbatim from the
-- production definitions read on 14 December 2026 (catalog only, no data). The
-- realtime.messages columns, RANGE(inserted_at) partitioning, RLS state and the
-- anon/authenticated INSERT and SELECT grants also match production.
\set ON_ERROR_STOP 1
CREATE EXTENSION IF NOT EXISTS pgcrypto;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE supabase_realtime_admin NOLOGIN NOINHERIT; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO authenticated, anon;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, anon;

CREATE TABLE public.community (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid UNIQUE, name text,
  is_disabled boolean DEFAULT false, is_hidden boolean DEFAULT false);
GRANT SELECT ON public.community TO authenticated;

-- Helpers as deployed (charlestonhacks.github.io supabase/sql/security/20261027_secure_bbs_and_private_messages.sql).
CREATE SCHEMA IF NOT EXISTS private;
REVOKE CREATE ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO authenticated;
CREATE OR REPLACE FUNCTION private.current_active_community_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT c.id FROM public.community AS c WHERE c.user_id = (SELECT auth.uid()) AND COALESCE(c.is_disabled, false) = false LIMIT 1; $f$;
CREATE OR REPLACE FUNCTION private.current_active_community_name() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT c.name FROM public.community AS c WHERE c.user_id = (SELECT auth.uid()) AND COALESCE(c.is_disabled, false) = false LIMIT 1; $f$;
REVOKE ALL ON FUNCTION private.current_active_community_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.current_active_community_name() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.current_active_community_id() TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_active_community_name() TO authenticated;

CREATE SCHEMA realtime;
GRANT USAGE ON SCHEMA realtime TO anon, authenticated;
CREATE TABLE realtime.messages (
  topic text NOT NULL, extension text NOT NULL, payload jsonb, event text, private boolean DEFAULT false,
  updated_at timestamp NOT NULL DEFAULT timezone('utc'::text, clock_timestamp()),
  inserted_at timestamp NOT NULL DEFAULT timezone('utc'::text, clock_timestamp()),
  id uuid NOT NULL DEFAULT gen_random_uuid(), binary_payload bytea, skip_broadcast boolean NOT NULL DEFAULT false,
  expires_at timestamp, PRIMARY KEY (id, inserted_at)) PARTITION BY RANGE (inserted_at);
CREATE TABLE realtime.messages_window PARTITION OF realtime.messages
  FOR VALUES FROM ('2000-01-01') TO ('2100-01-01');
CREATE INDEX messages_replay_index ON realtime.messages (topic, inserted_at DESC, COALESCE(expires_at, 'infinity'::timestamp));
ALTER TABLE realtime.messages OWNER TO supabase_realtime_admin;
ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON realtime.messages TO anon, authenticated;

CREATE OR REPLACE FUNCTION realtime.topic()
 RETURNS text LANGUAGE sql STABLE AS $function$
select nullif(current_setting('realtime.topic', true), '')::text;
$function$;

CREATE OR REPLACE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean DEFAULT true)
 RETURNS void LANGUAGE plpgsql AS $function$
DECLARE
  generated_id uuid;
  final_payload jsonb;
BEGIN
  BEGIN
    generated_id := gen_random_uuid();
    IF jsonb_typeof(payload) <> 'object' OR payload ? 'id' THEN
      final_payload := payload;
    ELSE
      final_payload := jsonb_set(payload, '{id}', to_jsonb(generated_id));
    END IF;
    EXECUTE format('SET LOCAL realtime.topic TO %L', topic);
    INSERT INTO realtime.messages (id, payload, event, topic, private, extension)
    VALUES (generated_id, final_payload, event, topic, private, 'broadcast');
  EXCEPTION
    WHEN OTHERS THEN
      RAISE WARNING 'WarnSendingBroadcastMessage: %', SQLERRM;
  END;
END;
$function$;

CREATE OR REPLACE FUNCTION realtime.authorize(role_name text, topic_name text, claims text, sub text, headers text, read_extensions text[], write_extensions text[], OUT read_allowed boolean[], OUT write_allowed boolean[])
 RETURNS record LANGUAGE plpgsql AS $function$
declare
  probe_ids uuid[];
  probe_inserted_at timestamp := now() at time zone 'utc';
  visible_ids uuid[];
  ext text;
  allowed boolean;
begin
  perform set_config('synchronous_commit', 'off', true);
  begin
    probe_ids := array(select gen_random_uuid() from unnest(read_extensions));
    insert into realtime.messages (id, topic, extension, inserted_at, updated_at)
    select p.id, topic_name, p.extension, probe_inserted_at, probe_inserted_at
    from unnest(probe_ids, read_extensions) as p(id, extension);
    perform set_config('role', role_name, true),
            set_config('realtime.topic', topic_name, true),
            set_config('request.jwt.claims', claims, true),
            set_config('request.jwt.claim.sub', sub, true),
            set_config('request.jwt.claim.role', role_name, true),
            set_config('request.headers', headers, true);
    if cardinality(probe_ids) > 0 then
      visible_ids := array(
        select m.id
        from realtime.messages m
        where m.inserted_at = probe_inserted_at
          and m.id = any(probe_ids));
    end if;
    read_allowed := array(
      select p.id = any(visible_ids)
      from unnest(probe_ids) with ordinality as p(id, n)
      order by p.n);
    write_allowed := '{}';
    foreach ext in array write_extensions loop
      begin
        insert into realtime.messages (topic, extension, inserted_at, updated_at)
        values (topic_name, ext, now() at time zone 'utc', now() at time zone 'utc');
        allowed := true;
      exception when insufficient_privilege then
        allowed := false;
      end;
      write_allowed := write_allowed || allowed;
    end loop;
    raise sqlstate 'RTA01';
  exception when sqlstate 'RTA01' then
    null;
  end;
end;
$function$;
ALTER FUNCTION realtime.topic() OWNER TO supabase_realtime_admin;
ALTER FUNCTION realtime.send(jsonb, text, text, boolean) OWNER TO supabase_realtime_admin;
ALTER FUNCTION realtime.authorize(text, text, text, text, text, text[], text[]) OWNER TO supabase_realtime_admin;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA realtime TO anon, authenticated;
