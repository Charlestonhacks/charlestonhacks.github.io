# The Clubhouse · early access

An early-access text adventure at `/clubhouse/`, linked from the homepage navigation in place of Chat. It's a phosphor-terminal clubhouse with a lobby, lounge, workshop, sandbox, roof and a cellar archive. You explore by typing or tapping, and it opens onto the real CharlestonHacks community.

It is built from Claude's prototype. Fictional characters, treasures, puzzles, the jukebox, the mural and the reformed grue all stay. The prototype's simulated community features (fake chat, fake BBS posts, fake recommendations and fake relationship scores) have been removed. Real community data comes only from existing production sources, and it is read-only.

## Try it

```bash
python3 -m http.server 3000      # from the repo root
open http://localhost:3000/clubhouse/
```

Your adventure saves in this browser's `localStorage` (see [Saved progress](#saved-progress)). **New game…** under the map, or typing NEW GAME, asks before clearing it.

## The home screen

`/clubhouse/` opens on a building (`clubhouse/home.js`, `home.css`), not the adventure: one question, *What brings you in?*, and five rooms that are the menu. Swipe, or press a dot, for a second building with five more. Everyday things happen inside the rooms (`clubhouse/rooms.js`), with the data, sign-in and policies the Clubhouse already had. Nothing new is stored.

| Room | Inside it | Opens elsewhere (↗) |
| --- | --- | --- |
| **The Roof** · Meet people | Your accepted connections and project teammates as a yarn map (`yarn-map.js`) and an alphabetical list | Innovation Engine people, Nearify |
| **The Lounge** · Say hello | Read and write Guestbook notes (members; visitors are asked to sign in and nothing is read) | Discord |
| **The Workshop** · Build something | One published need at a time; for members, up to three open projects they aren't on, with *Ask to join*. A need whose only link is this site's front page becomes an email to CharlestonHacks | The need's own link, Innovation Engine |
| **The Sandbox** · Play | **Paint** and **Make a tune**, Lantern Hour, Arcade and the text adventure | |
| **The Front Porch** · See what's on | The next event, then every event; posters of past events, one at a time; the last one, to follow up in Innovation Engine | RSVP on Meetup, Nearify check-in |

**Paint** (`#paint`: 12 by 12, eight colors) and **Make a tune** (`#tune`: eight steps, six notes that always agree, two drums, over a band that plays by itself in the same scale, grows with the squares and eases off late at night) are for making something and passing it on (`making.js`, `making-rooms.js`). A piece is a short code in a link, so nothing new is stored: *Hang it in the Lounge* posts that link as an ordinary Guestbook note, under the Guestbook's rules and moderation, and the Lounge draws such a note as the picture or the tune, with *Add to it*. *Send it to a friend* shares the same link; anyone can open it and add to it. Codes are checked exactly and only links to this page are drawn. There is a new idea every Monday, the same for everyone.

**Clubhouse Radio** (top of the Lounge) plays members' hung tunes back to back, newest first, eight bars each, with the band going on between them. It reads the same notes, up to four pages and 24 tunes, and takes a fresh list every lap. It goes on from room to room with a strip to stop it, and stops for games, the tune maker and a change of account.

The second building (`#more`), one purpose to a room:

| Room | Inside it | Opens elsewhere (↗) |
| --- | --- | --- |
| **The Harbor** · Explore Charleston | One local place at a time | That place's site |
| **The Newsstand** · Catch up | The latest newsletter, read right there, and earlier ones (`newsletter-archive.html`); three press stories (`news.html`) | The press stories, links in a newsletter |
| **The Swag Shop** · Pick a favorite | One thing at a time and a vote for it (`swag.js`, the same tally as `/swag.html`) | |
| **The Garden** · Help us grow | Donate or sponsor, by email | |
| **The Mailroom** · Stay in touch | Write to us | Newsletter sign-up, Meetup, social |

Signing in and the usage-count choice share one page (`#account`), behind the button at the top.

**No room links back to an older page of the site, and none opens a window to close.** Newsletters, past-event posters and votes come from the same pages and tables as before; the old pages still work on their own. The card game and the experiments page are reached from the adventure.

