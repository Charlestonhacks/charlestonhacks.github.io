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
