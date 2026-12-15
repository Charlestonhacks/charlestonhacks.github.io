# Phase 4 · The Lantern Hour (design, refined 15 Dec 2026)

Status:
- **Design approved in principle** (15 Dec 2026).
- **Solo prototype:** a draft PR (browser-local). Not deployed.
- **Multiplayer:** for review only (below). No schema, server or settings change until approved.
- Room conversation stays paused, "Member since" stays deferred, and the BBS authorization migrations are untouched.

## Decisions recorded

- Groups of 2–4.
- Fixed signals only while room talk is paused.
- The solo version comes first and is open to visitors.
- Optional browser-local postcard, with no real participant names by default.
- No scores, rankings, personality assessments, automatic relationship changes or Yarn Wall entries.
- Participants' choices are never interpreted as traits.
- Explicitly voluntary: no compulsory blackout and no requirement to take part.

## The experience

**Where.** Behind the lounge **bookshelf** there's a door to the Back Room, sealed in 1987 "because we couldn't agree what it should be". The bookshelf, or **LANTERN HOUR** typed anywhere, offers it in one optional line. The rest of the Clubhouse stays lit and unchanged, and nobody is pulled in.

**What people do.** Each lantern lights one corner:
- **The little stage:** a piano missing three keys, a mirror ball, a slide projector of 1987.
- **The kitchenette:** a percolator, a mint-green fridge with a 1987 Moon Pie, a recipe box.
- **The workbench:** a ham radio, a soldering station, string lights, a putty knife.
- **The window nook:** a painted-over skylight, a telescope, a fog machine, beanbags.

With 2–3 lanterns one corner stays dark, and someone can carry their lantern there.

| | Examples |
|---|---|
| **Curiosity** | Hidden things reward poking around: piano keys behind a recipe card "for safekeeping", a note in the piano bench, the radio's three stations (a call-in show asking whether a pelican can be a friend, marine weather, a patient Morse message). |
| **Humour** | The fridge hums in B flat. A smoke detector chirps a disappointed song at the fog machine, and Kettle◇ chirps back from the lounge. The Moon Pie is put back respectfully. |
| **Experimentation** | The fuse panel manages 5 amps and the room wants more. An overload pops a harmless fuse, a betrayed moth flies out, and you carry on. Combinations surprise: fog in the projector beam makes ghosts; fog under the mirror ball makes 1987. Everything can be undone. |
| **Different approaches** | Explore everything first, or decide early. Move lanterns into the dark. Pass things across the room (the keys to whoever is at the piano, the knife to whoever is at the skylight). Or just sit on a beanbag. |
| **Meaningful group choices** | Power is scarce, so the group chooses what the room becomes. The room opens only when **everyone** says READY, and any change of plan clears READY. |
| **Many good outcomes** | The Ghost Cinema · The Listening Room · The Midnight Kitchen · The Night Sky Nook · The 1987 Dance Floor · The Tinker Annex · hybrids ("…, mostly (and a little …)") · and **The Quiet Room**, a satisfying ending in which hardly anything is switched on. The ending describes only what is actually on or done. |

**What it never does.**
- No score, points, timer, fail state, ranking, streak or "play again" prompt, and no change to the adventure score.
- Nothing describes the people or what their choices "say about them".
- No relationship, profile or Yarn Wall effects.

**Communication.** Fixed verbs (SHOW, TRY, TAKE, GIVE, MOVE, POWER, UNPLUG, READY, LEAVE) plus fixed signals: *Ooh, look at this · Let's try it · Wait for me · Not sure · Your call · Ha!*. Free text has nowhere to go.

**Keepsake.** **KEEP A POSTCARD** saves "<room>, <month>" in this browser only. In multiplayer, the postcard has no names by default. It shows "with 2 others"; adding first names would be an explicit per-postcard choice, and only if the operator wants that option at all.

## Solo prototype (built: draft PR)

