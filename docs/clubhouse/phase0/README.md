# Clubhouse presence · Phase 0 findings and architecture choice

**Status:** draft for review, 14 December 2026. Nothing was changed in production. Production was inspected only with read-only catalog and log queries: definitions, grants, policies, publications and log counts, no member data. The earlier Realtime source analysis is in [realtime-findings.md](realtime-findings.md).

**Recommendation: a minimal server-controlled presence registry, with polling.** It is one unlogged table in the `private` schema and three functions, with no Realtime. It meets every requirement, it is simpler than the database-generated Realtime design, and it is the only option that removes a disabled member within seconds and keeps no history.

## Requirements and how each design meets them

| Requirement | **Registry + polling (recommended)** | Database-generated Realtime announcements |
| --- | --- | --- |
| Verified names | Read live from `public.community` on every list. Never stored, never sent by a browser. | Written by the database into each announcement. |
| Opt-in, off by default | No row means invisible. | No announcement means invisible. |
| 5-minute idle timeout | The client calls `leave` after 5 minutes idle. A crashed tab drops out within its **90-second** lease. | The client sends `leave`. A crashed tab stays listed until its **5-minute** expiry. |
| Virtual room only | A CHECK constraint allows only seven room ids. | Function allowlist. |
| **No historical tracking** | **Current state only.** Rows are deleted on leave and purged once expired. The table is UNLOGGED, so it never reaches the WAL, replication or point-in-time recovery. | **Up to 72 hours of name, room and time** stays in `realtime.messages`. It can't be deleted or shortened here: `postgres` lacks DELETE, there is no pg_cron, and Realtime's janitor drops partitions only after 72 hours. |
| Invisible members can't see others | Checked on **every** list call. | Checked at join and token refresh only. |
| **Prompt removal when disabled** | **On the next poll (under 10 seconds), both ways:** they vanish for others and lose sight of others. | Stops appearing immediately, but **keeps receiving until the next token refresh (up to about one hour)**. Their last announcement stays visible to others for up to 5 minutes. |
| No impersonation | No client grants on the table, identity only from `auth.uid()`, session ids bound to their owner. | Browsers can't send on the private topic, and identity only from `auth.uid()`. |
| No private Nearify data | Touches only `community` and its own table. | Same. |
| No paid infrastructure | Data API calls (not metered on the free plan), unlogged writes, **zero Realtime messages**. | Realtime messages, billed with fan-out (see below). |
| No disruption | Snapshot test: existing policies, grants, functions and Realtime authorization are byte-for-byte unchanged. | Adds a policy to the shared system table `realtime.messages`, which future Realtime upgrades also manage. |

## Latency

| Event | Registry + polling (list every 10 s, heartbeat every 30 s) | Realtime announcements |
| --- | --- | --- |
| Someone arrives or changes room | ≤ 10 s (average 5 s) | Under 1 s |
| Someone leaves normally | ≤ 10 s | Under 1 s |
| Tab crashes or network drops | ≤ 100 s (90 s lease + 10 s poll) | ≤ 5 min |
| Member disabled | ≤ 10 s, both directions | Stops appearing at once (stale entry ≤ 5 min); keeps receiving ≤ about 1 h |

Ten-second freshness suits a clubhouse where people wander between rooms. If faster arrivals are wanted later, a contentless "something changed" ping could prompt an immediate poll, without moving names or authorization into Realtime.

## Resource use, with fan-out and current usage

