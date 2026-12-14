# The Clubhouse · early access

An unlisted text adventure at `/clubhouse/`. It's a phosphor-terminal clubhouse with a lobby, lounge, workshop, sandbox, roof and a cellar archive. You explore by typing or tapping, and it opens onto the real CharlestonHacks community.

It is built from Claude's prototype. Fictional characters, treasures, puzzles, the jukebox, the mural and the reformed grue all stay. The prototype's simulated community features (fake chat, fake BBS posts, fake recommendations and fake relationship scores) have been removed. Real community data comes only from existing production sources, and it is read-only.

## Try it

```bash
python3 -m http.server 3000      # from the repo root
open http://localhost:3000/clubhouse/
```

Your adventure saves to `localStorage` under `ch:clubhouse:v1` in your browser. RESTART clears it.

## What is real, fictional, and not here yet

| | What | Source |
| --- | --- | --- |
| **Real** | Upcoming events on the lobby bulletin board, HOST's "next event" and the panel | `assets/js/events-core.js`: the homepage calendar feed, selection rules and labels |
| **Real** | Your sign-in state and your active profile's display name, shown only to you | Existing Supabase session through `assets/js/supabaseClient.js`; `community.name, is_disabled` for your own `user_id`, the same check the BBS uses for posting |
| **Real** | Community needs on the workshop pegboard | Innovation Engine's public `published_community_needs` view, the same feed as its sign-in preview |
| **Real** | Doors to the BBS and Zork, Innovation Engine (projects, opportunities), Nearify, the member portal and Meetup | Plain links that open in a new tab. Each app keeps its own sign-in, permissions and moderation |
| **Fictional** | Every character marked ◇, Pixel, Kettle, the duck, Gary the grue, the yarn wall, the benches, drinks, treasures and puzzles | Game content in `clubhouse/engine.js` |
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
- **BBS and Zork** are reached by link only. The Clubhouse never reads `bbs_messages`, `bbs_online` or any conversation table, and never embeds the BBS, so the BBS's own audience rules and release gates apply unchanged.
- **Innovation Engine:** PROPOSE or the Spark Machine produces an idea card. Only clicking **Copy idea and open Innovation Engine** copies the text and opens the projects tab (`?explorer=projects`). Nothing is sent automatically.
- **Nearify** is linked, never read. It runs on a separate Supabase project and identity domain (see innovation-engine `SYSTEM_BOUNDARIES.md`).

## Security and privacy boundaries

- Reads only `community` (your own row, through existing RLS) and `published_community_needs`. No inserts, updates, deletes or RPCs. `tests/clubhouse.test.mjs` scans the source for these calls.
- No analytics. The CSP allows only `self`, `esm.sh` (already used by `supabaseClient.js`), the Supabase project and the events worker. `frame-src 'none'`.
- All external text is rendered with `textContent`, and links must be `https:`. Player input has markup characters stripped before display.
- A sign-out updates the panel and removes your name from it. The session is re-checked whenever you return to the tab.
- `noindex, nofollow`. The homepage, navigation, sitemap and robots.txt are unchanged. An unlisted URL is not an access boundary: everything here is either public or belongs to the signed-in viewer.

## Dependencies and open questions

1. **Return after sign-in.** Member sign-in redirects through `/bbs.html` or `/hub.html`. Sending people straight back to `/clubhouse/` needs either a Supabase Auth redirect allowlist entry or a reviewed portal return change. Until then, people come back by themselves. The session is shared across the site, so the Clubhouse picks it up.
2. **BBS audience gate.** The member-only history and public lobby (#577, #578, innovation-engine #542) is the release gate for BBS exposure. The Clubhouse inherits whatever the BBS enforces. Embedding the BBS or showing its messages here should wait for that work and the portal frame review.
3. **`published_community_needs` deployment.** It is defined in innovation-engine migrations, but live deployment wasn't verified from this environment. If the view is absent, the pegboard fails closed.
4. **Nearify introductions.** These need a Nearify-side, consent-based interface and the independently verified identity linking described in #542, P0 "identity-dependent access".
5. **Idea to project.** Innovation Engine has no prefilled project-draft link. The idea text goes through the clipboard. A draft intent would be a reviewed Innovation Engine change.
6. **Shared presence or multiplayer** needs its own reviewed plan. Nothing in this change adds shared state or schemas.

## Tests

- `node --test tests/clubhouse.test.mjs`: engine and validators with synthetic fixtures. Covers the full playthrough, the fiction marker on every character line, feed-down behavior, door allowlist, input sanitizing, persistence and the no-write source scan. Runs in Site PR checks.
- `python3 tests/clubhouse_preview.py --axe path/to/axe.min.js`: Chromium against port 3000 with every outside request intercepted and an in-page Supabase fake. Covers visitor, member, sign-out, disabled and services-down states, desktop and iPhone-sized viewports, persistence under the real CSP, and axe WCAG 2.1 A/AA. Not run in CI.

Not yet covered: Safari/WebKit on a real iPhone, a screen-reader pass, and live production reads. The sandbox used for development could not reach Supabase or the events worker.

## Rollback

Delete `clubhouse/`, `docs/clubhouse/`, `tests/clubhouse.test.mjs`, `tests/clubhouse_preview.py` and the "Clubhouse tests" CI step. No other files, data or settings are involved.