- **A failed read is never shown as empty:** it says so, keeps what was there and offers *Try again*. Signing out or changing account empties the private rooms, drops a draft and ignores late answers.
- **Addresses:** `#lounge` `#workshop` `#porch` `#roof` `#sandbox` `#more` `#charleston` `#news` `#swag` `#support` `#follow` `#account`, and `#play` for the adventure. The first home screen's `#build` and `#explore` still work.
- **Event returns** (`#event=…`) and the pilot (`?coop=1`) go straight to the adventure. Signing in from a room, or from the adventure, comes back to it.
- **The adventure leads back here.** DESK, HOST and CALENDAR, and the status bar's Home button, open the building or the room that was asked for. This replaced the Member Desk dialog, the welcome rail and the panel's list of links; `#desk` opens the building. The old BBS page, the Hacker Theater control room and the old hackathon project are no longer listed in the rooms; the pages are unchanged.
- **If the adventure can't start,** the building and each room say so and give a link that still works.
- **Usage counts** record a room only when someone is in the adventure. The building asks about counting once, for visitors who haven't answered.
- **Tests:** `tests/clubhouse-home.test.mjs`, `tests/clubhouse-rooms.test.mjs` and `tests/clubhouse_home_preview.py` (all in PR checks). Browser tests of the adventure open `#play`.

## Saved progress

- **What is kept.** Room, score, moves, inventory, where every item is (so treasures in the trophy case), puzzle flags, guestbook lines, answers, mural and idea cards: the whole game state, as one record.
- **When.** After every command that changes something, after timed events, and again when the tab is hidden or closed (`visibilitychange`, `pagehide`), so closing the browser or swiping away the app on a phone keeps the last move.
- **Where.** One slot per person in this browser: `ch:clubhouse:v2:guest` for play while signed out, and `ch:clubhouse:v2:member:<user id>` per signed-in account. Records are `{v: 2, rev, savedAt, state}`. Nothing is sent to a server and there are no new tables.
- **Signing in** carries the adventure you were playing into your account's slot, unless that account already has one, in which case its own adventure comes back and the guest one stays in the guest slot. **Signing out** puts the member's adventure away and returns to the guest slot; signing in again brings it back. Another account on the same browser only ever loads its own slot. This is separation on a shared device, not secrecy: anyone with the device's browser profile can read `localStorage`.
- **Several tabs.** Each save carries a revision. A tab never overwrites a newer save from another tab; it catches up instead and says so. Open tabs follow each other through the `storage` event, and a tab that missed it (asleep, frozen, back/forward cache) checks again when it becomes visible and before running a typed move; if it had to catch up, that move is not made.
- **Nothing is deleted outright.** New game, and moving a guest adventure into an account, leave a `cleared` marker one revision past anything seen, so an older tab can't write the old adventure back and an old v1 save can't reappear.
- **Accounts in other tabs.** Signing in, out or as someone else in one tab switches the save slot in every open tab straight away (from the stored session key), so one account's adventure is never shown or saved while another is signed in.
- **Recovery.** A pre-v2 save (`ch:clubhouse:v1`) is moved into the guest slot only if that slot has never been used, with the first original kept as `ch:clubhouse:v1:backup`. It never replaces newer progress or a reset. A damaged record is ignored field by field rather than crashing the game.
- **When it can't save.** Private browsing on some browsers, blocked site data, or "clear cookies and site data when you quit" will lose progress. If writing fails the note under the map says so instead of failing silently; the game still plays.
- **Presence is unaffected** and still off by default.

## Real members in the adventure

When a signed-in member has chosen **Appear to members here**, other members the server shows in the *same room* appear in the adventure text as well as the panel (`clubhouse/presence-story.js`):

