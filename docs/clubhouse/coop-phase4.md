# Phase 4 · First cooperative experience: "The Lantern Hour" (design, for review)

Status: **design only, not implemented.** No code, schema or settings change until approved. Room conversation stays paused. BBS authorization migrations are untouched.

## Intent

Voluntary cooperation that lets members experience one another in unfamiliar circumstances. No competition, no individual scoring, no rankings, no streaks or rewards for coming back. People, not an AI, do the cooperating.

## The experience

**Premise.** The Clubhouse lights go out. Kettle◇ (the espresso machine) mutters that the old fuse box needs resetting, and nobody can see the whole wiring plan. Anyone who lights a lantern sees one part of it.

**Who.** 2–4 signed-in members who already chose **Appear to members here**, in the same room. Everyone joins by an explicit act: **LIGHT A LANTERN** (a command or a button). Starting it in a room posts one neutral line to that room only: `Doug● lit a lantern. LIGHT A LANTERN to join, or carry on.` There are no notifications, no pings outside the room, and no repeated nudges. It can start in any room, so no gameplay is needed to reach it.

**Unfamiliar circumstances.** It's dark, the seats are dealt at random, and each person holds clue cards the others can't see. For example:
- "The kettle and the jukebox can't share a circuit."
- "Pixel needs something warm left on."
- "The roof lights were on the same switch as the porch, once."

Nobody can finish alone, and there is no fixed leader.

**What people do** (fixed verbs, no free text, so it works with room talk paused):
- **SHOW CARD:** reveal one of your cards to the group.
- **FLIP switch:** visible to everyone, and anyone can flip it back.
- **Fixed signals:** *I think so · Not sure · Wait for me · Your call · Try it · Nice.*
- **READY:** the lights come on only when everyone present is ready. There is no fail state and no timer; a wrong combination just flickers and Kettle◇ sighs.

**Room for personality, not a score.** Several switch settings satisfy all the clues, so the group's remaining choices are expressive: which rooms get light first, and whether the jukebox or Pixel's heater stays on. The ending reflects what *this* group chose, e.g. "You kept the roof's string lights and Pixel's heater; the jukebox can wait." Then comes one optional, shared moment: each person picks what their lantern showed them in the dark (one of three fixed images), and the picks are revealed together. It's a light glimpse of each other, with no assessment and no stored profile.

**Ending.** "Doug●, Descartes● and you got the lights back on." Each person can keep a postcard of it in **this browser only**. Nothing is added to the adventure score, trophies, the Yarn Wall or any relationship. There is no "play again" prompt.

**Leaving** is always fine. **LEAVE** blows out your lantern; so do hiding, exploring privately, signing out and going idle. Cards you already showed stay on the table. Unshown cards are dealt to whoever remains, so the puzzle stays solvable. If one person remains, the round ends gently.

**On your own.** With no other members around, the characters◇ can hold the other lanterns, clearly marked as fictional. This runs entirely in the browser and is open to visitors too, so the experience is learnable before anyone plays with people.

## Safety and privacy

- **No free text,** so there is no new moderation surface. Every line comes from fixed, authored text.
- **Blocks are respected.** You can't share a round with someone either of you has blocked (the server checks the existing `clubhouse_social_blocked`). The refusal is generic and doesn't say who.
- **Same audience as presence.** Only visible members in the same room are involved, enforced by the server on every call. Hidden, private, disabled or profile-less accounts can't join.
- **Short retention.** Rounds and their actions are deleted 10 minutes after the round ends, like room messages. Nothing goes into saved adventures. Lines naming members are cleared on hide, sign-out and account switch, as now.
- **No relationship or profile effects,** and no automatic connections. Names come from verified profiles, as in presence.
- **Two switches:** a client flag (`COOP_ENABLED`, default off) and a server pause row, as with talk.
- **Usage counts:** only `coop_activity` `{activity: 'lantern_hour', step: start | finish}`, with consent as now. No duration, outcome, group size or participants.

## Reuse of the existing multiplayer architecture

| Need | Reused | New (needs approval) |
|---|---|---|
| Who is here, same-room scoping, opt-in, idle, refusal | `clubhouse_presence_sync` and the presence controller | none |
| Polling cadence | the 10 s sync; 3 s while a round is active (as during conversation) | none |
| Identity, names, blocks | `clubhouse_social_caller`, verified names, `clubhouse_social_blocked` | none |
| Pause | pattern of `clubhouse_social_switch` | a `clubhouse_coop_switch` row |
| Shared round state | none | `clubhouse_coop_rounds`, `clubhouse_coop_seats`, `clubhouse_coop_actions`; RPCs `clubhouse_coop_join / act / leave`, with round state returned through the existing sync |
| Seat-private clue cards and solution check | none | server-side, so one player's unshown cards are never sent to another |

All of it lives in the existing Supabase project (free plan), with no new service and no Realtime. Actions are a small enum (`show`, `flip`, `signal`, `ready`, `leave`) with a small integer argument, rate-limited per member.

## AI

None in the first release. Kettle◇'s hints are fixed and appear only when the group asks (**HINT**). Any later AI role would only suggest a question for people to ask each other. It would never play, decide or judge.

## Accessibility

Text-first, with a button for every verb and screen-reader announcements for others' actions. There's no time pressure, and it works on phones.

## Release plan (each step a separate reviewable PR)

1. **Solo version with characters** (client only, no server). Settles the puzzle text, feel and accessibility.
2. **Innovation Engine migration PR,** with real-schema integration tests on the local stack (exact production ACLs, blocks, hidden or private members, account switch, leave and redeal, retention, pause). **Not applied without approval.**
3. **Site PR for multiplayer,** behind `COOP_ENABLED = false`.
4. **A supervised pilot** like the talk pilot, then a review.

## Questions for the operator

1. Is a structured-signals-only design right while room talk stays paused? (When talk resumes, SAY simply works alongside.)
2. Groups of 2–4, or allow up to 6?
3. Should the solo version with characters ship first and be open to visitors?
4. Is a postcard kept in this browser only acceptable, or should there be no keepsake at all?
