# Ama's Friday newsletter workflow

Every Friday at 9:00 a.m. Eastern during daylight time (8:00 a.m. Eastern during standard time), GitHub Actions gathers public source material and asks the approved Gemini Flash-Lite model to prepare the next newsletter issue.

The workflow opens a **publication review pull request** that inserts the new edition at the top of `newsletter-archive.html`. The existing Bulletin Board link points to that archive, so merging the PR publishes the edition there. Previous editions remain in place.

The scheduled draft is delivered through GitHub for review; it is not saved into the browser-local Editor's Desk. The Editor's Desk remains available for on-demand drafting and manual Devpost project additions. Devpost projects are not yet part of the scheduled source collection.

## One-time repository setup

1. Add the repository secret `GEMINI_API_KEY` with the Google AI Studio API key for the existing unbilled/free-tier project.
2. Add the repository variable `NEWSLETTER_GEMINI_FREE_TIER_CONFIRMED` and set it to `true` only after confirming the Google AI Studio project is unbilled and remains on its free tier. This is an owner attestation; the workflow cannot inspect Google billing status.
3. Add the repository secret `NEWSLETTER_PUBLISH_TOKEN` using a fine-grained GitHub token scoped only to this repository, with Contents: Read and write and Pull requests: Read and write. This lets the workflow open a PR that triggers the normal site checks; the token is used only by this workflow.
4. Optionally add the repository variable `NEWSLETTER_GEMINI_MODEL`. It must be one of `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, or `gemini-2.5-flash-lite`; the default is `gemini-2.5-flash-lite`.
5. Enable GitHub Actions for the repository.

The Supabase publishable key is read from the existing public client configuration and is used only to read the already-published community-needs feed. No service-role key, member profile, private activity, BBS content, messages, contacts, or presence is accessed.

## Editorial and publishing safeguards

- Source gathering is read-only and uses public events, allowlisted regional news pages, public GitHub releases/merged build updates, and explicitly published community needs.
- The scheduled run checks every already-published issue in the repository archive **before** shortlisting. The Editor's Desk and authenticated generation endpoint additionally check the published-story database, combined with the live public archive. If the archive or database needed by a path cannot be checked, that path stops. Keep emailed editions in the archive so scheduled drafts also see them; the scheduled path deliberately has no service-role key.
- A shared filter recognizes known recurring announcements across publishers, exact canonical URLs, and similar distinctive headlines. It suppresses repeat coverage before source caps so a fresh source can replace it. The filter is conservative and not a semantic fact-checker; editors still review possibly related stories and source quality.
- The College Today is included among allowlisted regional sources for student projects and research, with a bounded article excerpt when the metadata teaser is too short. Where two or more substantial stories are available, prompts ask for roughly 300–450 words, concrete detail and a clear date or look-back framing, rather than filler. The weekly script consumes the collector's `items` array, not its diagnostic wrapper.
- Every reported story should link its selected source nearby. Drafts with an editorial source packet must contain at least one selected story Markdown link and cannot cite unselected HTTPS URLs. This does not establish that every claim is supported; the human review remains required.
- Thin or missing source categories are omitted. If there are no eligible sources, the workflow fails without generating filler.
- The model is restricted to the Flash-Lite allowlist, makes one request, and has no paid-model fallback.
- Every scheduled run creates a review PR, never a direct commit to `main`.
- A human must review and merge the PR to publish. The PR includes Ama's editor-only fact-check notes.
- Publishing updates the web archive only. It does not send a Mailchimp campaign or contact subscribers.
- A manual run is available from Actions → Ama Friday newsletter → Run workflow.

The schedule uses 13:00 UTC on Friday (8:00 a.m. EST / 9:00 a.m. EDT). GitHub's scheduled workflows can be delayed during high load, so the run may not start at the exact minute.
