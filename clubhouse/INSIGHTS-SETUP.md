# Clubhouse Insights setup

The dashboard is read-only. It uses existing consent-first Clubhouse events and adds no tracking or visitor identification.

## One-time Google setup

1. In Google Cloud, enable the Google Analytics Data API for a project.
2. Create a service account and JSON key. Keep its private key secret.
3. In Google Analytics Admin → Property access management, add the service-account email as Viewer.
4. Find the numeric GA4 Property ID (not the Measurement ID G-6NDKG07DY6).
5. Register two event-scoped custom dimensions in GA4:
   - Display name: Clubhouse room; event parameter: room
   - Display name: Clubhouse visit type; event parameter: visit
6. Add these Supabase Edge Function secrets for project mqbsjlgnsirqsmfnreqd:
   - GA4_PROPERTY_ID — numeric property ID
   - GA4_SERVICE_ACCOUNT_EMAIL — service-account email
   - GA4_SERVICE_ACCOUNT_PRIVATE_KEY — PEM private key from the JSON key

The function uses built-in Supabase URL, anon key, and service-role key. It verifies the Supabase session and checks the community table for an enabled Admin account before requesting reports. Google credentials stay server-side.

## What it reports

Visits, anonymous visitors and sessions from clubhouse_visit; returning visits and room breakdowns when custom dimensions are registered; aggregate Guestbook, Yarn Wall, Workshop and cooperative activity counts.

Only visitors who consented to anonymous analytics are counted. The current implementation does not send names, account IDs, messages, relationships or typed content.

The dashboard does not claim to report story-level or project-level views: those are not separate events in the current analytics implementation.

## Expanded reporting

Register another event-scoped custom dimension, display name `ClubhouseMember`, event parameter `member` (already emitted as yes/no on consented visits). No tracking code or permission changes are needed. Custom dimensions may take 24–48 hours to appear and do not backfill earlier events. Unclassified events are displayed separately. Member counts are visits, not unique registered people.

The dashboard also reports daily visit counts, changes vs the immediately preceding equal-length calendar period, recorded engagement seconds per session (only time between recorded events), and separate participation counts. Dates include today, so the current period may be incomplete. Referrers and campaign query strings are intentionally absent from the consent-first collector; no source attribution is claimed. Deploy the updated `clubhouse-insights` Edge Function after merging, with JWT verification enabled and existing secrets unchanged.

## Home screen buttons

Each button on the Clubhouse home screen is its own event (`home_*`, `play_*`), so no custom dimension is needed. They are listed separately and never added to participation. Deploy the updated `clubhouse-insights` Edge Function to see them on the dashboard; until then Google Analytics has them under Events.

## Internal testing exclusion

Signed-in administrators (existing admin flag), unresolved or inactive profiles, non-production origins, and browsers with Testing mode enabled send no usage events. Developer occupation is not a staff role and is not excluded. For testing signed out or with a normal member account on production, enable Testing mode in the Clubhouse Usage counts panel before testing; it survives reloads in that browser. End testing mode when ordinary consented counting should resume. Existing historical reports cannot reliably remove internal anonymous visits. No new Google configuration, secrets or Edge Function deployment is required for this client-side change.

## Clean reporting baseline

Clubhouse Insights defaults to `Since Dec 19, 2026`. This is a reporting filter, not a deletion or reset: earlier Google Analytics events remain untouched and are simply outside the default report date range. The 7-, 30-, and 90-day views remain available. The existing Clubhouse collector excludes signed-in administrators, unresolved or inactive profiles, non-production origins, and browsers with Testing mode enabled from new usage events. Historical periods can still contain earlier internal testing; the clean baseline avoids carrying that earlier activity into the new default view. No Google Analytics property settings, dimensions, credentials, or historical data are changed by this baseline filter.
