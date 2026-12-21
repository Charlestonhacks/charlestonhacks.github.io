# Ama's Friday newsletter workflow

Every Friday at 9:00 a.m. Eastern during daylight time (8:00 a.m. Eastern during standard time), GitHub Actions gathers public source material and asks the approved Gemini Flash-Lite model to prepare the next newsletter issue.

The workflow opens a **draft pull request** that inserts the new edition at the top of `newsletter-archive.html`. The existing Bulletin Board link points to that archive, so merging the PR publishes the edition there. Previous editions remain in place.

## One-time repository setup

1. Add the repository secret `GEMINI_API_KEY` with the Google AI Studio API key for the existing unbilled/free-tier project.
2. Add the repository secret `NEWSLETTER_PUBLISH_TOKEN` using a fine-grained GitHub token scoped only to this repository, with Contents: Read and write and Pull requests: Read and write. This lets the workflow open a PR that triggers the normal site checks; the token is used only by this workflow.
3. Optionally add the repository variable `NEWSLETTER_GEMINI_MODEL`. It must be one of `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, or `gemini-2.5-flash-lite`; the default is `gemini-2.5-flash-lite`.
4. Enable GitHub Actions for the repository.

The Supabase publishable key is read from the existing public client configuration and is used only to read the already-published community-needs feed. No service-role key, member profile, private activity, BBS content, messages, contacts, or presence is accessed.

## Editorial and publishing safeguards

- Source gathering is read-only and uses public events, allowlisted regional news pages, public GitHub releases/merged build updates, and explicitly published community needs.
- Thin or missing source categories are omitted. If there are no eligible sources, the workflow fails without generating filler.
- The model is restricted to the Flash-Lite allowlist, makes one request, and has no paid-model fallback.
- Every scheduled run creates a draft PR, never a direct commit to `main`.
- A human must review and merge the PR to publish. The PR includes Ama's editor-only fact-check notes.
- Publishing updates the web archive only. It does not send a Mailchimp campaign or contact subscribers.
- A manual run is available from Actions → Ama Friday newsletter → Run workflow.

The schedule uses 13:00 UTC on Friday (8:00 a.m. EST / 9:00 a.m. EDT). GitHub's scheduled workflows can be delayed during high load, so the run may not start at the exact minute.
