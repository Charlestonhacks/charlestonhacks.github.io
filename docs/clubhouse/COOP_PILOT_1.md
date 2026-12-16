# Lantern Hour multiplayer: pilot 1 findings and refinements

Pilot: 15–16 Dec 2026, two pilot accounts on one desk, supervised. Multiplayer was switched off,
the pilot list was emptied and all rounds were deleted afterwards (verified). It stays off until a
separate approval.

These refinements are drafted for review. The browser part is in this repository. The database part
is a separate migration in innovation-engine (`20261222_clubhouse_coop_away.sql`), which is **not applied**.

## 1. Background tabs: temporary inactivity versus deliberate departure

**Problem (found by reading the code; not observed in the pilot).** A hidden tab stops syncing.
Its presence lease lapses after 90 s, and the server then steps that player out of the round as if
they had left.

**Change.** The browser tells the round once that it has stepped away. Nothing else is sent while
hidden, so there is no background polling.

| What happened | Treated as | Seat |
|---|---|---|
| Tab goes into the background (`visibilitychange` → hidden) | temporary | one `clubhouse_coop_away` call; with the new migration the server holds the seat for **5 minutes** after the lease lapses; the others see "X has stepped away for a moment", then "X is back" |
| Back within the grace period | — | next normal sync renews presence; the server clears *away*; you see "Welcome back. Your lantern stayed lit" |
| Not back in time | — | stepped out as `away`; the others see "X's lantern burns low and goes out while they're away"; you see why when you return |
| QUIT | deliberate | `clubhouse_coop_leave` at once (unchanged) |
| Hide me (this tab or another tab of the account) | deliberate | leave at once (unchanged) |
| Sign out | deliberate | leave at once in this tab, **and now in the account's other tabs**, including background ones, while their sign-in still works |
| Closing or navigating away (`pagehide`) | deliberate | leave at once (unchanged) |
| Account switch in the same tab | deliberate | the old account's round is dropped in the browser and its lease lapses within 90 s (unchanged). One known gap: if that tab had *already* stepped away and a different account signs in elsewhere **without** signing out first, the old seat can be held for up to the 5-minute grace period |
| Revoked eligibility: multiplayer off, removed from the pilot, silenced, profile hidden or incomplete, block | deliberate | stepped out on the next reconcile; an *away* hold never protects these |
| Lost connection or a crashed tab | — | no away call, so the lease lapses as before (90 s) |

Privacy:
- General visibility is unchanged. An away member drops out of the room's presence list after the
  usual 90 s.
- Only the people in that round see the away line, and they already know the name.
- The name is forgotten when the seat is stepped out, as before.

Compatibility. The browser works with either database:
- Without the migration, `clubhouse_coop_away` doesn't exist. The browser ignores that and the seat
  lapses as before.
- With the migration and older browsers, no away call is made and nothing changes.

## 2. "Reconnected." wording

The presence story now remembers *why* checks paused:
- a background tab says **"Welcome back."**;
- being offline says **"Back online."**;
- only a real failure says **"Reconnected."**

The pilot's message came from a background pause (the other window was in front).

## 3. Smaller fixes

- `POSTCARDS` inside the Back Room (alone or shared) lists your postcards and keeps you in the room.
- The ending offers one postcard line, not two: the shared duplicate is removed, and the remaining
  line says "kept in this browser only", which is true for both.
- Endings mention only what happened: the Night Sky Nook says "a beanbag sunk under the stars" only
  if someone used a beanbag. Rules version unchanged: this is ending text and a flag only.
- NOT NOW lasts for that invitation for the rest of the visit, including reloads. It is kept in this
  tab's `sessionStorage`: only round ids, at most 20, never sent.
- HELP in a shared round explains that panels list only what you've seen, that SHOW shares a thing,
  and how to decide with signals.

## 4. Shared decisions: investigation only

What we saw:
- The fuse decision stalled at "Your call."
- Two people could see different panels.
- The only tools were signals, and a suggestion from outside the game broke the stall.

What the rules allow today:
- SHOW adds a thing to everyone's panel.
- YOUR CALL hands the choice over, TRY IT agrees, and WAIT / NOT SURE hold off.
- There is no way to propose a specific combination, such as "fog + lights + radio".

Options for later, **deferred** until a pilot with independent participants (who aren't one person
at one desk):
1. a PROPOSE action, so you can show a combination you'd choose and others can TRY IT or NOT SURE it;
2. a short shared "plan" line on everyone's panel after two people SHOW the same thing;
3. fixed phrase chips ("this one?", "not that") tied to a thing.

None of these adds free text. Each needs a rules version bump and server validation. The HELP change
above is the only change now.

## 5. Next pilot (needs separate approval)

- Three or four independent members, on their own devices, including a phone.
- A non-pilot account checking it sees nothing.
- A real network drop.
- A background tab within and beyond the 5-minute grace period.
- Sign-out in another tab while away.
- The free-text check.
- Watch the sync rate per player (the pilot measured about 12 a minute against a design of 20; most of
  the difference is hidden tabs pausing).