- Two fictional companions◇ hold the other lanterns. They have fictional tastes (Maya◇ would keep the radio on, Rosa◇ wants the slides big), and they show things, suggest experiments and pass things when asked. **They never decide.** They follow the player's READY, sometimes saying they'd have gone another way.
- **Leaving:** QUIT any time; the room waits, saved in this browser. Resuming isn't counted as a new start.
- **Rules:** `clubhouse/lantern.js` is pure and **seat-generic**, with one reducer `act(state, seat, verb, arg)`. The multiplayer version replays the same rules for people.
- **Tests:** 12 unit tests (all outcomes, the overload, private corners, carrying and giving, READY, departures, the parser, companions not deciding, engine integration, no score, resume, the analytics allow-list). The browser test passes 23/23 on desktop and phone. All existing suites still pass.

## Multiplayer: for review before any server work

### Approach: a shared, ordered action log; the same rules replayed on each client

The server keeps **who is in a round and the order of actions**. Every client replays the log through the same deterministic `lantern.js` rules and shows each person only their own lines (their corner, their LOOKs) plus shared ones.

- No game logic is ported into SQL, and there is no new service.
- **Honest limit:** the contents of every corner are in the public JavaScript, so a determined player could read them. That's acceptable for a friendly game with only fixed text and nothing sensitive; corner privacy is part of the game, not a security boundary.
- Each round pins a `rules_version`, and a client with a different version is asked to refresh before joining.

### Schema (Innovation Engine migration, not applied)

| Table | Columns | Notes |
|---|---|---|
| `clubhouse_coop_switch` | `id bool pk`, `enabled bool`, `updated_at`, `updated_by` | Same pattern as `clubhouse_social_switch`. Off by default. |
| `clubhouse_coop_rounds` | `id uuid pk`, `room text` (one of the 7 rooms), `seed int`, `rules_version smallint`, `status` (`open`, `done`, `ended`), `created_at`, `last_action_at`, `ended_at` | At most one open round per room. |
| `clubhouse_coop_seats` | `round_id` (fk, cascade), `seat smallint 0–3`, `member_id uuid` (community id), `session uuid` (presence session), `joined_at`, `left_at`, `left_reason` (`leave`, `idle`, `hidden`, `blocked`, `paused`) | Primary key `(round_id, seat)`. One open seat per member across all rounds. |
| `clubhouse_coop_actions` | `round_id` (fk, cascade), `seq int`, `seat smallint`, `verb text`, `arg jsonb`, `client_id uuid`, `created_at` | Primary key `(round_id, seq)`; unique `(round_id, client_id)` makes retries safe. The `verb` is a fixed enum. `arg` is validated: thing and corner ids from fixed lists, target seat in the round, at most 200 bytes. **No free text is stored.** |

**Retention:** a round and everything in it is deleted 10 minutes after it ends, or after 30 minutes with no actions. A `clubhouse-coop-cleanup` job runs every minute through `pg_cron`, like the presence and social cleanups that already run there. Nothing is written to profiles, connections or the adventure save.

### Authorization model

- **RLS** on all four tables, with **no** policies and **no** table privileges for `anon` or `authenticated`. Access is only through RPCs. They are `SECURITY DEFINER` with `search_path` pinned; EXECUTE is revoked from `public` and `anon` and granted to `authenticated` only.
- **Identity** comes from `auth.uid()`, through the existing `clubhouse_social_caller` (an active, non-disabled community profile). Clients never send a member id or a name. Names come from verified profiles, cleaned as presence cleans them.
- **Same audience as presence.** Every call requires a live presence lease for the caller's `session`, visible (not private or hidden), in the round's room.
- **Blocks.** Joining is refused if any present seat has a block with the caller in either direction (`clubhouse_social_blocked`), with a generic message. If someone blocks a seat-mate mid-round, **the blocker's** seat leaves on their next call, shown only as an ordinary "hangs up their lantern".
- **Silenced members:** decide whether a moderation silence also excludes them from rounds. Suggested: yes, for simplicity.
- **Switch.** When the server switch is off, `join` and `act` are refused and sync returns `paused`. Clients end the round gently, and the solo version stays available.
- **Rate limits:** 1 join per 10 s, 4 actions per second per seat, 400 actions per round.
- **Moderators** get no special read access. There's nothing to read but fixed text.

