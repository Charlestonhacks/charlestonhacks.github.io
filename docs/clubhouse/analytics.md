# Clubhouse usage counts: interface, limitations and options

Status: live since 15 Dec 2026 (#591). Consent-first, allow-listed, no Google script. **The transport is not a documented Google interface** (see below). Event receipt is being verified by the operator in Google Analytics.

## What is sent, and how

`clubhouse/analytics.js` sends each allowed event as one HTTPS request to `https://www.google-analytics.com/g/collect`, the endpoint Google's own tag (gtag.js) uses. The request is built field by field from a fixed list (`HIT_FIELDS`) plus `ep.<listed parameter>`. It carries no cookies, no referrer and no body. Google's script is never loaded, so Enhanced measurement and automatic user-provided-data detection, which this stream has switched on, cannot run in the Clubhouse.

## Is this a documented, supported interface? No.

- **`/g/collect` is undocumented.** It is the internal protocol between gtag.js and Google's servers. Field names (`v=2`, `tid`, `cid`, `sid`, `sct`, `seg`, `_et`, `_fv`, `_ss`, `en`, `ep.*`) are known from observing the tag, not from a published specification. Google can change or restrict it without notice.
- **The documented way to send events without the tag is the Measurement Protocol** (`/mp/collect`). It needs an `api_secret`, which Google says must be kept private and not exposed client-side; a published secret lets anyone send spam into the property. Google describes it as a supplement to tag-based collection: Measurement Protocol alone may give limited reports, and device details come only from the tag.
- **The documented browser interfaces are gtag.js and Google Tag Manager.** On this stream they bring Enhanced measurement and automatic detection of email addresses, phone numbers and addresses on the page, which cannot be switched off from a page.

So the Clubhouse uses the one route that meets all of these at once: no exposed secret, no global setting changes, no new service, and nothing automatic. But it is unsupported.

## Limitations

**Reliability**
- Google can change or retire `/g/collect` behaviour at any time. If it does, counts stop or are misread, **silently**: the endpoint answers 2xx whether or not the data is processed, and the page can't read the answer (`no-cors`).
- Some reports are thinner than tag-based collection. There's no `page_view` (the Clubhouse isn't in Pages reports), no screen size or language, and engagement time comes only from the gaps between the Clubhouse's own events. Sessions, users, `first_visit` and `session_start` rely on GA honouring the `_fv` and `_ss` flags as gtag sends them.
- Ad blockers and privacy tools may block the request, as they do for gtag.
- People who say no, use GPC or DNT, or explore privately are not counted by design, so counts are a lower bound on use.

**Privacy**
- Nothing on the page is observed or scanned, and nothing is sent before a yes.
- As with any request to Google, Google receives the visitor's IP address and browser user agent at the network level and derives coarse location and device type from them. The Clubhouse doesn't send them as fields.
- The anonymous id is stored in `localStorage` (`ch:clubhouse:analytics-client:v1`). It is deleted on Turn off and replaced when a different person uses the page. Data already sent to Google stays under the property's retention settings.
- Data lands in the same property as the rest of the site, so the property's own settings (retention, Google signals at property level, user-provided data, data sharing) apply to it. The page asks for `npa=1` and sends no user id.

**Maintenance**
- Owner: whoever maintains `clubhouse/analytics.js`. Its tests pin the request shape (`tests/clubhouse-analytics.test.mjs`, `tests/clubhouse_analytics_preview.py`). They can't detect a change on Google's side.
- **Check periodically** that Realtime shows `clubhouse_visit` within minutes of a consented visit (suggested: monthly, and after any Google Analytics announcement about collection). If it stops, turn counts off by removing the panel box (one deploy) and choose an option below.
- Parameter breakdowns (room, via, action) need custom dimensions registered in GA Admin. That is a property change and the operator's decision.

## Supported alternatives (each needs an operator decision)

1. **A separate web data stream for the Clubhouse, in the same property,** with Enhanced measurement and automatic user-provided-data detection switched off for that stream. The Clubhouse would load gtag.js for that stream only after consent (`send_page_view: false`, `allow_google_signals: false`, its own cookie prefix, cookies removed on Turn off). This is supported and leaves the existing stream and its reporting untouched. But it is a property admin change, and gtag still sets cookies and sends its core automatic events (`first_visit`, `session_start`, `user_engagement`). Confirm in Admin which settings are per stream.
2. **Measurement Protocol through a relay that keeps the secret server-side** (for example a Supabase Edge Function in the existing project). This is supported and keeps the secret private. But it needs an API secret created in Admin, a server component to maintain, and the relay must not forward IP addresses. Google expects it to supplement tag data, so standalone reports are limited.
3. **Keep the current transport** as an accepted, documented risk with the periodic check above.

