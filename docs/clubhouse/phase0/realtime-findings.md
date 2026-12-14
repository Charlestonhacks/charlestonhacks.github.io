# Clubhouse presence · Phase 0 Realtime findings (14 December 2026)

> Superseded as the recommendation by the registry design in [README.md](README.md). Kept for the source analysis and the alternative tested under `SUITE=broadcast`. File names below were renamed with the `alt-broadcast` prefix. Correction: the quota section here understated fan-out; see README.md.

**Headline:** secure named presence is **not** achievable with the architecture first proposed in this PR (Supabase Presence plus a join policy). The cause is that the Realtime server never checks presence payloads or keys. A **server-authored** design on the same infrastructure does achieve it, and it passes every check that can be run without a live Realtime server. A few behaviors still need a live local Realtime stack before Phase 1.

Nothing was changed in production. Production was only inspected with read-only catalog queries (function definitions, policies, grants, extensions, publications; no data rows). No project settings were touched.

## How this was validated

| Layer | What | Where |
| --- | --- | --- |
| Realtime server source | Authorization, private topics, replay, token refresh, database broadcast delivery | `supabase/realtime` at `f331635` (14 Dec 2026) |
| Production catalog (read-only) | Helper functions, `realtime.messages` policies and grants, `realtime.authorize/send/topic` definitions, publications, extensions | Project `mqbsjlgnsirqsmfnreqd` |
| Local database tests | Draft migration against the **verbatim production** `realtime.authorize`, `realtime.send` and `realtime.topic`, on a throwaway PostgreSQL 16 cluster, with the same approach as innovation-engine `run-db-tests.sh` | `run-phase0.sh`: 36 checks, all passing |

A full local Supabase stack (Docker) could not run in the build environment: it has no Docker daemon, and image registries are blocked. Runtime-only checks are listed at the end, to be run with `supabase start` on a Mac.

## Findings

**1. Client presence cannot carry trustworthy identity.**
- `Authorization` evaluates RLS using only role, topic, JWT claims and extension.
- Write checks are probe inserts done once, then cached for the channel. Presence `track` payloads never reach a policy (`realtime_channel/presence_handler.ex`, `tenants/authorization.ex`).
- The presence key is also client-chosen (`payloads/join.ex`).

Any active member could therefore appear as any other member. Names from Presence must be treated as untrusted. That rules out the first proposal.

**2. Private topics are isolated without any project-wide setting.**
- Private and public channels live in separate namespaces: `<project>-private:<topic>` versus `<project>:<topic>` (`Tenants.tenant_topic/3`).
- "Allow public access" (`private_only`) only refuses non-private joins.
- It can stay as it is, so the BBS's and Innovation Engine's public channels are unaffected.

**3. The membership helper is deployed and suitable.**
- `private.current_active_community_id()` and `…_name()` exist in production.
- Both are `SECURITY DEFINER`, owned by `postgres`, executable by `authenticated` only.
- They apply the same active-profile rule as BBS posting. The presence gate is therefore **stricter** than today's BBS read policy (authenticated, unconditional), which remains an open BBS issue tracked in innovation-engine #542.
- Presence reads no BBS table and needs no BBS change.

**4. Browsers can be prevented from sending.**
- `anon` and `authenticated` hold INSERT on `realtime.messages` and EXECUTE on `realtime.send`.
- RLS is enabled, and neither role bypasses it. `realtime.messages` currently has **no policies**.
- With only a SELECT policy for the topic, every browser path is refused: WebSocket broadcast, the REST broadcast endpoint, `realtime.send` and direct inserts. Verified locally.

**5. The database can author broadcasts.**
- `realtime.messages` is in `supabase_realtime_messages_publication`.
- Realtime broadcasts every inserted row that isn't `skip_broadcast` (`replication_connection.ex`).
- A `SECURITY DEFINER` function owned by `postgres` (BYPASSRLS) can insert directly and set `expires_at`.

**6. Retention: announcements are stored for up to 72 hours.**
- Realtime's janitor drops partitions older than 72 hours.
- `postgres` cannot delete from `realtime.messages`, and pg_cron is not installed.
- With `expires_at` set to 5 minutes, announcements stop being replayable or counted after 5 minutes.
- The rows themselves (member id, name, virtual room, time) remain visible to database administrators for up to 72 hours. Members cannot read them outside a Realtime join: a direct table read returns nothing.
- **This changes the plan's "nothing is kept" promise.** The opt-in text must say so.

