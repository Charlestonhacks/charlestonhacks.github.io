// Clubhouse presence controller. NOT WIRED INTO THE UI YET.
//
// Talks to two database functions (innovation-engine
// 20261215_clubhouse_presence_registry.sql) and nothing else:
//   clubhouse_presence_sync(p_session, p_room, p_known) -> renew + who is visible
//   clubhouse_presence_leave(p_session)                 -> stop being visible
// No Realtime. No names or identities are ever sent: the server derives the
// member from the signed-in session and reads names from verified profiles.
//
// Behaviour (approved 14 Dec 2026):
//   * off by default; optIn() is the only way to start, and consent is per
//     account: switching or signing out turns it off;
//   * one sync every 10 s, never overlapping (single flight, timer chained
//     after each response);
//   * no polling while hidden (background tab), offline, idle for 5 minutes,
//     opted out or refused; the server lease (90 s) then lapses by itself,
//     and idle/opt-out/sign-out also call leave;
//   * failures back off (10 s, 20 s, 40 s, then 60 s) instead of hammering;
//   * a refusal (Clubhouse full, profile hidden or incomplete, too many tabs)
//     stops polling; the game keeps going and the visitor stays invisible;
//   * names come only for the room the server shows you in; every other
//     room is a count (server-enforced; see innovation-engine 20261215).
//
// Everything that touches time or the network is injected, so the browser
// wiring stays a thin adapter and tests run on a fake clock.