- **LOOK** lists them after the characters: `Doug Hamilton● is here.` (a single line for four or more). Real members are marked with a green **●**; characters keep **◇**. Screen readers hear "(real member)". Names are plain text, never buttons or links, and get no invented activity.
- **Entering a room** (or turning visibility on) adds `Real members here: …` once the server confirms you're in that room. Until then nothing is said, so the old room's people are never reported as leaving.
- **Arrivals and departures** are told in plain words: `Descartes● is here now.`, `Doug Hamilton● is no longer here.` A departure never names a destination, even when another room's head count rises. It is told only after a second check confirms it, so stepping out and straight back says nothing; each name gets at most one line per 20 seconds, and LOOK always shows the current list.
- **Connection trouble** (failed, paused or offline checks) is never a departure. LOOK says it is reconnecting rather than showing stale names. On reconnecting, nothing is said if the room is unchanged, otherwise one neutral `Reconnected. Real members here now: …`.
- **Nothing extra is fetched.** It reads the snapshots the existing presence controller already produces (the 10-second refresh and the sync sent when you change rooms). No new requests, timers or database changes.
- **Never saved.** This lives in memory only; saved adventures contain no other members.
- **Cleared when you stop seeing them.** Hiding yourself (or being hidden after 5 minutes away), a refusal, signing out or switching accounts (in this tab or another) removes every line with a real member's name from the adventure window, with one short note. A connection outage does not clear them. WHO's names use the same plain-text lines.
- Visibility stays opt-in and off by default, names stay room-scoped by the server, and the panel and map are unchanged.

## Talking with real members (Phase 1, not yet live)

Design, security review and moderation policy: [social-phase1.md](social-phase1.md). Server: innovation-engine `20261216_clubhouse_social.sql` (not applied).

- **Commands:** `WAVE`, `WAVE TO name`, `SAY words` (or `"words`); `MUTE name` / `UNMUTE name` (this tab, this visit); `BLOCK name`, `BLOCKS`, `UNBLOCK name`; `REPORT name`. Each member's message also has a ⋯ menu with Wave back, Mute, Block and Report. When real members are present, **WAVE** and **SAY…** chips appear; SAY… opens the keyboard with `say ` ready.
- **Who:** signed-in members who are visible (opted in), in the same room. The server enforces it on every call. Visitors and hidden members get an explanation; the characters still answer them as before.
- **Look:** `Doug Hamilton● says, "…"` with a green rule; characters stay amber with ◇. Member text and names are plain text, never markup or links.
- **Requests:** none extra at rest. The presence sync goes through `clubhouse_social_sync`, which returns presence plus the room's new messages, and falls back to the presence sync by itself if the server doesn't have it. While a conversation is going on (a message in the last 60 s, others present) the refresh runs every 3 s instead of 10 s.
- **Kept:** nothing in saved adventures. Every member line, and the echo of your own social commands, is cleared on hide, sign-out and account switch.
- **Switches:** `SOCIAL_ENABLED` in `clubhouse/presence-ui.js` (one line, one deploy) and the server switch (`ops/clubhouse_social_pause.sql`).
- **Members are told** how it works with `TALK RULES` (and "How talking works" in the panel), once the first time talking is possible, in REAL, and in the report step: who hears you, 10-minute retention, mute, block, and that reports go to the moderators and are deleted 30 days after resolution (90 days at most).
- **Moderation panel:** `/clubhouse/moderate/` (`clubhouse/moderate/`). Designated moderators only, checked by the server on every call. Shows open reports (content, reason, reporter, note, history, deletion date), with Dismiss, Remove message, and Remove + silence for 1 or 7 days; lists silences (Lift now) and recently resolved reports. Text only, `noindex`, and it won't render inside a frame. Sign in at the Clubhouse first; the session is shared.

## What is real, fictional, and not here yet

| | What | Source |
| --- | --- | --- |
| **Real** | Upcoming events on the Front Porch only | `assets/js/events-core.js`: the homepage calendar feed, selection rules and labels |
| **Real** | Your sign-in state and your active profile's display name, shown only to you | Existing Supabase session through `assets/js/supabaseClient.js`; `community.name, is_disabled` for your own `user_id`, the same check the BBS uses for posting |
| **Real** | Community needs on the workshop pegboard | Innovation Engine's public `published_community_needs` view, the same feed as its sign-in preview |
| **Real** | The BBS, reached through the Lounge terminal; doors to Innovation Engine (projects, opportunities), Nearify, the member portal and Meetup | Plain links that open in a new tab. Each app keeps its own sign-in, permissions and moderation |
| **Fictional** | The Sandbox game cabinet's original games (Rainbow Row, Tide Lock). Every character marked ◇, Pixel, Kettle, Gary the grue, the yarn wall, the benches, drinks, treasures and puzzles | Game content in `clubhouse/engine.js` |
| **Browser-local** | Score, guestbook lines, question-card answers, mural paint and idea cards | `localStorage`. Never sent anywhere |
| **Not here yet** | Seeing or talking to other visitors, BBS messages inside the Clubhouse, Nearify introductions, creating a project without leaving | See dependencies below |

