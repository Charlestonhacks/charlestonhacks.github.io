# The Clubhouse as the CharlestonHacks Member Portal

> **Since January 2027** the Member Desk described below has been replaced by the rooms on the Clubhouse's first screen ([README](README.md#the-home-screen)). This page is kept as the record of where each card of the old portal went.

Status: draft for review, not deployed. Multiplayer and room conversation stay off.

The swipeable card portal at `/hub.html` is replaced by the Clubhouse (`/clubhouse/`). Members reach
every service from the **Member Desk**, which opens from the status bar, the panel, the `DESK` command and
the lobby's member desk, so nothing requires puzzles or exploring. Most services also have a place in the
building, so the adventure stays a living environment rather than a menu of cards.

## 1. Audit of the former portal (`hub.html` at `226c733`)

| # | Card or control | How it worked | Sign-in |
|---|---|---|---|
| 1 | Events & Posters | In-card list from `eventsFeed.js` (upcoming + past with posters, CharlestonHacks/community filter), "Follow up in Innovation Engine" per event | none |
| 2 | Innovation Engine | Cross-origin iframe `deckerd451.github.io/innovation-engine/`; session handed over by `portal-auth-bridge.js` (nonce-bound `postMessage`); gate with Google/GitHub | member (active `community` row, not disabled) |
| 3 | Community Chat | iframe `/bbs.html` | BBS's own |
| 4 | Discord | iframe WidgetBot channel `e.widgetbot.io/channels/1365587542975713320/1365587543696867384` | Discord's own |
| 5 | Nearify | iframe `https://nearify.org/` | Nearify's own |
| 6 | Sandbox | iframe `/experimental.html` | none |
| 7 | IE Hackathon | iframe Vercel project URL (hidden by default) | none |
| 8 | Hacker Theater | iframe `/hackertheater/` (hidden by default) | none |
| 9 | News | iframe `/news.html` | none |
| 10 | Swag Vote | iframe `/swag.html` | page's own |
| 11 | Avatar Matching Game | iframe `/cardmatchgame.html` | none |
| — | Quick Access rail | donations, newsletter, LinkedIn, Instagram, email, Facebook | none |
| — | Next-event ticker | countdown from the events worker | none |
| — | Account controls | name (or email) and Sign out (`scope: local`) | — |
| — | Deck manager | reorder/hide cards; saved in `localStorage` and `user_metadata.ch_portal_deck_preferences` | optional |
| — | Return flows | sign-in → `/bbs.html` → `/hub.html` (markers `ch:bbs-return-to-hub`, `ch:portal-return-to-buildspace`); `?source=neuron` → `/neural.html`; pages with `?returnTo=hub` link home to `/hub.html` | — |
| — | Intro and desktop notice | card-flip video; "designed for mobile" notice on desktop | — |
| — | Analytics | Google Analytics page view and `portal_click`, without consent | — |

Inbound links found: homepage logo's hidden Member Portal link, `.well-known/community-profile.json`,
the Clubhouse's own `doors` list, `bbs.js` sign-in returns, docs.

## 2. Capability map

The machine-checked version is `HUB_MAP` in `clubhouse/desk.js` (tests fail if a card is added to
`assets/js/portal.js` without a place).