**7. Revocation has two speeds.**
- Announcing is checked on every call, so a disabled or signed-out account stops appearing immediately.
- Receiving is re-checked on join and on each access-token refresh, when Realtime shuts the channel if read access is revoked (`apply_access_token`, `check_read_permissions_revoked`). Until then, a disabled account can keep receiving for up to one access-token lifetime (default one hour).
- The channel also closes when the token expires (`confirm_token`).

**8. Free-plan budget.** Quotas: 200 concurrent connections, 100 messages per second, 2 million messages a month ([limits](https://supabase.com/docs/guides/realtime/limits), [pricing](https://supabase.com/docs/guides/realtime/pricing)). Each announcement is delivered to every visible member.

With a 2-minute heartbeat and about 15 room changes an hour, each visible member sends about 45 announcements an hour:

| Visible members together | Messages per hour | Peak per second |
| --- | --- | --- |
| 10 | about 4,500 | under 2 |
| 25 | about 28,000 | under 10 |
| 50 | about 112,000 | about 30 |

Twelve 25-person Hack Night hours a month come to about 340,000 messages.

Safeguards in the draft:
- A per-tab limit of 1 per 3 seconds.
- A per-member limit of 40 per 10 minutes.
- A Clubhouse-wide ceiling of 300 announcements a minute.

The cost per announcement is about 1 ms, measured with 50,000 unrelated rows in the table. Above about 50 simultaneous visible members the per-second limit becomes the constraint: recheck usage then.

## Revised architecture (replaces "Presence + policies")

```
browser (opted in)                       database (existing project)                 Realtime
  rpc clubhouse_presence_announce ──►  SECURITY DEFINER, owner postgres:
    (tab session, room, here|leave)      • caller must be an active member
                                          • room ∈ 7 virtual rooms, rate limits
                                          • INSERT broadcast with server-derived
                                            {cid, name, room, state, session},
                                            private, expires_at = now + 5 min ──►  private topic
  join private channel ◄────────────────────────────────────────────────────────  clubhouse:presence
    replay since now − 5 min              SELECT policy: only active members whose     (read-only for
    (late joiners see who's here)         own latest announcement is "here"              browsers)
```

- **Opt-in, off by default:** nothing is announced until a member switches visibility on.
- **Explore invisibly:** an invisible member can roam the Clubhouse but is **not authorized to receive** anyone's presence. Reciprocity is enforced on the server at join and at every token refresh.
- **Names:** come only from the member's own active profile, written by the database.
- **Virtual rooms only:** the server accepts seven fixed room ids and nothing else. There are no coordinates, devices or locations.
- **Idle timeout:** after 5 minutes without activity the client sends `leave` and stops its heartbeat. A crashed or closed tab ages out when its 5-minute expiry passes.
- **Real people versus characters:** real visitors are shown with ● and their profile name; characters keep ◇.

The draft is `alt-broadcast_clubhouse_presence.sql`, with its rollback and `alt-broadcast-db.sql`. On approval these move into innovation-engine (`supabase/sql/migrations`, `supabase/sql/rollback`, `scripts/tests`), so they run in its CI, and a database owner applies them. The change adds **no tables**, two functions and one policy.

## Checks still needed on a live local Realtime stack

These are the steps left before Phase 1 code. Use `supabase start` with Docker on a Mac, set the JWT expiry to 60 seconds, and use two browsers plus a third signed in as a different member.

1. A private join with presence disabled and broadcast replay from 5 minutes ago receives current visitors. A non-private join on the same name receives nothing.
2. `channel.send()` from a member's browser is rejected.
3. With two tabs, closing one leaves the member visible. Dropping the network and reconnecting rebuilds state from replay.
4. After disabling a member, their channel closes at the next token refresh (about 60 seconds locally).
5. Signing out inside the Clubhouse sends `leave` immediately. Signing out in another tab ages out within 5 minutes.
6. The Realtime inspector's message count for 10 simulated visible members over 10 minutes matches the estimate.
7. With 10 visible members, the BBS and Innovation Engine realtime features behave as before.

## Decisions needed before Phase 1

1. **Accept the revised server-authored design** in place of Supabase Presence.
2. **Accept 72-hour administrator-visible retention** of announcements, stated in the opt-in text. The alternative is anonymous per-room counts via plain Presence: nothing stored, but no names.
3. **Accept up to one access-token lifetime** for a disabled member to stop *receiving*. Announcing stops immediately.
4. **Who runs the live-stack checks** above: you on your Mac, or a contributor with Docker.
