# Clubhouse multiplayer presence: implementation plan (for review)

**Status:** proposal, 14 December 2026. No code, database, policy or setting changes are authorized by this document.

> **Phase 0 update (14 December 2026):** the Architecture section below has been **superseded**. Client presence is rejected because the Realtime server never checks presence payloads or keys. The recommended design is a server-controlled, expiring presence registry with polling; see [`phase0/README.md`](phase0/README.md), which also compares it with database-generated Realtime announcements. Decisions applied: real names for consenting active members; a 5-minute idle timeout; opt-in and off by default; members may explore invisibly; virtual rooms only; free plan only.

**Goal:** let signed-in members who choose to be visible see each other inside the Clubhouse, so walking into the Lounge can mean bumping into someone real.

## What visitors would experience

- The panel shows a switch, **Be visible in the Clubhouse**, off by default. It is only offered to signed-in members with an active profile.
- When it's on, you appear as **a real person**, visually distinct from the ◇ characters: a different marker (●), your profile name, and the room you're in.
- Visibility is reciprocal. You only see other visible members while you are visible yourself.
- Entering a room prints "Ada● is here." On the map, each room shows a count of real people as well as the characters.
- Turning the switch off, signing out, closing the tab or going idle for 5 minutes removes you within seconds. Nothing is kept afterwards.
- There's no chat, no history, no "last seen", no list of who was here earlier, and no notifications.

## What this deliberately does not do

- **No guests or anonymous visitors.** That waits for the public-lobby work in innovation-engine #542.
- **No text chat.** Conversation stays on the BBS until the member-only history gate (#577/#578) ships.
- **No stored relationship, encounter or attendance data.** Being in the same room is not recorded and never feeds Nearify, Innovation Engine recommendations or anything else.
- **No new tables.** Presence lives only in memory in Supabase Realtime.

## Architecture

Use **Supabase Realtime Presence** on the existing project (`mqbsjlgnsirqsmfnreqd`) through the site's shared client. That means no new service and no new cost on the current plan.

1. **One private channel**, topic `clubhouse:presence`, joined with `config: { private: true }`. Private channels are authorized by Row Level Security policies on `realtime.messages`, and presence traffic carries the extension value `presence` ([Supabase: Realtime Authorization](https://supabase.com/docs/guides/realtime/authorization)).
2. **Two narrowly scoped policies** (a separately reviewed migration, the only database change):
   - `SELECT` on `realtime.messages` to `authenticated`, where `topic = 'clubhouse:presence'`, `extension = 'presence'`, and `private.current_active_community_id()` is not null. This lets visible members receive presence.
   - `INSERT` with the same conditions. This lets a member publish their own presence (`track`).
   - Both reuse the existing helper from `20261027_secure_bbs_and_private_messages.sql`, so disabled and profileless accounts are excluded the same way BBS posting excludes them.
3. **Presence payload:** `{ cid, room, v: 1 }` only. `cid` is the member's `community.id`; `room` is one of seven fixed room ids. No name, email, avatar URL, device or location goes in the payload. Each client resolves display names through the existing `community` read permissions, so a name shown is whatever that viewer could already read.
4. **Client:** a new `clubhouse/presence.js` with `join`, `track(room)`, `leave` and an `onSync` callback, loaded only after a member opts in. The engine gains a read-only `people` snapshot, mirroring how `real.js` works today.
5. **Kill switch:** the client checks a constant in `real-core.js`. If presence must stop, a one-line deploy turns it off, and dropping the two policies makes the server refuse joins.

## Security questions to settle before any code

| # | Question | Why it matters | How to answer |
| --- | --- | --- | --- |
| P0-1 | The project setting **Allow public access** governs whether every channel must be private. Turning it off is project-wide. | The BBS (`bbs_messages_channel`) and several Innovation Engine features use public channels today. Flipping the setting could break them. **The plan must not touch this setting.** | Verify in a local Supabase stack that a client joining `clubhouse:presence` **without** `private: true` cannot see or join the private channel while public access stays on. If it can, stop and redesign. |
| P0-2 | Presence payloads are written by the client. | A member could claim another member's `cid` and appear under their name. | Test whether an `INSERT` policy can constrain the payload (for example, `cid` must equal the caller's own active profile). If it cannot, choose between showing only a count per room (no names), or a small Edge Function that issues signed presence tickets. Decide before building. |
| P0-3 | Signing out or being disabled must remove access promptly. | Avoids a disabled account lingering. | Test that sign-out leaves the channel, that token expiry ends the subscription, and that disabling a profile denies the next join. |
| P1-1 | Rate and volume | Free-plan Realtime limits are 200 concurrent connections and 100 messages per second ([limits](https://supabase.com/docs/guides/realtime/limits)), with 2 million messages a month ([pricing](https://supabase.com/docs/guides/realtime/pricing)). | Track only on room change, with a minimum 3 seconds between updates. Opted-in visitors only. Each update is delivered to every visible member. With 50 visible members together for an hour, each changing rooms every 2 minutes, that's about 50 × 30 × 50 = 75,000 messages. About 25 such busy hours a month would reach the 2 million quota. Add a client-side cap, and recheck against real usage after week one. |

## Phases

| Phase | Scope | Gate to start |
| --- | --- | --- |
| **0 · Verify** | Run P0-1 to P0-3 against a local Supabase stack (Supabase CLI, no paid branch). Write the policy migration and its rollback. | Owner approval of this plan |
| **1 · Visible members** | Opt-in switch, the ● marker, people per room, arrival and departure lines. Feature-flagged off in production until reviewed. | Phase 0 passes; migration reviewed and applied by a database owner |
| **2 · Small gestures** | WAVE at a real person: an ephemeral Broadcast on the same private channel. Rate-limited, no free text, ignorable, with a local "hide this person" option. | Phase 1 in use for 2+ weeks with no safety issues |
| **Later** | Talking in rooms | BBS member-history gate shipped; moderation roles assigned (#542 permissions table) |

## Acceptance tests (Phase 1)

- Visitor, profileless and disabled accounts cannot join or receive presence. Checked against the server, not just the UI.
- An active member with the switch off neither appears nor sees anyone.
- Two active members, both visible, see each other's room within 3 seconds, including after reconnecting.
- Sign-out, switching accounts and closing the tab remove the person for everyone within 30 seconds.
- A client joining without `private: true` sees nothing (P0-1).
- A forged `cid` is rejected, or never shown (P0-2).
- No presence data appears in `localStorage`, URLs, logs or analytics.
- The BBS and Innovation Engine realtime features behave exactly as before.
- Accessibility: arrivals are announced politely in the log, and the switch is a labelled control.

## Rollback

Hide the switch by turning off the client flag. Drop the two `realtime.messages` policies to make the server refuse all presence. Nothing to clean up: no rows are written.

## Decisions for the owner

1. **Names or counts:** show visible members' names (preferred, needs P0-2 solved), or start with anonymous per-room counts.
2. **Idle timeout:** is 5 minutes right?
3. **Who applies the migration:** which database owner reviews and applies the two policies after Phase 0?
