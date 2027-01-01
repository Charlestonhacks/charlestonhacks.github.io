/**
 * clubhouse/analytics.js
 * Lightweight, consent-first usage counts for the Clubhouse, sent to the site's existing
 * Google Analytics property (G-6NDKG07DY6, the charlestonhacks.com web stream).
 *
 * Purpose: understand voluntary participation (which parts people choose to use), not
 * to maximize engagement. Nothing here ranks, nudges or targets anyone.
 *
 * Why there is no Google tag here: the stream has Enhanced measurement and automatic
 * user-provided-data detection switched on (outbound clicks, scrolls, forms, downloads,
 * history page views, site search, and scanning the page for email addresses, phone numbers
 * and street addresses). Those run inside Google's script once it loads and can't be
 * switched off from a page without changing the property for the whole site. So the Clubhouse
 * never loads Google's script. Each allowed event is one request, built here field by field,
 * to the same collection endpoint the tag uses. Nothing on the page is observed or scanned.
 *
 * Rules kept here:
 *  - Nothing is sent, and nothing is stored for counting, until the visitor says yes.
 *    Global Privacy Control or Do Not Track counts as no, without asking.
 *  - Members exploring privately, administrators, non-production hosts and explicit test browsers send nothing.
 *    Testing preference remains local; it is never included in a Google Analytics request.
 *  - Only the events and values listed in EVENTS, and only the request fields in HIT_FIELDS.
 *    No names, account ids, messages, relationships, project text or typed commands.
 *  - The anonymous counting id is random, kept only in this browser, deleted when counts are
 *    turned off, and replaced when a different person (or a visitor) uses the page, so two
 *    accounts on one browser are never linked. The account itself is never sent.
 *  - The address is sent without query or fragment; no referrer, no cookies, no ads signals.
 */
export const MEASUREMENT_ID = 'G-6NDKG07DY6';
export const ENDPOINT = 'https://www.google-analytics.com/g/collect';
export const CONSENT_KEY = 'ch:clubhouse:analytics:v1';
export const TEST_KEY = 'ch:clubhouse:analytics-test:v1';
export const CLIENT_KEY = 'ch:clubhouse:analytics-client:v1';
const SESSION_MS = 30 * 60 * 1000;
const ROOMS = ['porch', 'lobby', 'lounge', 'workshop', 'sandbox', 'roof', 'cellar'];
const VIA = ['panel', 'command', 'object'];

/** Every event the Clubhouse may send, and the only values each parameter may take. */
export const EVENTS = Object.freeze({
  clubhouse_visit: { visit: ['first', 'returning'], member: ['yes', 'no'] },
  clubhouse_room: { room: ROOMS },
  guestbook_open: { via: VIA },
  guestbook_post: {},
  yarn_wall_open: { via: VIA },
  workshop_action: { action: ['projects', 'needs_help', 'opportunities', 'skills', 'collaborate', 'idea_card', 'join_request', 'interest', 'project_created'] },
  // Phase 4: cooperative games. Activity ids are added here as games ship.
  coop_activity: { activity: ['lantern_hour_solo'], step: ['start', 'finish'] },
  // The home screen (home.js): which button was pressed. One event each, so reports need no custom dimension.
  home_guestbook: {}, home_build: {}, home_event: {}, home_explore: {}, home_roof: {}, home_more: {}, home_charleston: {}, home_news: {}, home_swag: {}, home_support: {}, home_follow: {},
  play_adventure: {}, play_lantern_hour: {}, play_sound_lab: {}, play_mural: {}, play_cabinet: {}, play_yarn_wall: {},
});

/**
 * The only request fields ever sent (plus ep.<parameter> for the event's listed parameters):
 * protocol version, property, anonymous client id, session id / count / engaged, page-load
 * id, hit number, engagement time, event name, clean address, fixed title, first-visit /
 * session-start flags, and "no personalised ads".
 */
