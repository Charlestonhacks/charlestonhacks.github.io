/**
 * clubhouse/analytics.js
 * Lightweight, consent-first usage counts for the Clubhouse, on the site's existing
 * Google Analytics property (the same tag the rest of charlestonhacks.com uses).
 *
 * Purpose: understand voluntary participation (which parts people choose to use), not
 * to maximize engagement. Nothing here ranks, nudges or targets anyone.
 *
 * Rules kept here:
 *  - Nothing is loaded from Google, and nothing is sent, until the visitor says yes.
 *    Global Privacy Control or Do Not Track counts as no, without asking.
 *  - Members exploring privately send nothing, whatever they said about analytics.
 *  - Only the events and values listed in EVENTS can be sent. Any other name or value is
 *    dropped. No names, account ids, messages, relationships, project text or typed commands.
 *  - The page address is sent without its query string or fragment (sign-in returns with a
 *    one-time code there). No ad personalisation, no Google signals.
 */
export const MEASUREMENT_ID = 'G-6NDKG07DY6';
export const CONSENT_KEY = 'ch:clubhouse:analytics:v1';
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
  coop_activity: { activity: [], step: ['start', 'finish'] },
});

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

export function createAnalytics({
  doc = document,
  win = window,
  storage = (() => { try { return window.localStorage; } catch (_) { return null; } })(),
  isPrivate = () => false, // () => true while the member explores privately
  inject = null, // test hook: (src) => void
}) {
  let loaded = false;
  let sentVisit = false;
  const roomsSeen = new Set();
  const denied = () => browserSaysNo(win.navigator);
  const consent = () => (denied() ? 'denied' : storage ? readConsent(storage) : null);
  const allowed = () => consent() === 'granted' && !isPrivate();

  function load() {
    if (loaded || !allowed()) return;
    loaded = true;
    win.dataLayer = win.dataLayer || [];
    win.gtag = function gtag() { win.dataLayer.push(arguments); };
    win.gtag('js', new Date());
    win.gtag('config', MEASUREMENT_ID, {
      page_location: cleanLocation(win.location.href),
      page_referrer: '',
      page_title: 'Clubhouse',
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    const src = `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`;
    if (inject) inject(src);
    else { const s = doc.createElement('script'); s.async = true; s.src = src; doc.head.append(s); }
  }

  function track(name, params = {}) {
    if (!allowed()) return false;
    const p = clean(name, params);
    if (!p) return false;
    load();
    win.gtag('event', name, p);
    return true;
  }

  return {
    consent,
    /** Ask only when there is no answer and the browser hasn't already said no. */
    shouldAsk: () => !denied() && consent() === null,
    browserSaysNo: denied,
    set(choice) {
      if (!storage || (choice !== 'granted' && choice !== 'denied')) return;
      try { storage.setItem(CONSENT_KEY, choice); } catch (_) { /* not remembered */ }
      // Turning counts off stops anything further being sent. Google Analytics cookies already
      // set stay until they expire or are cleared; we don't read them.
    },
    /** Once per page: first or returning (from the adventure saved in this browser), member or not. */
    visit({ returning, member }) {
      if (sentVisit) return false;
      const ok = track('clubhouse_visit', { visit: returning ? 'returning' : 'first', member: member ? 'yes' : 'no' });
      if (ok) sentVisit = true;
      return ok;
    },
    /** Rooms used this page visit, each counted once. */
    room(id) {
      if (roomsSeen.has(id)) return false;
      const ok = track('clubhouse_room', { room: id });
      if (ok) roomsSeen.add(id);
      return ok;
    },
    track,
    isLoaded: () => loaded,
  };
}