In-game, `REAL` prints this table live, and the panel's **Real right now** box shows it at a glance.

## How it fits together

```
clubhouse/index.html    noindex page, meta CSP, self-hosted VT323 font
clubhouse/app.js        DOM rendering, side panel, generative sound
clubhouse/engine.js     world, parser and rules: no DOM, no network (tested under Node)
clubhouse/real.js       read-only adapters: events-core, shared Supabase client
clubhouse/real-core.js  pure validators: identity classification, safe links, needs
```

- **Events** reuse `loadEventFeed` and `selectHomepageEvents`. Featured, ongoing, RSVP and Nearify check-in labels follow the homepage rules. If the feed is unavailable, the board says so and lists nothing.
- **Identity** reuses the site's session. The Clubhouse never starts OAuth. `SIGN IN` points to the member portal, so there is no new registration path.
- **The BBS** is reached by link only, from the Lounge terminal. The existing BBS, including its Zork implementation, is unchanged; the Clubhouse does not link to or promote Zork. The Clubhouse never reads `bbs_messages`, `bbs_online` or any conversation table, and never embeds the BBS, so the BBS's own audience rules and release gates apply unchanged.
- **Innovation Engine:** PROPOSE or the Spark Machine produces an idea card. Only clicking **Copy idea and open Innovation Engine** copies the text and opens the projects tab (`?explorer=projects`). Nothing is sent automatically.
- **Nearify** is linked, never read. It runs on a separate Supabase project and identity domain (see innovation-engine `SYSTEM_BOUNDARIES.md`).

- **The Sandbox** is the home for original Clubhouse games. The game cabinet (`CABINET` in `engine.js`) lists each game, and its empty slot is where future community experiments go. A new game is a title plus an input handler.
- **Early access** is labelled in the status bar and the boot text. FEEDBACK (or the label itself) offers email to hello@charlestonhacks.com or a public GitHub issue. Nothing is collected by the Clubhouse.

## Security and privacy boundaries

- Reads only `community` (your own row, through existing RLS) and `published_community_needs`. No inserts, updates, deletes or RPCs. `tests/clubhouse.test.mjs` scans the source for these calls.
- No analytics. The CSP allows scripts from `self` and `esm.sh` (already used by `supabaseClient.js`), and connections only to the Supabase REST API and the events worker. No WebSocket. `frame-src 'none'`.
- All external text is rendered with `textContent`, and links must be `https:`. Player input has markup characters stripped before display.
- A sign-out updates the panel and removes your name from it. The session is re-checked whenever you return to the tab.
- The homepage changes by one navigation link. The sitemap, robots.txt and every existing URL, including `/bbs.html`, are unchanged. The page keeps `noindex, nofollow` during early access (see launch decisions).

## Dependencies and open questions

The Clubhouse is the Member Portal now: see [MEMBER_PORTAL.md](MEMBER_PORTAL.md) for the audit of the former card portal, the capability map, the sign-in return flows and the rollback.

