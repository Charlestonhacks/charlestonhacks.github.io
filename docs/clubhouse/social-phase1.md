# Clubhouse social interaction, Phase 1: architecture and security review

Status: **design approved by the owner on 14 Dec 2026 (WAVE and SAY, 3 s / 10 s refresh, 10-minute message retention, report retention of 30 days after resolution and 90 days at most, temporary mute, permanent block, existing member identities, no guest messaging, no paid infrastructure). Draft implementation, not applied or deployed.** Moderation owner: the owner, with a trusted CharlestonHacks administrator as backup (to be designated). Release procedure, evidence and egress: innovation-engine `docs/CLUBHOUSE_SOCIAL.md`.
Server: innovation-engine `supabase/sql/migrations/20261216_clubhouse_social.sql` (draft PR).
Browser: this repository, `clubhouse/social*.js` (draft PR, switched off until the server part is approved and applied).

## 1. Goal and scope

Real members who are visible in the same room can greet each other and talk, inside the adventure:

| Command | Effect |
|---|---|
| `WAVE` | `Ada● waves.` to everyone in the room |
| `WAVE TO Doug` | `Ada● waves to Doug Hamilton●.` to everyone in the room; Doug sees "waves to you" |
| `SAY hello` (or `"hello`) | `Ada● says, "hello"` to everyone in the room |
| `MUTE Doug` / `UNMUTE Doug` | hide or show Doug's messages for the rest of this visit, on this tab only |
| `BLOCK Doug` / `UNBLOCK` / `BLOCKS` | persistent; neither of you sees the other's messages or waves, nor can wave to the other |
| `REPORT` | report a message (also from the message's ⋯ menu), optionally blocking the sender |

Not in Phase 1: guest messaging, private messages, history, links, attachments, mentions outside the room, characters reacting to real messages.

## 2. What exists today (reviewed 14 Dec 2026, read-only)

- **BBS** (`assets/js/bbs.js`, table `public.bbs_messages`): permanent public chat. Insert policy requires `user_id = auth.uid()` and `username = private.current_active_community_name()` (no impersonation). Admin delete via `private.is_admin()`. Readable by any signed-in user. **No rate limit, no report, no block, no mute.** It subscribes to Realtime `postgres_changes`, but `bbs_messages` is not in the `supabase_realtime` publication (only `project_comments` is), so live updates rely on reloads and catch-up.
- **Direct messages** (`public.messages` / `conversations`): permanent 1:1 messages between active members; not suitable for ephemeral room talk.
- **Moderation tables**: none exist (no reports, blocks, mutes or silences anywhere in `public` or `private`).
- **Realtime authorization**: no policies on `realtime.messages`, so private Broadcast channels are not set up.
- **Clubhouse presence** (live): `private.clubhouse_presence` (UNLOGGED, `room`, `entered_at`, 90 s lease), `clubhouse_presence_sync` every 10 s per visible tab, `private.clubhouse_presence_member()` (active, directory-visible, complete profile, non-blank name, **live Auth session**), operator switch, pg_cron cleanup.

## 3. Options for delivery

| Option | Same-room enforced on every read | New polling | Latency | New infrastructure |
|---|---|---|---|---|
| A. Permanent table + Realtime `postgres_changes` (BBS model) | No: RLS on change feeds can't follow room moves cheaply; permanent history | none | ~instant | publication change, permanent history |
| B. Realtime Broadcast, private channel per room | **No**: channel authorization is checked when joining, so a client that stays joined after leaving the room keeps receiving | none | ~instant | Realtime authorization setup |
| **C. Piggyback on the presence sync (proposed)** | **Yes, every read**, from the server-side presence row | none at rest; faster refresh only during an active conversation | ≤ 3 s talking, ≤ 10 s otherwise | none |

**Proposal: C.** One new RPC, `clubhouse_social_sync`, *replaces* `clubhouse_presence_sync` in the browser. It calls the unchanged presence function internally (so presence behaviour can't drift and rollback is "use the old RPC") and appends the room's new messages. Same request count as today at rest.

**Adaptive refresh (needs approval):** while a conversation is active in your room (a message seen or sent in the last 60 s, and at least one other member present), the existing single-flight refresh runs every 3 s instead of 10 s, then drops back. Nothing changes while hidden, idle, offline or alone. Worst case, 50 visible tabs all in active conversations is ~17 requests/s of a cheap function; unchanged responses are ~100 bytes.

## 4. Server design (innovation-engine migration)

All objects in schema `private`, RLS on, revoked from `PUBLIC, anon, authenticated`. Only the RPCs below are exposed, all `SECURITY DEFINER`, `search_path = ''`, granted to `authenticated` only.

**Tables**
- `clubhouse_social_messages` (UNLOGGED): `id`, `room`, `sender` (community id), `sender_name` (server snapshot of `community.name`), `kind` (`say`/`wave`), `text`, `target`, `target_name`, `created_at`. **Kept 10 minutes** for delivery, then deleted by the cleanup job. Not in backups or the WAL. Never exposed directly.
- `clubhouse_social_retracted` (UNLOGGED): ids an admin removed, 10 minutes, so open clients take them off screen.
- `clubhouse_social_blocks`: `blocker`, `blocked` (community ids), `created_at`. A member's own safety setting, kept until they unblock; deleted with either profile.
- `clubhouse_social_reports`: see §6, **only if the moderation policy is approved**.
- `clubhouse_social_silences`: admin-issued `until` per member.
- `clubhouse_social_switch`: operator on/off, separate from the presence switch.

**RPCs**
- `clubhouse_social_sync(p_session, p_room, p_known, p_after)` → presence result plus `social: {on, messages[], removed[], cursor}`.
- `clubhouse_social_send(p_session, p_kind, p_text, p_target)` → `{ok, id}` or `{ok:false, reason}`.
- `clubhouse_social_block(p_session, p_message, p_name)`, `clubhouse_social_unblock(p_handle)`, `clubhouse_social_blocks()`.
- `clubhouse_social_report(p_session, p_message, p_reason, p_note, p_block)`.
- Admin (`private.is_admin()`): `clubhouse_social_admin_reports()`, `clubhouse_social_admin_act(p_report, p_action, p_days)`.

**Who may send:** the caller must pass `clubhouse_presence_member()` with no refusal (active, directory-visible, complete profile, named, live Auth session), the social switch must be on, the caller must not be silenced, and `p_session` must be the caller's own live presence row. **The room comes from the server**: the room the member is *shown* in (their most recently entered live tab, the same rule presence uses). The browser never says which room to post to.

**Who receives:** on each sync, after the presence update, a message is returned only if all hold:
1. its room is the room the caller is shown in now;
2. it was created at or after the caller entered that room (`entered_at`), so arriving never reveals earlier talk, and it is under 2 minutes old;
3. its id is after the caller's cursor;
4. neither member has blocked the other.

At most 30 per response. Senders also get their own messages back, flagged `you`, as delivery confirmation.

**Response fields per message:** `id`, `kind`, `name` (server snapshot), `you`, `text`, `to` (target name), `to_you`, `at`. Never community ids or user ids.

## 5. Abuse controls

| Control | Where | Value (proposed) |
|---|---|---|
| Length | server | SAY 1–280 characters after cleaning |
| Cleaning | server **and** browser | control, format, bidi-override and zero-width characters removed; ◇ and ● removed (can't fake a character or a member mark); whitespace collapsed; no newlines |
| Rendering | browser | text nodes only: no HTML, no game markup, no links (URLs show as plain text) |
| Rate: say | server | 5 per 15 s and 40 per 5 min per member |
| Rate: wave | server | 6 per minute; the same person at most once per 30 s |
| Duplicates | server | identical text from the same member within 60 s refused |
| Room flood | server | 60 messages per minute per room |
| Table cap | server | refuse when 5,000 live rows (abuse backstop) |
| Impersonation | server | sender and target names come only from `community.name`; the browser never supplies a name to display |
| Wave-to lookup | server | resolves only among members shown in the same room; "not here", "more than one", blocked and absent all answer the same way to avoid enumeration (except "more than one", which reveals nothing outside the room) |
| Block | server | both directions, messages and waves; silent to the blocked person |
| Mute | browser | this visit, this tab; no server state |
| Report | server | per §6; 10 per day per member, one per message per reporter |
| Silence | server (admin) | 1 day / 7 days / until lifted |
| Kill switches | both | `private.clubhouse_social_switch` (instant, no deploy) and `SOCIAL_ENABLED` in `clubhouse/social-ui.js` (one line, one deploy) |
| Concurrency | server | per-member advisory lock around rate checks and insert |

## 6. Moderation and retention policy (**approved 14 Dec 2026**)

Room conversation is ephemeral. Without a report, nothing outlives 10 minutes on the server, and nothing is ever written into the saved adventure (browser) or any log by the Clubhouse.

**Proposed report policy:**
- **What is kept:** when a member reports a message, a copy of *that one message* (text, kind, room, time), the sender's community id and name at that time, the reporter's community id, a reason category (`spam`, `harassment`, `unsafe`, `impersonation`, `other`) and an optional note (≤ 500 characters). No surrounding conversation, no other members.
- **Who can see it:** designated moderators only: an active admin (`private.is_admin()`) who is also listed in `private.clubhouse_social_moderators`, checked by the server on every call. They use the moderation panel at `/clubhouse/moderate/`. Senders are never told who reported them.
- **How long:** deleted 30 days after it is resolved, and in any case 90 days after it was made (cleanup job). Deleted with the reporter's or sender's profile.
- **Actions:** dismiss; remove the message (also from open screens); silence the sender for 1 day or 7 days; or, separately and under existing admin processes, disable the account.
- **Review:** moderators check the panel at least daily (the owner, with a designated backup). The SQL script `supabase/sql/ops/clubhouse_social_reports.sql` remains as a read-only fallback.
- **Members are told** all of this in TALK RULES ("How talking works" in the panel), in a one-time note the first time talking is possible, and in the report step itself.

Talk can't be switched on until reports are on, and reports can't be switched on until a moderator is designated (enforced by the operator scripts).

## 7. Threat model and review

| Threat | Mitigation | Residual risk |
|---|---|---|
| Eavesdropping on a room you're not in | Recipient room comes from the server-side presence row on every read; no Realtime channel to stay joined to | An admin with database access can read the last 10 minutes |
| Reading talk from before you arrived | `created_at >= entered_at` | none known |
| Sending as someone else | Names come from `community.name`; `auth.uid()` must match the presence row's owner; live session required | A member can change their profile name (existing behaviour across the site) |
| Faking a character or system line | ◇ and ● stripped; text always rendered inside `Name● says, "…"`; no newlines | Quotes inside quotes are shown as typed |
| XSS or markup injection | Text nodes only; game markup parser never sees member text | none known |
| Spam and floods | Per-member, per-room and global limits; duplicate check; silence; switch | Several accounts could still coordinate; each still needs a complete, active, visible member profile |
| Harassment | Block (both ways, persistent), mute, report, silence, disable | Phase 1 has no automatic content filter |
| Enumerating who is online | Wave-to resolves only in your room with uniform answers; counts already public to visible members | — |
| Stale session after sign-out | `auth.sessions` check on every call (same as presence) | none known |
| Disabled or hidden member | Fails `clubhouse_presence_member()` | — |
| Message retention by accident | UNLOGGED table, 10-minute deletion every minute; sync also trims | If the cleanup job stops, each sync still trims rows older than 10 minutes |
| Saved adventures | Social lines are never in game state; cleared from the window on hide, sign-out and account switch (same as presence) | Text already on someone's screen can be copied or screenshotted by them |
| Load | No new polling at rest; adaptive 3 s only while talking; ≤ 30 messages per response | Worst case ~17 req/s with 50 tabs all talking |
| Children | Members only (adult community accounts); report and block available | No age-specific controls in Phase 1 |

## 8. Browser design

- `clubhouse/social.js` (DOM-free): parses commands, cleans text, turns server messages into lines, tracks the cursor and mutes in memory.
- `clubhouse/presence.js`: switches to `clubhouse_social_sync` when social is on (falls back to the presence RPC if the new one isn't installed); passes `p_after`; delivers `social` to a listener; supports the adaptive interval; adds `send()` that triggers an immediate sync.
- `clubhouse/social-ui.js`: prints lines (green ● name, a speech style distinct from the characters' amber), the ⋯ menu per message (Wave back, Mute, Block, Report), and room chips **WAVE** and **SAY…** when real members are present. Lines carry `has-real` so they're cleared with presence lines.
- Same gates as presence: signed in, profile eligible, **visible** (opted in). Visitors and hidden members get an explanation instead.

## 9. Rollout

1. Review this proposal; approve or change the moderation policy (§6) and the adaptive refresh (§3).
2. Integration tests on a throwaway local Supabase stack in CI (included in the innovation-engine PR).
3. Apply the migration by hand with precheck → apply → verify, switch **off** at first.
4. Deploy the browser PR (social stays dormant while the switch is off), then turn the switch on and test with two members.
5. Pause: `clubhouse_social_pause.sql`. Roll back: drop the social objects; presence is untouched.
