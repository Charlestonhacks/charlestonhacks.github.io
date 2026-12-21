/**
 * Public Nearify event archive lookup. This is the sole cross-project query:
 * exact public event UUID, anonymous publishable key, GET, selected public
 * event fields only. No account session, private records or new permissions.
 */
import { nearifyHandoff, nearifyEventAction } from './real-core.js?v=20261221n';

const ARCHIVE_ENDPOINT = 'https://unndeygygkgodmmdnlup.supabase.co/rest/v1/events';
// Same public publishable key already shipped in Nearify's supabaseConfig.js.
const PUBLISHABLE_KEY = 'sb_publishable_G0KAfCFTovYCWDeEEKWBfg_8UpPHWWZ';
const PUBLIC_FIELDS = 'id,name,slug,starts_at,ends_at,description';
const BRAND = /^charleston[\s-]*hacks(?:$|[\s:–—-])/i;
const ORGANIZER = /^charleston[\s-]*hacks$/i;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_DURATION = 2 * 60 * 60 * 1000;

// Keep this public-metadata rule in sync with Nearify's clubhouseEvent.js.
// Exact organizer/source evidence outranks the title. Imported Meetup
// descriptions also carry a first-line organizer label or an explicit
// organizer declaration; a passing mention elsewhere is not attribution.
const PARTNER_SOURCE = /^(?:meetup_charlestonhacks|charleston[\s-]*hacks(?: meetup)?)$/i;
const SOURCE_ATTRIBUTION = /^(?:\*\*)?charleston[ \t-]*hacks(?:\*\*)?(?:[ \t]+charleston[ \t-]*hacks)?(?:[ \t]*(?:\r?\n|:[ \t])|[ \t]+(?:is (?:bringing|hosting|organizing|presenting|inviting|proud to host|proud to present)|presents|hosts|invites|welcomes)\b)/i;

function officialMeetup(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && ['meetup.com', 'www.meetup.com'].includes(u.hostname)
      && !u.username && !u.password && /^\/charlestonhacks\/events\/\d+\/?$/i.test(u.pathname);
  } catch (_) { return false; }
}

export function isCharlestonHacksEvent(event) {
  if (!event) return false;
  const source = typeof event.source === 'string' ? event.source.trim() : '';
  if (PARTNER_SOURCE.test(source)) return true;
  // A known different Meetup source must not be treated as a partner event.
  if (/^meetup_/i.test(source)) return false;
  const organizers = [event.organizer_name, event.organizer, event.host, event.host_name];
  if (organizers.some(v => typeof v === 'string' && ORGANIZER.test(v.trim()))) return true;
  if ([event.source_url, event.external_url, event.registration_url].some(officialMeetup)) return true;
  return [event.name, event.slug].some(v => typeof v === 'string' && BRAND.test(v.trim()))
    || (typeof event.description === 'string' && SOURCE_ATTRIBUTION.test(event.description.trim()));
}

export function archivedEventCard(row, handoff, now = Date.now()) {
  if (!row || !ID.test(row.id || '') || row.id.toLowerCase() !== handoff?.id
      || !isCharlestonHacksEvent(row) || typeof row.name !== 'string' || !row.name.trim()) return null;
  const start = Date.parse(row.starts_at);
  const end = Date.parse(row.ends_at);
  if (!Number.isFinite(start) || now < (Number.isFinite(end) && end > start ? end : start + DEFAULT_DURATION)) return null;
  const action = nearifyEventAction('https://nearify.org/events/event.html?id=' + row.id, 'after');
  if (!action) return null;
  return {
    title: row.name.replace(/^CharlestonHacks\s*(?:presents\s*)?[:–—-]?\s*/i, '').trim().slice(0, 160) || 'CharlestonHacks event',
    when: new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    }).format(start),
    phase: 'after', isCharlestonHacks: true, nearifyRef: action.ref, nearifyUrl: action.url, nearifyLabel: action.label,
  };
}

export async function loadArchivedNearifyEvent(handoff, { fetchImpl = fetch, now = Date.now(), timeoutMs = 6000 } = {}) {
  // Return URLs carry a UUID; never perform a broad search, a title query, or
  // an unverified slug lookup. No request for ordinary Clubhouse visits.
  if (!ID.test(handoff?.id || '')) return null;
  const url = new URL(ARCHIVE_ENDPOINT);
  url.searchParams.set('select', PUBLIC_FIELDS);
  url.searchParams.set('id', 'eq.' + handoff.id.toLowerCase());
  url.searchParams.set('deleted_at', 'is.null');
  url.searchParams.set('limit', '1');
  const c = new AbortController();
  const timeout = setTimeout(() => c.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url.href, {
      method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer',
      redirect: 'error', headers: { apikey: PUBLISHABLE_KEY, Accept: 'application/json' }, signal: c.signal,
    });
    if (!response.ok) return null;
    const rows = await response.json();
    return Array.isArray(rows) && rows.length === 1 ? archivedEventCard(rows[0], handoff, now) : null;
  } catch (_) { return null; }
  finally { clearTimeout(timeout); }
}

// Only a visitor's own sign-in round trip may restore a public event ID.
// No long-lived event visit history or member/attendance data.
const RETURN_KEY = 'clubhouse-event-signin';
const RETURN_TTL = 30 * 60 * 1000;
export function rememberEventHandoff(storage, handoff, now = Date.now()) {
  try {
    if (!ID.test(handoff?.id || '')) { storage.removeItem(RETURN_KEY); return; }
    storage.setItem(RETURN_KEY, JSON.stringify({ id: handoff.id, slug: handoff.slug || '', savedAt: now }));
  } catch (_) {}
}
export function takeEventHandoff(storage, search, now = Date.now()) {
  const params = new URLSearchParams(search);
  if (!params.has('code') && !params.has('error') && !params.has('error_description')) return null;
  try {
    const raw = storage.getItem(RETURN_KEY);
    storage.removeItem(RETURN_KEY);
    const value = JSON.parse(raw || 'null');
    if (!value || !Number.isFinite(value.savedAt) || now < value.savedAt || now - value.savedAt > RETURN_TTL || !ID.test(value.id || '')) return null;
    return nearifyHandoff('#' + new URLSearchParams({ event: value.id, slug: value.slug || '' }));
  } catch (_) { return null; }
}