| Former | Now: on the Member Desk | Now: in the building | Command |
|---|---|---|---|
| Events & Posters | Next events with RSVP, Nearify check-in and **Follow up in Innovation Engine**; poster archive; Meetup | Member Desk only (HOST links here) | `EVENTS`, `POSTERS` |
| Innovation Engine | `/clubhouse/innovation-engine.html`: same frame, same session handoff, same sign-in | Workshop pneumatic tube (plus the Workshop's live project tools) | `ENGINE` |
| Community Chat | `/bbs.html`, and the Guestbook in place | Lounge terminal | `BBS`, `GUESTBOOK` |
| Discord | WidgetBot channel, new tab | Lounge wall speaker | `DISCORD` |
| Nearify | nearify.org | Roof pocket radio | `NEARIFY` |
| Sandbox | `/experimental.html` | Sandbox lab shelf | `EXPERIMENTS` |
| IE Hackathon | project URL | Workshop hackathon banner | `HACKATHON` |
| Hacker Theater | `/hackertheater/` | Sandbox projector | `THEATER` |
| News | `/news.html` | Porch newspaper reads up to five headlines, publishers and dates from the existing public archive; full archive remains available | `NEWS` |
| Swag Vote | `/swag.html` | Lobby swag rack | `SWAG` |
| Avatar Matching Game | `/cardmatchgame.html` | Sandbox card table | `AVATAR GAME` |
| Quick Access rail | Support and follow | Porch mailbox | `NEWSLETTER`, `DONATE` |
| Next-event ticker | Desk "Happening" (calendar badges) | — | — |
| Account controls | Not repeated on the Desk | Members & community panel | `SIGN IN`, `SIGN OUT` |

Same-site pages open in the same tab with `?returnTo=clubhouse`, so their home link comes back to the
Clubhouse (`assets/js/portal-return.js`, which still honours `?returnTo=hub`). Outside sites open in a new tab.

**Deliberately retired** (said here and in `HUB_MAP`, not silently):

- *Deck manager.* There is no deck to reorder. Saved preferences in `localStorage` and in the account's
  `user_metadata` are left untouched, so a rollback restores them.
- *Card-flip intro video* and the *desktop notice*: the Clubhouse works on desktop and mobile.
- *In-portal frames* for chat, news, sandbox and the rest: the Clubhouse page keeps `frame-src 'none'`
  (a safeguard the Autonomous Evolution Program audits daily), so these open as their own pages.
- *Events source filter and past-event list inside the portal*: the poster archive and Meetup carry the
  full history; the desk shows what's coming.
- *Google Analytics without consent* on the portal. The Clubhouse's usage counts stay consent-first
  (`clubhouse/analytics.js`, unchanged, and still separate from this work).

## 3. Sign-in, return flows and permissions

Nothing in Supabase Auth changes: no new redirect URLs, providers, tokens or database permissions.

| Flow | Path |
|---|---|
| Sign in from the Clubhouse (panel, `SIGN IN`) | `clubhouse/account.js` → provider → `/clubhouse/` (already allow-listed). Unchanged. |
| Sign in from the Innovation Engine workspace | unchanged `portal-auth-bridge.js` → provider → `/bbs.html` (allow-listed) → `/hub.html` → `/clubhouse/innovation-engine.html` |
| Sign-in cancelled from the workspace | `/bbs.html` → `/hub.html` → workspace, with the same "Sign-in was cancelled" note |
| Old bookmark `/hub.html` | → `/clubhouse/` with query string kept. Both entrances show the adventure. Explicit `#desk` opens the desk once at either entrance. |
| `/hub.html?source=neuron` | → `/neural.html` (kept as-is) |
| Event follow-up | desk saves `ch:portal-event-context` (same key and shape as before) → workspace sends it after Innovation Engine says READY |

Permissions are those of the services themselves. The Innovation Engine frame loads only for an
active member, exactly as before. Saved adventures are untouched (`ch:clubhouse:v1` and per-account slots).

## 4. Search and privacy

- `/clubhouse/` becomes indexable (`index, follow`), with canonical URL, description, Open Graph tags,
  a hidden `<h1>` and a sitemap entry. `/hub.html` is `noindex, follow` with its canonical pointing at
  `/clubhouse/`. GitHub Pages can't send a 301, so this is the standard static replacement.
- Private content stays private: the page's HTML holds no member data. Names, presence and Guestbook
  entries render only in a signed-in, opted-in browser at run time. The workspace and moderation pages
  stay `noindex`. Robots rules are unchanged.
- Homepage: only the hidden logo link changes (`/hub.html` → `/clubhouse/`). Layout, navigation and the
  Innovation Engine promotion are untouched (tested).
- The Clubhouse page keeps its Content Security Policy, including `frame-src 'none'`. Only
  `/clubhouse/innovation-engine.html` may frame, and only `https://deckerd451.github.io`.
- No new infrastructure, services, secrets or costs. Static files on GitHub Pages only.

## 5. Autonomous Evolution Program

`_evolution/`, `.github/` and `CODEOWNERS` are untouched. Its daily audit tokens (`frame-src 'none'`,
`object-src 'none'`, `base-uri 'none'`, `for="cmd"`, `aria-live="polite"`, `href="#cmd"`) and its three
planned exact edits still match `clubhouse/index.html` once each (tested). The audit compares the live
page to the repository, so it reports drift only between merge and deploy.

## 6. Tests

- `node --test tests/clubhouse*.test.mjs` (CI): the capability map against `assets/js/portal.js`; every
  desk link, in-world place and command; `DESK` never becoming a name or a move; the `/hub.html` script
  run with bookmarks, the neuron link, fresh, stale and future sign-in markers; the workspace's CSP,
  element IDs, origins and event hand-off; search and homepage rules; versioning.
- `python3 tests/clubhouse_portal_preview.py` (local Chromium, synthetic fixtures, real CSP): `/hub.html`
  → normal adventure, then Desk button; all 13 services in order; events and follow-up; visitor gate and sign-in return path;
  member workspace frame; saved adventure kept through `/hub.html`; 390 px and 320 px layouts, tap
  targets, no sideways scroll; `?returnTo=clubhouse`. Not in CI, because the workflow is in a protected path.
- The existing previews (`clubhouse_preview.py`, `clubhouse_persistence.py`, mixed-version) pass with
  selectors narrowed to the panel's sign-in buttons.

## 7. Release checks (after approval and merge)

1. Open `https://charlestonhacks.com/hub.html` signed out: the Clubhouse opens. Select Desk to see member services.
2. Sign in from the workspace with Google: you come back to the workspace with Innovation Engine loaded.
3. Follow up an event from the desk: Innovation Engine receives it.
4. Old saves: your adventure is still there.
5. Check the next Evolution audit run passes (no drift once Pages has deployed).

## 8. Rollback

The change is static files only, with no database changes.

1. `git revert <merge commit>` on `main` (or revert `hub.html` alone to restore the card portal: its
   scripts and styles, `assets/js/portal*.js` and `assets/css/portal.css`, are untouched in this change).
2. Pages redeploys within minutes. Members' saved card order is still in their accounts.
3. Search engines re-read `/hub.html` without the canonical redirect. Nothing else needs undoing.
