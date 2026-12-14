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
//   * failures back off (10 s, 20 s, 40 s, then 60 s) instead of hammering.
//
// Everything that touches time or the network is injected, so the browser
// wiring stays a thin adapter and tests run on a fake clock.

export const ROOMS = Object.freeze(['porch', 'lobby', 'lounge', 'workshop', 'sandbox', 'roof', 'cellar']);
export const REFRESH_MS = 10_000;
export const IDLE_MS = 5 * 60_000;
const BACKOFF_MS = [10_000, 20_000, 40_000, 60_000];
const STOP_REASONS = new Set(['too_many_tabs', 'clubhouse_full', 'profile_hidden', 'profile_incomplete']);

export function randomSessionId(cryptoObj = globalThis.crypto) {
  return cryptoObj.randomUUID();
}

// The server sends [[name, room], ...] with the caller first. Keep only
// well-formed entries; names are plain text, for textContent only.
export function cleanPeople(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  list.slice(0, 200).forEach((p, i) => {
    if (!Array.isArray(p) || typeof p[0] !== 'string' || !p[0].trim() || !ROOMS.includes(p[1])) return;
    out.push({ name: p[0].trim().slice(0, 80), room: p[1], you: i === 0 });
  });
  return out;
}

export function createPresence({
  rpc, // (fn, args) => Promise<{ data, error }>, e.g. supabase.rpc
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  now = () => Date.now(),
  newSessionId = () => randomSessionId(),
  onChange = () => {},
  refreshMs = REFRESH_MS,
  idleMs = IDLE_MS,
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
    status: 'off', // off | starting | visible | paused | idle | refused | error
    reason: null,
    people: [],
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

  const snapshot = () => ({
    status: s.status, reason: s.reason, room: s.room, optedIn: s.optedIn,
    people: s.people.slice(), session: s.session,
  });
  const emit = () => { try { onChange(snapshot()); } catch { /* UI errors never stop presence */ } };
  const canRun = () => s.optedIn && s.userId && !s.hidden && s.online && !s.idle && s.status !== 'refused';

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
    const args = { p_session: s.session, p_room: s.room, p_known: s.tag };
    active += 1; if (active > 1) stats.overlaps += 1;
    stats.syncs += 1;
    inFlight = (async () => {
      let res;
      try { res = await rpc('clubhouse_presence_sync', args); } catch (e) { res = { error: e }; }
      return res;
    })();
    const res = await inFlight;
    active -= 1;
    inFlight = null;
    if (gen !== generation) return; // opted out or switched accounts meanwhile
    handle(res);
    if (s.status === 'visible' && (s.hidden || !s.online)) { s.status = 'paused'; emit(); }
    if (again) { again = false; return sync(); }
    if (s.status === 'visible') schedule(refreshMs);
    else if (s.status === 'error') schedule(BACKOFF_MS[Math.min(s.failures - 1, BACKOFF_MS.length - 1)]);
  }

  function handle({ data, error } = {}) {
    if (error) {
      const code = error.code || '';
      if (code === '42501' || code === 'PGRST301' || error.status === 401 || error.status === 403) {
        // Not an active member (or the session ended): stop until something changes.
        s.status = 'refused'; s.reason = 'not_member'; s.people = []; s.tag = null;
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
      s.status = 'refused'; s.reason = reason; s.people = []; s.tag = null;
      emit();
      return;
    }
    s.status = 'visible'; s.reason = null;
    if (!data.unchanged) { s.people = cleanPeople(data.people); }
    s.tag = typeof data.tag === 'string' && /^[0-9a-f]{32}$/.test(data.tag) ? data.tag : null;
    emit();
  }

  function leave() {
    const session = s.session;
    if (!session) return Promise.resolve();
    stats.leaves += 1;
    return Promise.resolve(rpc('clubhouse_presence_leave', { p_session: session })).catch(() => {});
  }

  function stopLocal(status, reason = null) {
    generation += 1;
    clearPoll();
    again = false;
    s.status = status; s.reason = reason; s.people = []; s.tag = null;
  }

  function goIdle() {
    if (!s.optedIn || s.idle || s.status === 'refused') return;
    leave();
    s.idle = true;
    stopLocal('idle');
    emit();
  }

  const api = {
    // Consent for this account on this page. Off until called.
    optIn(room) {
      if (!s.userId) return false;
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
    // Call before supabase.auth.signOut() so the leave still carries the token.
    async beforeSignOut() {
      if (s.optedIn) { s.optedIn = false; stopLocal('off'); emit(); await leave(); }
    },
    // pagehide: stop timers; the lease lapses within 90 s if leave can't finish.
    pageHide() { if (s.optedIn) leave(); clearPoll(); },
    state: snapshot,
    stats: () => ({ ...stats }),
  };
  return api;
}