**My earlier quota claim was wrong.** The Phase 0 draft capped *announcements* at 300 per minute and called that quota protection. Supabase bills a broadcast as one message plus one per receiving client ([Realtime messages usage](https://supabase.com/docs/guides/platform/manage-your-usage/realtime-messages)). The real cost is therefore *announcements × (visible members + 1)*, which that cap did not bound.

**Current project usage (logs, last 24 hours):**
- About 11,600 Data API requests.
- 14 Realtime WebSocket connections.
- Repeated `ErrorStartingPostgresCDC` errors from existing database-change subscriptions. These predate the Clubhouse and deserve their own look.

The exact monthly Realtime message count is only on the dashboard's usage page.

| Visible members together | Registry: Data API calls/hour | Registry: Realtime | Announcements: billed Realtime messages/hour (45 per member/hour × (V+1)) |
| --- | --- | --- | --- |
| 10 | 4,800 | 0 | 4,950 |
| 25 | 12,000 | 0 | 29,250 |
| 50 | 24,000 | 0 | 114,750 |
| Worst case under the draft's per-member cap (50 members, 240 announcements/h each) | — | 0 | about 612,000/hour, so the 2 million monthly quota would last roughly three hours |

The registry's polling cost:
- **Database time:** about 0.3 ms per heartbeat and 1 ms per full list of 200 people.
- **Bandwidth:** unchanged polls return a tag-only reply, so steady state is a few hundred bytes per poll.
- **Load:** invisible explorers make no presence requests at all.

## Complexity

- **Registry:** one table and three functions. The client needs three RPC calls on timers and no Realtime code. It is fully testable in plain PostgreSQL, and it relies on no Realtime internals (private topics, replay, the messages publication, token-refresh behavior).
- **Announcements:** two functions plus a policy on a Realtime-managed table. The client needs a private channel, replay configuration, deduplication and token-refresh handling. It can only be fully verified against a live Realtime server.

## One residual, and how to close it

If the last visible visitor's tab crashes and nobody else visits, their single expired row stays until the next heartbeat by anyone. That row holds no name, only the member's id, a room and a time. It is unreadable to members, excluded from logs and backups because the table is unlogged, and never listed. To remove even that, enable the free **pg_cron** extension (available in the project, not installed) with a one-line job that purges expired rows every minute. That would be a second small reviewed migration, and it's your call.

## What was validated

| Evidence | Result |
| --- | --- |
| `run-phase0.sh` (registry), local PostgreSQL with the verbatim production Realtime functions | **37 checks pass.** Covers: opt-in, visitor, profileless and disabled denial; invisible members seeing nothing; verified and live names; virtual rooms only; no stored names or history columns; table unreachable and unwritable by members; session hijack refused; multiple tabs; tab and Clubhouse caps; revocation both directions; sign-out; lease expiry and purge; unlogged table; tag-only unchanged polls; 200-tab performance; existing objects byte-for-byte unchanged; clean rollback. |
| `SUITE=broadcast run-phase0.sh` (alternative) | Passes its own suite. Retention and revocation limits as described above. |
| Realtime server source (`supabase/realtime` at `f331635`) | Presence payloads and keys are never authorized (the original design is rejected). Private topics are isolated. Replay. Token-refresh re-authorization. Database broadcast delivery. |

## The seven integration checks, automated

`integration/registry-integration.mjs` runs all seven against a **local** Supabase stack, using real sign-ins (GoTrue), real HTTP through PostgREST, and real timings. It refuses to run against anything that isn't localhost. It covers:

1. Authorization over HTTP: visitor, profileless, disabled, invisible, and the Data API unable to reach the table.
2. No impersonation: session hijack, extra identity parameters, a token forged to claim another member's identity.
3. Multiple tabs.
4. Revocation, timed in both directions.
5. Sign-out: from the Clubhouse, and from another tab.
6. A dropped connection, reconnecting, lease expiry, and the unlogged table.
7. Resource use: 25 visible tabs at production cadence for 2 minutes, reporting call rate, payload, p95 latency and database time. It also confirms zero Realtime messages and an unchanged catalog.

The full run takes about 4 minutes; with `FULL_WAIT=1`, the real 90-second leases add about 3 more.

```bash
# Once: install Docker Desktop and the Supabase CLI (brew install supabase/tap/supabase)
mkdir -p /tmp/clubhouse-local && cd /tmp/clubhouse-local && supabase init && supabase start
cd <repo>/docs/clubhouse/phase0/integration && npm install && npm test
supabase stop    # from /tmp/clubhouse-local when finished
```

The client's 5-minute idle timer is checked in Phase 1, with fake timers in the client tests. The server side of idling (leave, lease expiry) is covered here.

## Decisions for the owner

1. **Approve the registry design** (recommended).
2. **pg_cron purge:** yes or no.
3. **Run the integration script** once on a Mac with Docker. That is the only step left before the migration goes into innovation-engine's reviewed migration path for a database owner to apply.