export const ROOMS = Object.freeze(['porch', 'lobby', 'lounge', 'workshop', 'sandbox', 'roof', 'cellar']);
export const REFRESH_MS = 10_000;
export const IDLE_MS = 5 * 60_000;
const BACKOFF_MS = [10_000, 20_000, 40_000, 60_000];
const STOP_REASONS = new Set(['too_many_tabs', 'clubhouse_full', 'profile_hidden', 'profile_incomplete', 'paused']);
// Characters that mean something in the game's text markup ([[..]], {..}, ((..))),
// HTML-like brackets, and the marks the game uses for characters (◇) and real members (●): a
// real member's name must never become a button, a link or look fictional.
const NAME_STRIP = /[[\]{}()<>\u25c7\u25cf\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;
export function cleanName(n) {
  return typeof n === 'string' ? n.replace(NAME_STRIP, '').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
}

export function randomSessionId(cryptoObj = globalThis.crypto) {
  return cryptoObj.randomUUID();
}

// The server sends {room, people, counts}: `room` is where the caller is
// shown, `people` the names of members shown in that same room (caller
// first) and `counts` how many members are in each room. The server decides
// which names a caller may receive; this only drops malformed data. Names
// are plain text, for textContent only.
export function cleanView(data) {
  const room = data && ROOMS.includes(data.room) ? data.room : null;
  const people = [];
  if (room && Array.isArray(data.people)) {
    data.people.slice(0, 50).forEach((n, i) => {
      const name = cleanName(n);
      if (name) people.push({ name, you: i === 0 });
    });
  }
  const counts = {};
  if (data && data.counts && typeof data.counts === 'object') {
    for (const r of ROOMS) {
      const n = data.counts[r];
      if (Number.isInteger(n) && n > 0 && n <= 50) counts[r] = n;
    }
  }
  return { room, people, counts };
}

export function createPresence({
  rpc, // (fn, args) => Promise<{ data, error }>, e.g. supabase.rpc
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  now = () => Date.now(),
  newSessionId = () => randomSessionId(),
  onChange = () => {},
  refreshMs = REFRESH_MS, // a number, or a function returning the next interval (social: faster while talking)
  idleMs = IDLE_MS,
  // Clubhouse social (optional): sync through this function instead, with
  // extra arguments, and hand each successful answer to onData. If the
  // database doesn't have it yet, fall back to the presence function for good.
  syncFn = 'clubhouse_presence_sync',
  fallbackFn = null, // a function name, or a list to step down through (each tried once, in order)
  syncArgs = () => ({}),
  onData = () => {},
} = {}) {
  if (typeof rpc !== 'function') throw new TypeError('rpc is required');

  const s = {
    userId: null, // the signed-in account, or null
    optedIn: false,
    room: 'porch',
    hidden: false,
    online: true,
    idle: false,
    lastActivity: now(),
    status: 'off', // off | starting | visible | paused | idle | refused | error | unavailable
    reason: null,
    shown: null, // the room the server shows this member in
    people: [],
    counts: {},
    tag: null,
    session: null,
    failures: 0,
  };
  let timer = null;
  let idleTimer = null;
  let inFlight = null;
  let again = false; // a sync was requested while one was in flight
  let generation = 0; // bumps on opt-out / account change; stale responses are dropped
  const stats = { syncs: 0, leaves: 0, overlaps: 0 };
  let active = 0;
  let fn = syncFn;
  const every = () => (typeof refreshMs === 'function' ? refreshMs() : refreshMs);

  const snapshot = () => ({
    status: s.status, reason: s.reason, room: s.room, optedIn: s.optedIn,
    shown: s.shown, people: s.people.slice(), counts: { ...s.counts }, session: s.session,
    // Why checks are paused, for the words only: the tab is in the background, or the device is offline.
    away: s.hidden ? 'hidden' : !s.online ? 'offline' : null,
  });
  const emit = () => { try { onChange(snapshot()); } catch { /* UI errors never stop presence */ } };
  const canRun = () => s.optedIn && s.userId && !s.hidden && s.online && !s.idle && s.status !== 'refused' && s.status !== 'unavailable';

  function clearPoll() { if (timer !== null) { clearTimer(timer); timer = null; } }
  function schedule(ms) {
    clearPoll();
    if (!canRun()) return;
    timer = setTimer(() => { timer = null; sync(); }, ms);
  }
  function armIdle() {
    if (idleTimer !== null) clearTimer(idleTimer);
    idleTimer = null;
    if (!s.optedIn || !s.userId) return;
    const left = Math.max(0, s.lastActivity + idleMs - now());
    idleTimer = setTimer(() => {
      idleTimer = null;
      if (now() - s.lastActivity >= idleMs) goIdle(); else armIdle();
    }, left);
  }

  async function sync() {
    if (!canRun()) return;
    if (inFlight) { again = true; return inFlight; }
    clearPoll();
    const gen = generation;
    const args = { p_session: s.session, p_room: s.room, p_known: s.tag, ...(fn !== 'clubhouse_presence_sync' ? syncArgs(fn) : {}) };
    const usedFn = fn;
    active += 1; if (active > 1) stats.overlaps += 1;
    stats.syncs += 1;
    inFlight = (async () => {
      let res;
      try { res = await rpc(usedFn, args); } catch (e) { res = { error: e }; }
      return res;
    })();
    const res = await inFlight;
    active -= 1;
    inFlight = null;
    if (gen !== generation) return; // opted out or switched accounts meanwhile
    const missing = res && res.error && (res.error.code === 'PGRST202' || res.error.status === 404);
    if (missing && usedFn !== 'clubhouse_presence_sync' && fallbackFn) {
      // Not installed (multiplayer, then social): step down the chain for good; presence carries on as before.
      const chain = [].concat(fallbackFn);
      const next = chain[chain.indexOf(usedFn) + 1] || chain[0];
      if (next && next !== usedFn) { fn = next; return sync(); }
    }
    handle(res);
    if (s.status === 'visible' && (s.hidden || !s.online)) { s.status = 'paused'; emit(); }
    if (again) { again = false; return sync(); }
    if (s.status === 'visible') schedule(every());
    else if (s.status === 'error') schedule(BACKOFF_MS[Math.min(s.failures - 1, BACKOFF_MS.length - 1)]);
  }

  function handle({ data, error } = {}) {
    if (error) {
      const code = error.code || '';
      if (code === 'PGRST202' || error.status === 404) {
        // The presence functions aren't installed on this database: the
        // feature stays off and out of sight.
        s.status = 'unavailable'; s.reason = 'not_installed'; clearView();
      } else if (code === '42501' || code === 'PGRST301' || error.status === 401 || error.status === 403) {
        // Not an active member (or the session ended): stop until something changes.
        s.status = 'refused'; s.reason = 'not_member'; clearView();
      } else if (code === '22023') {
        // Session id refused (e.g. still owned by another account): take a fresh one.
        s.session = newSessionId(); s.tag = null; s.failures += 1; s.status = 'error'; s.reason = 'retry';
      } else {
        s.failures += 1; s.status = 'error'; s.reason = 'network';
      }
      emit();
      return;
    }
    s.failures = 0;
    if (!data || data.ok !== true) {
      const reason = data && STOP_REASONS.has(data.reason) ? data.reason : 'unavailable';
      s.status = 'refused'; s.reason = reason; clearView();
      emit();
      return;
    }
    s.status = 'visible'; s.reason = null;
    if (!data.unchanged) { const v = cleanView(data); s.shown = v.room; s.people = v.people; s.counts = v.counts; }
    try { onData(data); } catch { /* the game's handler never stops presence */ }
    s.tag = typeof data.tag === 'string' && /^[0-9a-f]{32}$/.test(data.tag) ? data.tag : null;
    emit();
  }

  function leave() {
    const session = s.session;
    if (!session) return Promise.resolve();
    stats.leaves += 1;
    return Promise.resolve(rpc('clubhouse_presence_leave', { p_session: session })).catch(() => {});
  }

  function clearView() { s.shown = null; s.people = []; s.counts = {}; s.tag = null; }
  function stopLocal(status, reason = null) {
    generation += 1;
    clearPoll();
    again = false;
    s.status = status; s.reason = reason; clearView();
  }

  function goIdle() {
    if (!s.optedIn || s.idle || s.status === 'refused' || s.status === 'unavailable') return;
    leave();
    s.idle = true;
    stopLocal('idle');
    emit();
  }

  const api = {
    // Consent for this account on this page. Off until called.
    optIn(room) {
      if (!s.userId || s.status === 'unavailable') return false;
      if (room && ROOMS.includes(room)) s.room = room;
      s.optedIn = true; s.idle = false; s.failures = 0;
      s.lastActivity = now();
      if (!s.session) s.session = newSessionId();
      if (s.status === 'refused' || s.status === 'off' || s.status === 'idle') { s.status = 'starting'; s.reason = null; }
      emit();
      armIdle();
      sync();
      return true;
    },
    async optOut() {
      if (!s.optedIn) return;
      s.optedIn = false;
      stopLocal('off');
      if (idleTimer !== null) { clearTimer(idleTimer); idleTimer = null; }
      emit();
      await leave();
    },
    setRoom(room) {
      if (!ROOMS.includes(room) || room === s.room) return;
      s.room = room;
      api.activity();
      if (s.status === 'visible' || s.status === 'starting') sync();
    },
    // Call on pointer, key and touch input (throttled by the caller).
    activity() {
      s.lastActivity = now();
      if (s.idle && s.optedIn) {
        s.idle = false; s.status = 'starting';
        s.session = newSessionId(); // the old row was removed by leave
        emit();
        armIdle();
        sync();
      }
    },
    // document.visibilityState === 'hidden'
    setHidden(hidden) {
      s.hidden = !!hidden;
      if (s.hidden) { clearPoll(); if (s.status === 'visible') { s.status = 'paused'; emit(); } return; }
      if (s.optedIn && s.status === 'paused') { s.status = 'starting'; emit(); }
      sync();
    },
    // navigator.onLine / online and offline events
    setOnline(online) {
      s.online = !!online;
      if (!s.online) { clearPoll(); if (s.status === 'visible') { s.status = 'paused'; emit(); } return; }
      s.failures = 0;
      if (s.optedIn && (s.status === 'paused' || s.status === 'error')) { s.status = 'starting'; emit(); }
      sync();
    },
    // From supabase.auth.onAuthStateChange. Consent never carries across accounts.
    setUser(userId) {
      const next = userId || null;
      if (next === s.userId) return;
      if (s.userId && s.optedIn) leave(); // best effort; the old lease lapses within 90 s anyway
      s.userId = next;
      s.optedIn = false; s.idle = false;
      s.session = null; // a fresh id for the next opt-in
      stopLocal('off');
      if (idleTimer !== null) { clearTimer(idleTimer); idleTimer = null; }
      emit();
    },
    // Call before signing out so the leave still carries the token.
    async beforeSignOut() {
      if (s.optedIn) { s.optedIn = false; stopLocal('off'); emit(); await leave(); }
    },
    // pagehide: stop timers; the lease lapses within 90 s if leave can't finish.
    pageHide() { if (s.optedIn) leave(); clearPoll(); },
    // Sync now (after sending a message), if visible. Same single flight.
    syncNow() { if (s.status === 'visible') sync(); },
    usingFn: () => fn,
    state: snapshot,
    stats: () => ({ ...stats }),
  };
  return api;
}
