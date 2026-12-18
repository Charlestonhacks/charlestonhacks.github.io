# Clubhouse newsletter Gemini function

This function generates an editable Ama newsletter draft from source items explicitly selected in the Clubhouse Editor's Desk.

## Free-tier-only behavior

- Reuses the existing `GEMINI_API_KEY`, `DISCOVER_GEMINI_MODEL`, `DISCOVER_AI_ENABLED`, and `DISCOVER_AI_FREE_TIER_CONFIRMED` settings used by the existing Discover integration.
- Accepts only the existing allowlisted Flash-Lite model IDs.
- Makes one Gemini request per generation. No retry, paid model, alternative provider, or paid fallback exists.
- Requires the existing owner-confirmed free-tier gate to be `true`.
- Uses the existing `discover_reserve_ai` quota: up to 8 requests per member per UTC day, 150 requests total per UTC day, with a 15-second per-member interval. Newsletter generation and Discover share this quota.
- The Google AI Studio project must remain unbilled. The confirmation flag is an owner attestation; it does not independently inspect Google Cloud Billing status.

If Gemini returns a quota response, the editor tells the user to try later. It does not retry.

## Security and data boundaries

- `verify_jwt` must remain enabled.
- The function authenticates the Supabase user and verifies that the user has an active `community` record with an administrator role.
- The API key remains in Supabase Edge Function secrets and is never sent to the browser.
- Only selected public source items are accepted. The server validates source types, limits item count and text length, and accepts HTTPS links only.
- The function does not read member profiles, messages, Guestbook posts, presence, contacts, analytics, or private project activity.
- The model output is validated before it is returned to the editor.
- Drafts and fact-check notes remain in browser localStorage. No newsletter is published or emailed.

## Deployment

This source is intentionally not deployed by the website PR. After review and merge, deploy `supabase/functions/newsletter-generate/index.ts` with its `handler.ts` and `core.js` dependencies to the existing shared project `mqbsjlgnsirqsmfnreqd`, keeping `verify_jwt: true`.

The function uses the same environment variables as the existing `discover-intelligence` function. Do not create a second Gemini key or attach a billing account to the Google AI Studio project.

The website button will report that the function is not deployed yet until this separate deployment is completed.