**Recommendation:** option 1 if adding a Clubhouse-only stream is acceptable, because it is the supported path that keeps the privacy guarantees. Otherwise option 3, with the monthly check. Not option 2 for now: it adds a server path for a small benefit.

## Chosen direction: a separate Clubhouse web data stream (operator decision 15 Dec 2026)

Receipt of the current transport was confirmed in Realtime: one `clubhouse_visit` and two `clubhouse_room`. Before the implementation changes, here is what can and can't be controlled per stream.

### What can be controlled for the new stream alone

| Setting | Where | Per stream? |
|---|---|---|
| Enhanced measurement (scroll, outbound clicks, site search, forms, video, downloads, history page views) | Data stream → Enhanced measurement | **Yes.** Each web stream has its own switch and options. |
| Automatic event detection by the Google tag | Data stream → Configure tag settings → Manage automatic event detection | **Yes.** Each stream has its own Google tag. |
| Allow user-provided data capabilities (including "Automatically detect user-provided data") | Data stream → Configure tag settings | **Yes, per tag.** Collection needs both this and the property switch, so turning it off on the Clubhouse tag stops it there. |
| Google signals and ads personalization in the page | `gtag('config', ID, { allow_google_signals: false, allow_ad_personalization_signals: false })` | **Yes, per tag, in code.** Documented config fields. |
| Cookies separate from the rest of the site | `cookie_prefix` (and `cookie_path`) | **Yes, in code.** So the Clubhouse never shares the site's `_ga` id. |

### Property-wide (cannot be set for the Clubhouse alone)

- **Google signals data collection** is a property switch (Admin → Data collection). It stays as it is. The Clubhouse tag opts out in code with `allow_google_signals: false`.
- **User-provided data collection, and its "collect automatically detected" option,** are property settings. They stay as they are; the Clubhouse tag doesn't allow the capability.
- **Granular location and device data,** data retention, ads personalization by region, reporting identity, attribution, data filters (internal traffic), key events (matched by event name across all streams), custom dimensions, product links and account data-sharing settings.
- **Counting across streams:** someone who uses both the site and the Clubhouse appears as **two users** in property totals, because the cookies are deliberately separate. Reports combine streams unless filtered by *Stream name*.
- **Google's script runs on the page** after a yes. It is Google's code, loaded only after consent, and the CSP must allow `www.googletagmanager.com` again. It sets prefixed first-party cookies; the Clubhouse deletes them on Turn off and on an account change.
- **Core events gtag always sends:** `first_visit`, `session_start` and `user_engagement`. `page_view` can be held back with `send_page_view: false`.

### Exact Admin steps (Editor role on the property)

1. **Admin → Data collection and modification → Data streams → Add stream → Web.**
   - Website URL: `https://charlestonhacks.com`. Stream name: `Clubhouse`.
   - Before **Create stream**, open the Enhanced measurement settings and switch Enhanced measurement **off**. Then create the stream.
2. In the new **Clubhouse** stream, confirm **Enhanced measurement** shows **off**.
3. In the same stream: **Configure tag settings → Show all.**
   - **Manage automatic event detection:** switch every event type off.
   - **Allow user-provided data capabilities:** leave **off**.
   - **Define internal traffic** and **List unwanted referrals:** leave empty.
   - Don't use **Combine with another Google tag**, and add no other destinations.
4. **Change nothing** under the existing stream, Data collection (Google signals, user-provided data), retention, links or data sharing.
5. Send the new stream's **Measurement ID** (`G-…`). It's public, not a secret.

### Verification before the code changes

- Load the new stream's `gtag/js?id=G-…` in the cloud browser and confirm:
  - its automatic-events entry has every `enable…` value set to false;
  - the user-provided data entry is disabled;
  - there are no Enhanced measurement listeners.
- The same check on `G-6NDKG07DY6` should show the existing stream unchanged.
- Then the code PR switches `analytics.js` to gtag.js for the new ID, after consent only, with:
  - `send_page_view: false`, `allow_google_signals: false`, `allow_ad_personalization_signals: false`
  - a clean `page_location`, empty `page_referrer`, and a `cookie_prefix`
  - prefixed cookies deleted on Turn off and on an account change.
- Same allow-list and the same browser tests, extended to fail on any request that isn't an allow-listed event or a core event.
