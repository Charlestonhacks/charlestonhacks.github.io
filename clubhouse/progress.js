/**
 * clubhouse/progress.js
 * Saved adventures, in this browser's localStorage (no server, no account
 * data). One save slot per person on this browser:
 *
 *   ch:clubhouse:v2:guest            playing while signed out
 *   ch:clubhouse:v2:member:<user id> each signed-in account, separately
 *
 * Switching accounts or signing out switches slots, so one member never sees
 * another member's adventure on a shared browser. Signing in with no saved
 * adventure for that account keeps the one you were just playing (it moves
 * from the guest slot to the account). An account that already has one gets
 * its own back, and the guest adventure stays for signed-out play.
 *
 * Each record carries a revision number. A save never overwrites a newer
 * save from another tab: the caller is handed the newer adventure instead,
 * and other open tabs catch up through the browser's storage event.
 *
 * Nothing is ever deleted outright. New game, and moving the guest adventure
 * into an account, leave a "cleared" marker with a higher revision, so a tab
 * still holding the old adventure can't write it back, and an old pre-release
 * save can't reappear in its place.
 *
 * The pre-release key ch:clubhouse:v1 is migrated once into the guest slot,
 * only if that slot has never been used (and kept as ch:clubhouse:v1:backup).
 */

export const LEGACY_KEY = 'ch:clubhouse:v1';
export const LEGACY_BACKUP_KEY = 'ch:clubhouse:v1:backup';
export const GUEST_KEY = 'ch:clubhouse:v2:guest';
export const MEMBER_PREFIX = 'ch:clubhouse:v2:member:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const slotKey = (owner) => (owner && UUID.test(owner) ? MEMBER_PREFIX + owner.toLowerCase() : GUEST_KEY);

function parse(raw) {
  if (typeof raw !== 'string') return null;
  try {
    const r = JSON.parse(raw);
    if (r && r.v === 2 && Number.isInteger(r.rev) && r.state && typeof r.state === 'object') return r;
  } catch (_) { /* unreadable: treated as empty */ }
  return null;
}
const meaningful = (s) => !!(s && typeof s === 'object' && s.name);
const stateOf = (r) => (r && meaningful(r.state) ? r.state : null);
// Compare the adventure, not its revision or save time. Object key order is
// immaterial; array order (e.g. inventory/story history) is significant.
const fingerprint = (state) => meaningful(state) ? JSON.stringify(state, (_key, value) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value) : null;

/** The signed-in user id Supabase keeps in this browser, read without waiting for the network. */
export function storedUserId(storage, key = 'supabase.auth.token') {
  try {
    const s = JSON.parse(storage.getItem(key));
    const id = (s && (s.user || (s.currentSession && s.currentSession.user)) || {}).id;
    return typeof id === 'string' && UUID.test(id) ? id : null;
  } catch (_) { return null; }
}

