/**
 * clubhouse/presence-story.js
 * Turns the presence controller's snapshots into lines in the adventure:
 * who is really here when you enter a room, and when a real member arrives
 * or is no longer here. DOM-free; app.js prints what this returns.
 *
 * What it will and won't say:
 *   * Only names the server already gave this member: people shown in the
 *     same room, and only while the member is visible themselves (opt-in).
 *   * Only what was observed. Nobody "walks in from" or "heads to" anywhere:
 *     a departure never names a destination, even when another room's head
 *     count goes up at the same time. Real members get no invented activity.
 *   * Works only from completed presence checks (the existing 10 s refresh and
 *     the one sent when you change rooms). No requests of its own.
 *   * A failed, paused or offline check is not a departure. Nothing is
 *     announced until a fresh check succeeds again, and then only a neutral
 *     "here now" summary if the room changed meanwhile.
 *   * A departure is announced only once a second check confirms it, so a
 *     member who steps out and straight back doesn't cause two lines. Each
 *     name gets at most one arrival or departure line per cooldown; LOOK
 *     always shows the current list.
 *   * Lives in memory only. Nothing here is saved with the adventure.
 */

import { cleanName } from './presence.js?v=20261221b';

export const REAL_MARK = '●';
export const COOLDOWN_MS = 20_000; // two refresh cycles

/** A real member's name as a rich-text part: plain text, green ● (app.js). */
export const realPart = (name) => ({ text: name, real: true });

function join(parts) {
  const out = [];
  parts.forEach((p, i) => {
    if (i > 0) out.push(i === parts.length - 1 ? (parts.length > 2 ? ', and ' : ' and ') : ', ');
    out.push(p);
  });
  return out;
}

/** "Doug Hamilton● and Descartes●" as rich parts. */
export const nameList = (names) => join(names.map(realPart));

/** Lines for LOOK, from the presence snapshot and the room the player is in. */
export function lookLines(pr, room) {
  if (!pr || !pr.available) return [];
  if (pr.status === 'visible') {
    if (pr.shown !== room) return []; // still being moved here: the entry line follows
    const names = others(pr);
    if (!names.length) return [];
    if (names.length <= 3) return names.map((n) => [realPart(n), ' is here.']);
    return [['Real members here: ', ...nameList(names), '.']];
  }
  if (pr.status === 'error' || pr.status === 'paused') {
    return [['Reconnecting, so I can\'t confirm which real members are here right now.']];
  }
  return [];
}

export function others(pr) {
  return (pr.people || []).filter((p) => p && !p.you).map((p) => cleanName(p.name)).filter(Boolean);
}

const counts = (names) => names.reduce((m, n) => m.set(n, (m.get(n) || 0) + 1), new Map());
const expand = (m) => [...m.keys()].flatMap((n) => Array(m.get(n)).fill(n));
function minus(a, b) { // multiset difference: names in a not covered by b
  const left = counts(b); const out = [];
  a.forEach((n) => { if (left.get(n)) left.set(n, left.get(n) - 1); else out.push(n); });
  return out;
}

export function createPresenceStory({ now = () => Date.now(), cooldownMs = COOLDOWN_MS } = {}) {
  let base = null; // { room, names }: who the last fresh check showed here, plus names awaiting confirmation
  let stale = false; // a check failed or paused since base was taken: false, 'hidden', 'offline' or 'error'
  let pending = new Map(); // name -> how many with that name were missing from the last fresh check
  let told = new Map(); // name -> how many with that name the player was last told are here
  const lastLine = new Map(); // name -> time of its last arrival/departure line

  const reset = () => { base = null; stale = false; pending = new Map(); told = new Map(); };
  const settle = (room, names) => { base = { room, names }; stale = false; pending = new Map(); told = counts(names); };

  return {
    /**
     * Call on every presence change with the snapshot and the player's room.
     * Returns rich-text lines to print (often none).
     */
    observe(pr, room) {
      if (!pr || !pr.available || ['off', 'idle', 'refused', 'unavailable'].includes(pr.status)) { reset(); return []; }
      if (pr.status !== 'visible') { // starting, paused, error: wait for a fresh check
        // Remember the first reason: a background tab or being offline isn't a connection failure, and the
        // words on return say which it was ("Welcome back" / "Back online" / "Reconnected").
        if (base && !stale) stale = pr.status === 'paused' ? (pr.away === 'hidden' ? 'hidden' : pr.away === 'offline' ? 'offline' : 'error') : pr.status === 'starting' ? 'starting' : 'error';
        else if (base && stale === 'starting' && pr.status !== 'starting') stale = pr.status === 'paused' && pr.away ? pr.away : 'error';
        pending = new Map(); // a failed check confirms nobody's departure
        return [];
      }
      if (pr.shown !== room) { reset(); return []; } // moving, or shown in another tab's room
      const names = others(pr);
      const t = now();

      if (!base || base.room !== room) { // entered the room, or just became visible here
        settle(room, names);
        return names.length ? [['Real members here: ', ...nameList(names), '.']] : [];
      }
      if (stale) { // back after a failed or paused check: what's true now, nothing about who left when
        const was = expand(told);
        const changed = minus(names, was).length || minus(was, names).length;
        const back = { hidden: 'Welcome back.', offline: 'Back online.' }[stale] || 'Reconnected.';
        settle(room, names);
        if (!changed) return [];
        return [names.length ? [`${back} Real members here now: `, ...nameList(names), '.'] : [`${back} No other real members are here right now.`]];
      }

      // Anyone missing from one fresh check waits for the next before counting as gone (counted per name).
      const present = counts(names); const before = counts(base.names); const held = new Map();
      for (const [n, b] of before) {
        const missing = Math.max(0, b - (present.get(n) || 0));
        const gone = Math.min(pending.get(n) || 0, missing); // missing twice in a row
        if (missing - gone > 0) held.set(n, missing - gone);
      }
      pending = held;
      const settled = counts([...names, ...expand(held)]);
      base = { room, names: expand(settled) };

      // Tell the player what changed since they were last told, at most one line per name per cooldown.
      const arr = []; const gone = [];
      new Set([...settled.keys(), ...told.keys()]).forEach((n) => {
        const d = (settled.get(n) || 0) - (told.get(n) || 0);
        if (!d || (lastLine.has(n) && t - lastLine.get(n) < cooldownMs)) return; // held until the cooldown ends
        (d > 0 ? arr : gone).push(n);
        lastLine.set(n, t);
        told.set(n, settled.get(n) || 0);
      });
      const lines = [];
      if (arr.length === 1) lines.push([realPart(arr[0]), ' is here now.']);
      else if (arr.length > 1) lines.push([...nameList(arr), ' are here now.']);
      if (gone.length === 1) lines.push([realPart(gone[0]), ' is no longer here.']);
      else if (gone.length > 1) lines.push([...nameList(gone), ' are no longer here.']);
      return lines;
    },
    reset,
  };
}