export const HIT_FIELDS = Object.freeze(['v', 'tid', 'cid', 'sid', 'sct', 'seg', '_p', '_s', '_et', 'en', 'dl', 'dt', '_fv', '_ss', '_nsi', 'npa']);

/** Only listed events with listed values; anything else is null (not sent). */
export function clean(name, params = {}) {
  const spec = EVENTS[name];
  if (!spec) return null;
  const out = {};
  for (const [k, allowed] of Object.entries(spec)) {
    const v = params[k];
    if (v === undefined) continue;
    if (!allowed.includes(v)) return null;
    out[k] = v;
  }
  if (Object.keys(params).some((k) => !(k in spec))) return null;
  return out;
}

/** The page address without query or fragment. */
export function cleanLocation(href) {
  try { const u = new URL(href); return u.origin + u.pathname; } catch (_) { return null; }
}

export function browserSaysNo(nav) {
  return !!(nav && (nav.globalPrivacyControl === true || nav.doNotTrack === '1' || nav.msDoNotTrack === '1'));
}

export function readConsent(storage) {
  try { const v = storage.getItem(CONSENT_KEY); return v === 'granted' || v === 'denied' ? v : null; } catch (_) { return null; }
}

/** A short local fingerprint of "who is using the page", compared in this browser only (never sent). */
export function whoTag(who) {
  let h = 0x811c9dc5;
  for (const ch of String(who)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

/** Builds the request URL for one hit; only HIT_FIELDS and ep.<listed parameter>. */
export function hitUrl(fields, params) {
  const q = new URLSearchParams();
  for (const k of HIT_FIELDS) if (fields[k] !== undefined && fields[k] !== null) q.set(k, String(fields[k]));
  for (const [k, v] of Object.entries(params)) q.set('ep.' + k, v);
  return ENDPOINT + '?' + q.toString();
}

export function isProductionLocation(href) {
  try { return ['https://charlestonhacks.com', 'https://www.charlestonhacks.com'].includes(new URL(href).origin); }
  catch (_) { return false; }
}

/** Unknown or incomplete signed-in profiles are not eligible for anonymous public reporting. */
export function identityExcluded(identity) {
  return !identity || identity.isAdmin === true ||
    !['member', 'visitor'].includes(identity.state);
}

function rand31() { return Math.floor(Math.random() * 2147483647) + 1; }

export function createAnalytics({
  win = window,
  storage = (() => { try { return window.localStorage; } catch (_) { return null; } })(),
  isPrivate = () => false, // () => true while the member explores privately
  isInternal = () => false, // current identity exclusion, checked for every event
  who = () => 'visitor', // () => a stable local key for the person using the page, or undefined while unknown
  now = () => Date.now(),
  send = null, // (url) => void; default: fetch, no cookies, no referrer
}) {
  let sentVisit = false;
  const roomsSeen = new Set();
  const pageId = rand31();
  let hits = 0;
  let lastWho = null;
  // Engagement time: visible time since the last hit.
  let engaged = 0; let since = now();
  const visible = () => { try { return win.document.visibilityState !== 'hidden'; } catch (_) { return true; } };
  try {
    win.document.addEventListener('visibilitychange', () => {
      if (visible()) since = now(); else { engaged += Math.max(0, now() - since); since = now(); }
    });
  } catch (_) { /* no document (tests) */ }

  const denied = () => browserSaysNo(win.navigator);
  const consent = () => (denied() ? 'denied' : storage ? readConsent(storage) : null);
  let testMode = false;
  const testing = () => {
    try { return testMode || storage?.getItem(TEST_KEY) === 'on'; } catch (_) { return testMode; }
  };
  const excluded = () => {
    try { return !isProductionLocation(win.location.href) || testing() || isInternal(); }
    catch (_) { return true; }
  };
  const allowed = () => consent() === 'granted' && !isPrivate() && !excluded();

  const transport = send || ((url) => {
    try { win.fetch(url, { method: 'POST', keepalive: true, mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }).catch(() => {}); } catch (_) { /* not counted */ }
  });

  function readClient() { try { const r = JSON.parse(storage.getItem(CLIENT_KEY) || 'null'); return r && typeof r.cid === 'string' ? r : null; } catch (_) { return null; } }
  function writeClient(r) { try { storage.setItem(CLIENT_KEY, JSON.stringify(r)); } catch (_) { /* not remembered */ } }
  function forgetClient() { try { storage.removeItem(CLIENT_KEY); } catch (_) { /* nothing kept */ } }

  function track(name, params = {}) {
    if (!allowed() || !storage) {
      // Do not charge blocked time to the next recorded event. Preserve the existing
      // counting ID during transient profile checks; no new ID is created for a blocked identity.
      engaged = 0; since = now();
      return false;
    }
    const p = clean(name, params);
    if (!p) return false;
    const w = who();
    if (w === undefined || w === null) return false; // the account is still being checked
    const tag = whoTag(w);
    if (lastWho !== null && lastWho !== tag) { sentVisit = false; roomsSeen.clear(); } // a different person on this page
    lastWho = tag;
    const t = now();
    let c = readClient();
    let fv = false; let ss = false;
    if (!c || c.who !== tag) { // first count in this browser for this person: a fresh random id, unlinked to any other
      c = { cid: `${rand31()}.${Math.floor(t / 1000)}`, who: tag, sid: 0, sct: 0, last: 0, n: 0 };
      fv = true;
    }
    if (!c.sid || t - c.last > SESSION_MS) { c.sid = Math.floor(t / 1000); c.sct += 1; c.n = 0; ss = true; }
    c.n += 1; c.last = t;
    writeClient(c);
    if (visible()) { engaged += Math.max(0, t - since); since = t; }
    const et = Math.max(1, Math.round(engaged)); engaged = 0;
    hits += 1;
    transport(hitUrl({
      v: 2, tid: MEASUREMENT_ID, cid: c.cid, sid: c.sid, sct: c.sct,
      seg: c.n > 1 || t - c.sid * 1000 >= 10_000 ? 1 : 0,
      _p: pageId, _s: hits, _et: et, en: name,
      dl: cleanLocation(win.location.href), dt: 'Clubhouse',
      _fv: fv ? 1 : undefined, _ss: ss ? 1 : undefined, _nsi: ss ? 1 : undefined, npa: 1,
    }, p));
    return true;
  }

  return {
    consent,
    /** Ask only when there is no answer and the browser hasn't already said no. */
    shouldAsk: () => !denied() && !excluded() && consent() === null,
    testing,
    excluded,
    setTesting(on) {
      testMode = !!on;
      try { if (storage) { if (on) storage.setItem(TEST_KEY, 'on'); else storage.removeItem(TEST_KEY); testMode = false; } } catch (_) { /* keep in-memory exclusion if persistence fails */ }
      if (on) { forgetClient(); sentVisit = false; roomsSeen.clear(); lastWho = null; }
      engaged = 0; since = now();
    },
    browserSaysNo: denied,
    set(choice) {
      if (!storage || (choice !== 'granted' && choice !== 'denied')) return;
      try { storage.setItem(CONSENT_KEY, choice); } catch (_) { /* not remembered */ }
      if (choice === 'denied') { forgetClient(); sentVisit = false; roomsSeen.clear(); } // nothing further, and the counting id is gone
    },
    /** Once per page per person: first or returning (from the adventure saved in this browser), member or not. */
    visit({ returning, member }) {
      if (!excluded() && sentVisit && lastWho === whoTag(who())) return false;
      const ok = track('clubhouse_visit', { visit: returning ? 'returning' : 'first', member: member ? 'yes' : 'no' });
      if (ok) sentVisit = true;
      return ok;
    },
    /** Rooms used this page visit, each counted once per person. */
    room(id) {
      if (!excluded() && roomsSeen.has(id) && lastWho === whoTag(who())) return false;
      const ok = track('clubhouse_room', { room: id });
      if (ok) roomsSeen.add(id);
      return ok;
    },
    track,
  };
}