export function createProgress({ storage, now = () => Date.now() } = {}) {
  let owner = null;
  let rev = 0; // revision of the adventure this page holds
  let observed = null; // immutable fingerprint of the last accepted snapshot
  let listener = null;

  const get = (k) => { try { return storage.getItem(k); } catch (_) { return null; } };
  const put = (k, v) => { try { storage.setItem(k, v); return true; } catch (_) { return false; } };
  const del = (k) => { try { storage.removeItem(k); } catch (_) { /* ignore */ } };
  function accept(record) {
    rev = record ? record.rev : 0;
    const state = stateOf(record);
    const next = fingerprint(state);
    const changed = next !== observed;
    observed = next;
    return { state, changed };
  }

  const available = (() => {
    const k = 'ch:clubhouse:probe';
    if (!put(k, '1')) return false;
    const ok = get(k) === '1';
    del(k);
    return ok;
  })();

  // One-time migration of the pre-release save into the guest slot.
  (function migrate() {
    const legacy = get(LEGACY_KEY);
    if (legacy === null) return;
    let state = null;
    try { state = JSON.parse(legacy); } catch (_) { /* unreadable */ }
    // Any v2 record (an adventure, or a cleared marker) is newer than v1: never replaced.
    if (meaningful(state) && get(GUEST_KEY) === null) {
      if (!put(GUEST_KEY, JSON.stringify({ v: 2, rev: 1, savedAt: now(), state }))) return;
    }
    if (get(LEGACY_BACKUP_KEY) === null) put(LEGACY_BACKUP_KEY, legacy); // keep the first copy
    del(LEGACY_KEY);
  })();

  /** Replace a slot with a cleared marker one revision past anything seen there. */
  const retire = (k, atLeast = 0) => {
    const stored = parse(get(k));
    const next = Math.max(stored ? stored.rev : 0, atLeast) + 1;
    if (!put(k, JSON.stringify({ v: 2, rev: next, savedAt: now(), cleared: true, state: {} }))) { del(k); return 0; }
    return next;
  };

  const api = {
    available,
    get owner() { return owner; },
    get key() { return slotKey(owner); },

    /** Choose whose adventure this page holds. Returns the saved state for that slot, or null. */
    setOwner(next) {
      owner = next && UUID.test(next) ? next.toLowerCase() : null;
      const r = parse(get(slotKey(owner)));
      return accept(r).state;
    },

    /**
     * When a member signs in: if their account has no saved adventure in this
     * browser, keep the guest one (moved, not copied). Returns true if moved.
     */
    claimGuest(userId) {
      if (!userId || !UUID.test(userId)) return false;
      const mine = parse(get(slotKey(userId)));
      const guest = parse(get(GUEST_KEY));
      if (mine && meaningful(mine.state)) return false;
      if (!guest || !meaningful(guest.state)) return false;
      const next = (mine ? mine.rev : 0) + 1; // past any cleared marker in the account's slot
      if (!put(slotKey(userId), JSON.stringify({ v: 2, rev: next, savedAt: now(), state: guest.state }))) return false;
      retire(GUEST_KEY, guest.rev);
      return true;
    },

    load() {
      const r = parse(get(slotKey(owner)));
      return accept(r).state;
    },

    /** If another tab saved since this page last read or wrote, take it: { state } (state may be null). */
    newer() {
      const r = parse(get(slotKey(owner)));
      if (!r || r.rev <= rev) return null;
      const { state, changed } = accept(r);
      return changed ? { state } : null;
    },

    /**
     * Save. Returns { ok: true } or, when another tab saved a newer adventure
     * meanwhile, { ok: false, newer: state } without overwriting it.
     */
    save(state) {
      const k = slotKey(owner);
      const stored = parse(get(k));
      const nextState = fingerprint(state);
      if (stored && stored.rev > rev) {
        const latest = accept(stored);
        // An older release may have raised the revision without changing the
        // adventure. Acknowledge that write, but don't interrupt a real move.
        if (latest.changed && nextState !== observed) return { ok: false, newer: latest.state || {} };
      }
      // Lifecycle flushes and read-only commands must not broadcast identical
      // state. Leaving an unnamed adventure empty also preserves a reset marker.
      if (nextState === fingerprint(stateOf(stored))) return { ok: true };
      const next = (stored ? stored.rev : rev) + 1;
      if (!put(k, JSON.stringify({ v: 2, rev: next, savedAt: now(), state }))) return { ok: false, failed: true };
      rev = next;
      observed = nextState;
      return { ok: true };
    },

    /** New game: forget this slot only, leaving a marker no older tab can write over. */
    clear() { rev = retire(slotKey(owner), rev); observed = null; },

    /** Call cb(state|null) when another tab changes this slot. Returns a function to stop listening. */
    watch(target, cb) {
      if (listener) target.removeEventListener('storage', listener);
      listener = (e) => {
        if (e.storageArea && e.storageArea !== storage) return;
        if (e.key !== slotKey(owner) && e.key !== null) return;
        const r = parse(get(slotKey(owner)));
        if (r ? r.rev <= rev : rev === 0) return;
        const { state, changed } = accept(r);
        if (changed) cb(state);
      };
      target.addEventListener('storage', listener);
      return () => target.removeEventListener('storage', listener);
    },
  };
  return api;
}
