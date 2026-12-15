# Phase 4 · The Lantern Hour (design, refined 15 Dec 2026)

Status:
- **Design approved in principle** (15 Dec 2026).
- **Solo prototype:** a draft PR (browser-local). Not deployed.
- **Solo:** released 15 Dec 2026 (#594).\n- **Multiplayer:** refined for review (below); draft server in innovation-engine #555, **not applied**. No production schema change and no multiplayer until approved.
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

## Multiplayer: refined for review (draft server: innovation-engine #555, NOT applied)

Operator decisions (15 Dec 2026):
- A moderation silence prevents multiplayer, but not solo play.
- Multiplayer postcards carry no names.
- Publicly readable rules and solutions are acceptable.

**Model.** The server keeps who is in a round and one ordered log of fixed actions. Every browser replays the log through the same `lantern.js` rules, so there's no game logic in SQL and no new service. The seat corners come from a server-chosen seed. The draft migration `20261217_clubhouse_coop.sql` reuses:
- the presence lease and visibility
- the member check
- social blocks and silences
- the single sync request

It **does not need room talk switched on**. Multiplayer starts **off**.

### Invitation and acceptance (voluntary, in the room only)

1. **Invite.** A visible member types LANTERN HOUR WITH OTHERS (or uses a button) to light a lantern and invite the room. This creates a forming round with them in seat 0.
2. **Seeing it.** Visible members **in the same room** see one line in their next sync: `Doug● is lighting a lantern. [[JOIN]] · [[NOT NOW]]`. Only the host's name is shown. Nobody outside the room, nobody hidden or private, and nobody in a block relationship with someone seated sees it.
3. **Not now.** This is local. Nothing is sent, so declining is invisible.
4. **Accept** is explicit and idempotent. Groups are 2–4; a fifth person is told it's full.
5. **Start.** Anyone seated can light the lanterns once two are present. Others in the room can still join while seats are free.
6. **No nagging.** One invitation per member per 10 minutes. An invitation nobody accepts lapses quietly after 10 minutes.

### Protection against forged, duplicate, conflicting and unauthorized actions

| Threat | Protection |
|---|---|
| Forged | Identity comes from the signed-in session, never from the client. A seat is bound to one member **and one presence session (tab)**: the same member in another tab is refused. Only the server sets seat, sequence, names and seed. Actions are a fixed verb with fixed argument values (thing, corner, seat): no free text, at most 200 bytes. |
| Duplicate | Each action carries a client id, unique per round. A retry returns the original sequence number, so it's recorded once. Accepting twice returns the same seat. Leaving is safe to repeat. |
| Conflicting | One total order per round (row lock plus `next_seq`). The rules resolve conflicts identically in every browser. For example, two people moving to the same dark corner: the first move wins, and the second person is told privately that it's taken. |
| Unauthorized | Refused for visitors; hidden, private, incomplete or disabled members; silenced members; blocked pairs (refused generically); the wrong room; a full round; a different rules version ("refresh"); and the switch off. Members have no table privileges; access is only through 6 RPCs. |
| Abuse | 4 actions per second per seat, 400 actions per round, one invitation per 10 minutes. |

### Efficient synchronization

- **One request, as now.** While multiplayer is on, the browser's existing sync calls `clubhouse_coop_sync` (presence + social + coop) instead of `clubhouse_social_sync`. At rest that adds **19 bytes** per sync (measured: 138 B vs 119 B body), and no extra requests.
- **In a round,** the client sends its cursor (last sequence) and roster version. The answer contains **only new actions**, and the roster **only when it changed**. With nothing new, no actions and no roster are sent. Sync runs every 3 s while in a round, like conversation.
- **Joining or rejoining** fetches the log once, in pages of 100. The worst case, a full 400-action round, measured 5 requests and 20 KB raw (4 KB gzip).

### Departures, continuation and conclusion

- **Who can leave how:** anyone, any time (LEAVE, QUIT, closing the tab). A lapsed lease (lost connection, idle tab), hiding a profile or exploring privately, a silence, a block of a seat-mate (the blocker leaves) or the switch going off are handled on the next sync by anyone in the round, and by the cleanup job.
- **What others see:** in every case, "X hangs up their lantern". The reason is never shown.
- **What carries on:** things the person carried are set down in their corner. The remaining players carry on; one person alone can finish or step out. If everyone remaining is READY, the room opens without waiting for someone who has gone. When nobody is left, the round ends.
- **Retention:** rounds, seats and actions are deleted 10 minutes after the end, or after 30 minutes with no actions.

### Measured operating costs (local Supabase stack, real Auth and Data API; #555 CI)

Lively play: an action every ~6 s per player, sync every 3 s, 8 bystanders syncing every 10 s.

| Rounds of 4 | Player requests/min | Player egress per hour (raw / gzip) | Latency p50 / p95 | Delivered | Delivery p50 / p95 | Replays agree | Tables |
|---|---|---|---|---|---|---|---|
| 1 | 25.3 | 977 / 842 KB | 5 / 10 ms | 100% | 1.5 / 2.7 s | yes | 240 KB |
| 3 | 25.8 | 998 / 862 KB | 4 / 7 ms | 100% | 1.6 / 3.0 s | yes | 344 KB |
| 6 | 25.6 | 987 / 853 KB | 4 / 5 ms | 100% | 1.5 / 3.0 s | yes | 432 KB |

**About 1 MB of egress per player-hour.** Projected from the measured rate, without compression:

| | Assumption | Egress per month | Share of the free plan's 5 GB |
|---|---|---|---|
| Realistic | ~8 rounds a week, 3 players, 30 minutes | **~51 MB** | ~1% |
| Busy | ~30 rounds a week, 4 players, 45 minutes | **~376 MB** | ~7.5% |

The free plan is never billed for egress, and the quota is shared with the rest of the organization (BBS, Innovation Engine). Storage is transient: under 0.5 MB even with 6 rounds open, and deleted after.

**Latency caveat:** latency was measured on a local stack. Production adds network time, but the request count and bytes don't change.

**A bug the measurement caught:** the first run found the "more to fetch" flag was set on empty answers, which made the catch-up loop spin. That is fixed, and a test checks it.

### Still to build after approval

The multiplayer client is not built yet. It needs:
- invitation UI
- seeded `freshRoom` (exporting the same `mulberry32`)
- seat ids `s0`–`s3` and canonical thing ids (the rules already accept them)
- name-free postcards
- switching the sync call while multiplayer is on

### Release steps (each separately approved)

1. Review innovation-engine #555 (draft migration, 64 real-stack checks, measured costs).
2. Build the client behind `COOP_ENABLED = false`, with browser tests against the local stack.
3. Apply the migration (multiplayer stays off), then a supervised pilot, then a review.

## Questions for the operator

None blocking. Each release step above needs its own approval.