1. **Return after sign-in.** Member sign-in redirects through `/bbs.html` or `/hub.html`. Sending people straight back to `/clubhouse/` needs either a Supabase Auth redirect allowlist entry or a reviewed portal return change. Until then, people come back by themselves. The session is shared across the site, so the Clubhouse picks it up.
2. **BBS audience gate.** The member-only history and public lobby (#577, #578, innovation-engine #542) is the release gate for BBS exposure. The Clubhouse inherits whatever the BBS enforces. Embedding the BBS or showing its messages here should wait for that work and the portal frame review.
3. **`published_community_needs` deployment.** It is defined in innovation-engine migrations, but live deployment wasn't verified from this environment. If the view is absent, the pegboard fails closed.
4. **Nearify introductions.** These need a Nearify-side, consent-based interface and the independently verified identity linking described in #542, P0 "identity-dependent access".
5. **Idea to project.** Innovation Engine has no prefilled project-draft link. The idea text goes through the clipboard. A draft intent would be a reviewed Innovation Engine change.
6. **Shared presence.** Opt-in, room-scoped presence is drafted in #581 (browser: `clubhouse/presence.js`, `presence-ui.js`) and innovation-engine #549 (database). It stays off until that migration is approved and applied: with the functions absent, the control removes itself after one try and the game says nobody real is shown, as before.

## Tests

- `node --test tests/clubhouse.test.mjs`: engine, validators and homepage navigation with synthetic fixtures. Covers the full playthrough, the game cabinet, the Zork scan, the fiction marker on every character line, feed-down behavior, door allowlist, input sanitizing, persistence and the no-write source scan. Runs in Site PR checks.
- `python3 tests/clubhouse_preview.py --axe path/to/axe.min.js`: Chromium against port 3000 with every outside request intercepted and an in-page Supabase fake. Covers visitor, member, sign-out, disabled and services-down states, desktop and iPhone-sized viewports, persistence under the real CSP, and axe WCAG 2.1 A/AA. Not run in CI.
- `node --test tests/clubhouse-progress.test.mjs`: save slots, guest claim on sign-in, account isolation, legacy recovery, revision checks, blocked storage, full restore and New game. Runs in Site PR checks.
- `node --test tests/clubhouse-presence-story.test.mjs`: real members in LOOK, entering, arrivals, confirmed departures, no destinations, outages, room changes, cooldown, duplicate names, nothing saved, no polling of its own. Runs in Site PR checks.
- `python3 tests/clubhouse_presence_adventure.py`: the same in Chromium against the fake presence server with real 10-second refreshes (about two minutes), desktop and iPhone-sized. Not run in CI.
- `node --test tests/clubhouse-social.test.mjs`: social commands, cleaning, lines from the server, mutes, report lookup, refresh speed, refusals, the game hook and source guards. Runs in Site PR checks.
- `python3 tests/clubhouse_social_preview.py`: SAY, WAVE, WAVE TO, the ⋯ menu, report and block with receipts, mute, unblock, plain-text rendering, 3 s refresh while talking, clearing on hide, visitors, server switch off and iPhone-sized layout, against a fake social server. Not run in CI.
- `python3 tests/clubhouse_moderation_preview.py`: the moderation panel for signed-out visitors, non-moderators and moderators; plain-text rendering of reported content; every action; framing refused; iPhone layout. Not run in CI. The server's moderator checks and a multi-browser end-to-end test run in innovation-engine (`clubhouse-social-integration.yml`).
- `python3 tests/clubhouse_persistence.py`: real browser closure. Each step quits the whole Chromium process with a persistent on-disk profile and starts it again, desktop and iPhone-sized: guest progress (room, score, inventory, a treasure in the case, guestbook) survives; sign-in keeps it; sign-out hides it across a restart; a second account never sees it; New game asks first; two tabs stay consistent; blocked storage is explained. Not run in CI.

Not yet covered: Safari/WebKit on a real iPhone, a screen-reader pass, and live production reads. The sandbox used for development could not reach Supabase or the events worker.

## Production readiness review · 14 December 2026

**Verified on this branch**

| Area | Result |
| --- | --- |
| Homepage | One line changed: Chat becomes Clubhouse at `/clubhouse/`. Innovation Engine is unchanged in third place. Full-page screenshots of `main` and this branch differ only inside the link's text box, on desktop and in the open mobile menu. The navigation stays on one row from 1101 px, where it first appears, upward. |
| Other pages | No changes outside `index.html`, `clubhouse/`, the Clubhouse tests and docs, and one CI step. `bbs.html`, `hub.html` and the Zork code are untouched. |
| Zork | No Zork links, labels or invitations anywhere in the Clubhouse. A test scans the source and the game output. |
| Sandbox | The game cabinet offers two original games, both solvable by typing or tapping, plus a slot for future experiments. |
| Early access | Status-bar label, boot banner, panel button and FEEDBACK command, with email or GitHub issue options. |
| Data | Reads only the viewer's own profile row and the public needs view. No writes. Fails closed when services are down. |
| Accessibility | axe WCAG 2.1 A/AA: no violations at desktop and iPhone sizes. Keyboard-usable, labelled input, live log, 16px+ input, 40px+ suggestion targets. |
| Layout | No horizontal overflow at 320 or 390 px. The mobile panel opens as a sheet. |
| Tests | 18 Node tests (in CI), 41 Chromium checks (`tests/clubhouse_preview.py`), plus the existing events, checker, media and asset-path suites. |

**Launch decisions for the owner**

1. **Search indexing.** The page currently says `noindex`. Keep it during early access, or remove that one meta tag to let search engines list it.
2. **Feedback triage.** Confirm who reads hello@charlestonhacks.com and new GitHub issues for Clubhouse feedback.
3. **Chat entry point.** Members who used the Chat link now reach the BBS through Clubhouse → Lounge (one extra step). `/bbs.html` and the portal still work directly.

**Checks to run on the live site (not reachable from the build environment)**

1. The Front Porch is the single in-Clubhouse event listing.
2. Signed in on charlestonhacks.com, the panel shows your name; after signing out, it shows "Visiting".
3. The pegboard shows published needs, or "The tube is quiet". The latter means the view isn't deployed yet.
4. Safari on an iPhone (WebKit wasn't available here) and a VoiceOver pass.

**Known limits:** presence (once enabled) shows names only within your room and has no chat; Nearify is links only; ideas reach Innovation Engine through the clipboard.

## Rollback

To restore Chat, revert the one `index.html` navigation line. To remove the Clubhouse entirely, also delete `clubhouse/`, `docs/clubhouse/`, `tests/clubhouse.test.mjs`, `tests/clubhouse_preview.py` and the "Clubhouse tests" CI step. No data or settings are involved.

## Signing in from the Clubhouse

Visitors can sign in without leaving the Clubhouse experience: "Sign in" in the status bar, the Google and GitHub buttons in the panel, or the game's SIGN IN command. It uses the site's existing Supabase sign-in (PKCE) and accounts, with nothing new to register.

- **Return address.** Sign-in returns to `https://charlestonhacks.com/clubhouse/` itself. That exact URL is on Supabase Auth's redirect allowlist, added with the owner's authorization on 14 Dec 2026, with no wildcard and no other Auth change. The Clubhouse exchanges the one-time code, removes it from the address bar and carries on. The room and progress are in localStorage and are untouched; presence stays off until the member turns it on.
- **Sign-out** ends this browser's session (`scope: local`, as on the BBS and the portal), after presence leaves.
- **Other flows.** The BBS and the member portal keep their own flows unchanged; both return to `/bbs.html`.

## The Workshop (Innovation Engine in the Clubhouse)

In the workshop, the pneumatic tube and the cork project board connect the adventure to real Innovation Engine data for signed-in members:
PROJECTS, NEEDS HELP, OPPORTUNITIES, SKILLS, COLLABORATE, JOIN n, INTERESTED n and NEW PROJECT (an idea card you can DESCRIBE, give SKILLS NEEDED, PITCH to the room and MAKE IT REAL).
Code: `clubhouse/workshop.js` (commands, rules, data) and `clubhouse/workshop-ui.js` (page).

- Same Supabase project, tables, row-level security and triggers as Innovation Engine. No new tables, functions or storage.
- Reads: `projects` (open/active), `project_members`, `opportunities` (open, public, not expired), `opportunity_interests` (your own), `community` (your profile; visible members' names and skills only).
- Writes, each only after CONFIRM: a `pending` join request for yourself (`project_members`), your interest (`opportunity_interests`), a new project with you as creator (`projects`; the database adds you to the team, assigns the general theme and opens the usual project channel).
- Visitors see the public pegboard and a sign-in prompt; no members-only table is read.
- Innovation Engine text is drawn with textContent only. Workshop lists, the idea card and any pending confirmation are cleared on sign-out or account switch. The idea card lives only in the tab until MAKE IT REAL.

Tests: `tests/clubhouse-workshop.test.mjs` (CI) and `tests/clubhouse_workshop_preview.py` (Chromium, local).

## The Yarn Wall

YARN (anywhere), the lounge's yarn wall, or **Open the Yarn Wall** in the panel opens a corkboard of polaroids joined by yarn. Code: `clubhouse/yarnwall.js` (data, rules, consent storage) and `clubhouse/yarnwall-view.js` (corkboard). The graph mechanics come from Innovation Engine's network graph (`assets/js/unified-network/api.js`): force simulation (link, charge, centre, collision), d3.zoom pan and pinch, dragging that reheats the layout, and the same orientation recovery. It uses the same d3 v7 modules, self-hosted in `clubhouse/vendor/d3-yarn.js` and loaded only when the wall opens.

- **Red yarn, fictional ◇:** friendships with the characters from your saved adventure. Part of the game; it can thicken.
- **Green yarn, real ●:** your *accepted* Innovation Engine connections, read under IE's existing policies (members can only read connections they are part of). Real yarn has no weight, score or rank, and people are listed alphabetically. Pending requests are not shown. Hidden or disabled people are never pinned, for anyone, admins included. A portrait is shown only with photo consent (`photo_visible`) and only from the project's public storage; otherwise initials are shown.
- **Real polaroids are actionable:** Projects together (re-checks the connection first; shared IE teams, pending excluded) and Find them on Innovation Engine. There's no Wave on the wall: live presence shows names only, so the wall can't be sure which person in a room is this connection.
- **Lifecycle:** each opening fetches real connections fresh. Closing, signing out or switching accounts clears the real yarn, the board, the list and the details, and drops anything still loading.
- **Reserved yarn kinds,** not enabled and each needing its own consent design first: shared adventures both people acknowledge (gold), Nearify relationships a member chooses to bring (blue), and project collaborations (violet). See `EDGE_KINDS` in `yarnwall.js`.
- **Nothing is created:** the wall reads only. It never writes, infers or suggests relationships.

## Remembered presence choice

Members choose **Appear to members here** or **Explore privately**. Only if they tick **Remember my choice in this browser** (never pre-ticked) is the choice kept: this browser's localStorage, per account, never on the server. A remembered "appear" makes them visible on return exactly as if they had pressed the button. Idle (5 minutes), background tabs, refusals, sign-out and account switches behave as before. Hiding with Remember ticked remembers "private", and unticking forgets.

Scope: appearing is per tab. **Explore privately** and **Hide me** apply to every Clubhouse tab of that account in this browser; other tabs hide and say why. Another account in the same browser is never affected and is asked afresh.

What "private" means: the member is not in the Clubhouse's live presence, so no other member sees them in a room or in the head counts, administrators included. It is about what members see, not about the infrastructure: like any website, the hosting keeps routine technical logs.

Tests: `tests/clubhouse-yarnwall.test.mjs` (CI) and `tests/clubhouse_yarnwall_preview.py` (Chromium, local). Real schema: innovation-engine `scripts/tests/clubhouse-yarnwall` (local Supabase stack).

## The Guestbook (the BBS, inside the Clubhouse)

The lobby's leather guestbook is now the CharlestonHacks BBS's general board. GUESTBOOK (anywhere, even at the opening questions), **Open the Guestbook** in the panel, or the lobby's book opens it. SIGN GUESTBOOK words (or SIGN words) previews an entry and POST IT signs it. Code: `clubhouse/guestbook.js` (rules, data) and `clubhouse/guestbook-view.js` (dialog, commands).

- **One store:** `public.bbs_messages`, the same rows the BBS page shows. Nothing is copied, and all history stays where it is. `/bbs.html` keeps working, unchanged.
- **Reading:** signed-in **active members** only (the Clubhouse checks this before querying). Only the general board (`channel_id IS NULL`), latest 50 entries on open, grouped by local calendar date in chronological order; Earlier pages preserves reading position and Latest entries jumps to the newest loaded entry. Refresh is manual only, rechecking the loaded span (no polling or realtime connection). Closing during a read never blocks a fresh opening or Refresh. Entries written before sign-in was required (`user_id` empty) are marked "early entry, name not verified".
- **Access and writing:** the modal keeps keyboard focus inside, Escape closes it, and focus returns to the opener (or the mobile Panel button). An explicit Guestbook sign-in resumes the book in the same tab after successful OAuth; a cancelled or expired return does not. The composer offers optional writing ideas, without filling or posting anything for you.
- **Signing:** exactly the BBS page's insert (`user_id`, active community `username`, `text`), under the existing policy and privileges. Production lets members insert only those three columns, so entries always land on the general board. 1-500 characters, a 10-second cooldown, no doubles within two minutes, and an unclear outcome is checked before anything is claimed. Typed entries wait for POST IT, bound to the account that was asked.
- **Kept vs passing:** the Guestbook keeps entries for every signed-in member. Room talk (SAY) reaches only the room and disappears after 10 minutes. Both say so where you use them.
- **Moderation is unchanged:** administrators remove entries on the BBS page (existing admin-only delete policy). The Clubhouse never edits or deletes.
- **The fictional pages:** the characters' old entries and browser-local signatures now live on the book's back pages (OLD PAGES; DOODLE words), kept separately and still saved in the browser.

### Existing BBS permission issues (identified, not changed here)

None of these is broadened by the Guestbook, and none blocks it. Fixes belong to the open BBS drafts (innovation-engine #545-#548, charlestonhacks #577-#578), which are **not** deployed by this change.

1. **History is readable by any signed-in account,** including ones with no member profile, disabled ones and incomplete ones (`bbs_messages_member_read` is `TO authenticated USING (true)`). That includes project-channel messages (none exist today). The Guestbook shows history only to active members and only the general board, but that is a client-side choice: the server still allows it. #545 / #548 address it.
2. **Visitors** have a table-level SELECT grant on `bbs_messages`, but no read policy, so they get nothing. The Guestbook doesn't query for visitors.
3. **No server-side rate limit on posts.** The Guestbook adds a client cooldown and duplicate check; the BBS page has none.
4. **Other BBS tables,** which the Guestbook doesn't touch: `bbs_channels` (anonymous visitors have full table grants; any signed-in user may create channels; the project-channel read policy compares `project_members.user_id`, a community id, with `auth.uid()`), and `bbs_online` / `bbs_presence` (their write policies are effectively open to any account with a `profiles` row).

Tests: `tests/clubhouse-guestbook.test.mjs` (CI) and `tests/clubhouse_guestbook_preview.py` (Chromium, local). Real schema: innovation-engine `scripts/tests/clubhouse-guestbook` (local Supabase stack with production's `bbs_messages` policies, privileges and helpers).

## The Lantern Hour (Phase 4, solo prototype)

Design: [coop-phase4.md](coop-phase4.md). A small, voluntary cooperative experience behind the lounge **bookshelf** (or **LANTERN HOUR** from anywhere). The rest of the Clubhouse stays lit, and nothing happens unless someone chooses it.

- **What it is.** Each lantern lights one corner of the Back Room, sealed since 1987. People SHOW what they find, TRY things, TAKE and GIVE things across the dark, and use a fuse PANEL that can't power everything (an overload just pops a fuse). They say READY when they like what they've made.
- **Endings.** Several equally good outcomes (Ghost Cinema, Listening Room, Midnight Kitchen, Night Sky Nook, 1987 Dance Floor, Tinker Annex, hybrids, or the Quiet Room). The ending describes the room, never the people.
- **Solo.** Two fictional companions◇ hold the other lanterns. They suggest and react but never decide; the room opens only when the player is READY.
- **No score, no timer, no rankings.** The adventure score is untouched. QUIT any time: the room waits, saved in this browser. An optional postcard is kept in this browser only and names only the fictional companions.
- **Code.** `clubhouse/lantern.js` is pure and seat-generic (the same rules can serve people later). Tests: `tests/clubhouse-lantern.test.mjs` and `tests/clubhouse_lantern_preview.py`.
- **Counts.** With consent, only `coop_activity` `{activity: lantern_hour_solo, step: start | finish}`.