**RPCs:**
- `clubhouse_coop_join(p_session, p_room, p_rules)` → `{round, seat, roster, actions}`. Joins the room's open round if it has fewer than 4 present seats, or starts one (posting one neutral line to the room).
- `clubhouse_coop_act(p_session, p_round, p_verb, p_arg, p_client_id, p_after)` appends with the next `seq` under a row lock on the round, giving one total order, and returns the actions after `p_after`.
- `clubhouse_coop_sync(p_session, p_round, p_after)` returns new actions, the roster and the status. It runs every 3 s while in a round, like conversation.
- `clubhouse_coop_leave(p_session, p_round)`.

### Operating costs

- **No new service or paid infrastructure:** the existing Supabase project (free plan) and its `pg_cron`.
- **Load per active participant:** one sync every 3 s while in a round (about 20 small requests a minute, a few KB each), on top of the existing 10 s presence sync. A 30-minute round for 4 people is about 2,400 requests and roughly 10 MB of egress.
- **Storage:** a few hundred rows per round, deleted within minutes of the end. One cron job per minute.
- **Watch:** egress and database load on the Supabase usage page during the pilot. The server switch stops everything.

### Failure handling

| Situation | What happens |
|---|---|
| Someone leaves (LEAVE, hides, explores privately, signs out, switches account) | The client calls `leave` first. The server also enforces it on every call (no valid visible presence → seat left). Others see "X hangs up their lantern"; what they carried is set down in their corner. |
| Inactive or disconnected | The presence lease lapses after 90 s, and the next sync by anyone marks the seat left as `idle`. Shown in the same neutral words; it doesn't say why. If they come back, they can join an empty seat. |
| Only one person remains | They can finish alone (READY opens the room) or step out. |
| Nobody acts for 30 minutes | The round ends quietly with no outcome; the cleanup deletes it. |
| READY and departures | READY needs everyone present. If everyone left behind is ready, the room opens without waiting for someone who has gone. |
| Network errors and retries | Every action carries a `client_id`. A retry is a no-op, and an unclear result is reconciled by the next sync (the action appears, or it doesn't). Same pattern as the Guestbook. |
| Simultaneous moves | One total order through `seq`. The second person to claim a corner gets "someone's lantern is already there", privately. |
| Membership or visibility changes (profile hidden, disabled, membership revoked) | The next call is refused and the seat leaves. No lines naming them remain once the round is deleted. |
| Blocks mid-round | The blocker leaves, as above. |
| Version skew | Join refused with "refresh to join". The rules version is pinned per round. |
| Server paused or unreachable | "The lanterns flicker out; the Back Room is closed for now." Backs off like presence. Solo still works. |
| Sign-out or account switch in another tab | Existing cross-tab handling clears member lines, and the round seat leaves. |

### Release steps (each separately approved)

1. Solo prototype: review the draft PR, then deploy.
2. Innovation Engine migration PR with real-schema integration tests on the local stack, covering:
   - exact production ACLs
   - visible, hidden, private, disabled and profile-less callers
   - blocks both ways and silences
   - leave, idle and lease lapse
   - retries and order
   - pause, retention and rate limits

   **Not applied without approval.**
3. Site PR for multiplayer behind `COOP_ENABLED = false`.
4. A supervised pilot (like the talk pilot), then a review.

## Questions for the operator

1. Should a moderation silence also exclude someone from rounds? (Suggested: yes.)
2. Multiplayer postcards: no names at all, or allow an explicit per-postcard choice to add first names?
3. Is the replay model acceptable, where corner contents are discoverable in the public code, or must corners be server-private? That would mean porting the rules into SQL: more work and more to review.
