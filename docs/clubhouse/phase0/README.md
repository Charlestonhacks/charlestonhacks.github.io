# Clubhouse presence · Phase 0 findings and architecture choice

**Status:** draft for review, 14 December 2026. Nothing was changed in production. Production was inspected only with read-only catalog and log queries: definitions, grants, policies, publications and log counts, no member data. The earlier Realtime source analysis is in [realtime-findings.md](realtime-findings.md).

> **Update, 14 Dec 2026.** The owner approved this architecture together with the cleanup job. The migration, rollback and tests now live in Innovation Engine's reviewed migration path: [innovation-engine#549](https://github.com/deckerd451/innovation-engine/pull/549), with its runbook in `docs/CLUBHOUSE_PRESENCE.md` there. That version merges the heartbeat and the list into one `clubhouse_presence_sync` request. The draft registry SQL and the local integration script that used to sit in this folder have been removed so there is one source of truth. The browser controller is `clubhouse/presence.js`, which is not wired into the UI yet. The measured load and egress figures below replace the earlier estimates.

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
| No paid infrastructure | Data API requests aren't counted, but **their responses count toward the free plan's 5 GB monthly egress** (measured below), plus unlogged writes and **zero Realtime messages**. | Realtime messages, billed with fan-out (see below). |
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

> These were the first measurements, before names were limited to the visitor's room and capacity to 50. The revised design measured 1.8–12 MB/h for 10–50 visible visitors and 18 MB/h in the worst case. The current figures are in innovation-engine `docs/CLUBHOUSE_PRESENCE.md`.

The registry's polling cost was **measured on a local Supabase stack** (innovation-engine#549 CI, one combined request every 10 s, about 3% of syncs changing room):

| Visible visitors | Requests/hour | DB time per sync | Egress/hour (uncompressed bodies + headers) |
| --- | --- | --- | --- |
| 10 | 3,600 | 0.68 ms | 1.9 MB |
| 25 | 9,000 | 0.71 ms | 6.2 MB |
| 50 | 18,000 | 0.82 ms | 29 MB |
| 100 | 36,000 | 1.06 ms | 120 MB |

Database load is negligible. **Egress is the real limit:** 10 visible members for 4 hours a day is about 0.23 GB a month, and 50 is about 3.5 GB of the organization's shared 5 GB. The owner decision on this is recorded in innovation-engine#549.

## Complexity

- **Registry:** one table and three functions. The client needs three RPC calls on timers and no Realtime code. It is fully testable in plain PostgreSQL, and it relies on no Realtime internals (private topics, replay, the messages publication, token-refresh behavior).
- **Announcements:** two functions plus a policy on a Realtime-managed table. The client needs a private channel, replay configuration, deduplication and token-refresh handling. It can only be fully verified against a live Realtime server.

## Expired rows

Approved: a pg_cron job (`20261215b`) removes expired rows every minute. Measured on the stack, it cleared them in 52 s with no client traffic. Every sync also removes them, so a stopped job never shows stale people.

## What was validated

| Evidence | Result |
| --- | --- |
| Phase 0 registry draft (now superseded by the innovation-engine#549 suites), local PostgreSQL with the verbatim production Realtime functions | **37 checks passed.** Covers: opt-in, visitor, profileless and disabled denial; invisible members seeing nothing; verified and live names; virtual rooms only; no stored names or history columns; table unreachable and unwritable by members; session hijack refused; multiple tabs; tab and Clubhouse caps; revocation both directions; sign-out; lease expiry and purge; unlogged table; tag-only unchanged polls; 200-tab performance; existing objects byte-for-byte unchanged; clean rollback. |
| `run-phase0.sh` (broadcast alternative) | Passes its own suite. Retention and revocation limits as described above. |
| Realtime server source (`supabase/realtime` at `f331635`) | Presence payloads and keys are never authorized (the original design is rejected). Private topics are isolated. Replay. Token-refresh re-authorization. Database broadcast delivery. |

## Integration checks run in GitHub Actions, not on a Mac

GitHub-hosted runners have Docker, so the workflow `clubhouse-presence-integration.yml` in Innovation Engine starts a throwaway local Supabase stack there. The stack is Supabase CLI 3.6.0 with Postgres 17, Auth, PostgREST, Realtime and pg_cron; the job has no secrets and no project connection. It runs every check through real HTTP. **No local installation is needed.** Neither repository has a Codex environment configuration, so CI is the place this runs. On head `5210384`, 41 of 41 checks passed.

## Decisions for the owner

These are tracked in innovation-engine#549:
1. ~~The egress budget~~: decided 14 Dec 2026. Capacity is 50, with names only within the visitor's room.
2. Approval of the migration for manual application, then of the Clubhouse deployment.
