# Clubhouse newsletter editorial system: source audit and implementation plan

Date: 2026-12-18
Status: discovery and architecture proposal; no production changes.

## Product decision

Keep Mailchimp as the delivery platform and preserve the existing subscriber audience and unsubscribe/suppression controls. The Clubhouse becomes the editorial workspace and CharlestonHacks.com hosts the permanent web edition/archive.

The operating goal is that Doug reviews and approves an assembled issue rather than collecting links, chasing updates, formatting copy, and rebuilding the campaign.

The first implementation must be draft-only. It must not publish, send, change subscribers, or call Mailchimp.

## What the current code already provides

### Clubhouse real-data adapter

`clubhouse/real.js` is a read-only adapter and currently exposes:

- Upcoming and recent events from the existing authoritative events worker via `assets/js/events-core.js`.
- The existing public `/news.html` archive, parsed into title, publisher, date, and URL.
- Active `published_community_needs` from the Innovation Engine public view, with expiry filtering.
- Current member identity for the signed-in person only.

It deliberately does not read BBS messages, presence, private profiles, relationships, or contacts, and it does not write data.

### Character world

`clubhouse/engine.js` defines the existing fictional regulars. Ama is the greeter whose established role is asking newcomers what brought them in; she is a plausible correspondent because her point of view is curiosity about why people come together. She must remain visibly fictional. The correspondent should host and interpret the issue, not displace real community stories.

### Existing newsletter infrastructure

The public site has a Mailchimp embedded signup form and a newsletter signup destination. A repository search found the signup embed, but no Mailchimp campaign API integration or newsletter publishing workflow. Do not assume API credentials or add them to browser code.

The shared Supabase database has tables named `email_campaigns`, `email_campaign_recipients`, `email_campaign_events`, and `email_campaign_suppressions`. These are a separate in-house campaign system with recipient and unsubscribe-related data. They are not evidence of a Mailchimp integration and should not be repurposed for editorial drafts.

## Source inventory and editorial boundaries

| Source | Current availability | Newsletter use |
| --- | --- | --- |
| Public event feed | Existing read-only adapter | Include upcoming events with source links and verified dates. |
| Public news archive | Existing read-only adapter | Find relevant coverage and avoid repeating old stories. |
| Published community needs | Existing public view | Eligible when still published and unexpired; preserve the owner's public wording and link. |
| Innovation Engine projects | Existing workshop/project surfaces, but not part of the current Clubhouse real-data snapshot | Potential future source. Include only after confirming project visibility and explicit permission to feature the project/creator. |
| Hacker of the Week / member profiles | No dedicated editorial consent or nomination feed found in this audit | Do not automatically select or profile members. Build a nomination/permission step first. |
| Guestbook / BBS | Contains member-authored discussion | Do not ingest messages or quotes by default. Invite explicit submissions or obtain permission for any excerpt. |
| Clubhouse activity analytics | Consent-first anonymous counts; only allowlisted aggregate events, no names, messages, typed commands, project text or account IDs | May inform broad aggregate trends only if a safe aggregate is available. Not a source for individual stories. |
| `activity_log`, `community_intelligence_events`, `zork_events` | Database tables exist; their row-level semantics and publication/consent rules have not been validated for newsletter use | Exclude from the first version. Audit each event type and visibility contract before considering it. |
| Private messages, presence, contacts, relationships, private profiles | Explicitly outside the Clubhouse's public real-data adapter | Never ingest for newsletter content. |

Fictional characters may contribute clearly labeled fictional observations and recurring narrative. They must never invent member quotes, events, participation, achievements, outcomes, or statistics.

## Proposed first useful release

1. Add a private Editor's Desk reachable from *Everything else*, not a public Clubhouse room.
2. Assemble a dated editorial packet from sources already known to be public: upcoming events, public news archive, and currently published community needs.
3. Show every candidate with its source URL, source date/status, and why it was included. Allow Doug to include, exclude, or mark an item as needing permission.
4. Generate a structured writing brief for an existing character-correspondent (initial candidate: Ama). Keep the character voice in the opening, transitions, and closing; keep real community reporting factual and attributed.
5. Produce a draft with flexible sections, not a mandatory template. Signature candidates: Hacker of the Week (only with permission) and From the Unclaimed (only when a project/idea owner has opted in); events and verified community developments fill the issue when relevant.
6. Provide a preview and copy-ready web/email output. Keep draft state local to the editor until a secure persistence design is approved.
7. Require explicit human approval before publication or any Mailchimp action.

## Later release gates

- **Persistence:** Decide where drafts, source snapshots, approvals, and published issues live. Do not reuse the campaign-recipient tables. Avoid adding a new table until the data model and retention needs are clear.
- **AI generation:** Choose a server-side provider and secrets strategy. Never place provider keys in the static site or browser. The first release can create a source-grounded editorial brief; full prose generation requires this decision.
- **Mailchimp:** Verify account/API access and list identity before implementing campaign creation. Preserve Mailchimp as system of record for subscribers, consent, unsubscribes, and suppression. Create a draft campaign only; sending remains a separate explicit approval.
- **Member stories:** Add a clear opt-in/approval mechanism for names, quotes, project features, and Hacker of the Week profiles. Permission must be specific to the intended newsletter/web publication and revocable before publication.
- **Metrics:** Measure clicks and useful actions (event visits, project interest, replies) without importing identifiable analytics or private member behavior into editorial selection.

## Explicit non-goals

- No new Supabase tables, SQL, migrations, Edge Functions, or production writes in this discovery phase.
- No Mailchimp API calls, subscriber imports/exports, audience changes, campaign creation, or sending.
- No automated use of private member content or private activity.
- No automatic member ranking or selection for Hacker of the Week.
- No auto-publication.

## Acceptance criteria for the implementation PR

- The Editor's Desk is private and respects existing member/admin authorization.
- Every real story candidate has a traceable source and freshness indicator.
- No private messages, presence, contact data, or identifiable analytics enter the packet.
- Unavailable feeds are labeled unavailable, never treated as empty.
- The character is clearly fictional; real claims remain sourced.
- Draft creation, editing, preview, and copy work without sending or publishing.
- No schema change or new provider secret is required for the initial read-only release.
