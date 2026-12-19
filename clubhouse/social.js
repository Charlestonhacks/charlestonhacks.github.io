/**
 * clubhouse/social.js
 * Clubhouse social, Phase 1: WAVE, WAVE TO, SAY between real members who are
 * visible in the same room. DOM-free; social-ui.js connects it to the page.
 *
 * The server (innovation-engine 20261216_clubhouse_social.sql) decides who can
 * talk, which room, who hears it, names, limits and blocks. This module only:
 *   * parses commands;
 *   * cleans text the same way the server does (so what you type is what is sent);
 *   * turns messages from the server into transcript lines (rich parts:
 *     names as { text, real: true }, member text as plain strings — never markup);
 *   * remembers the delivery cursor, mutes (this tab, this visit) and, for the
 *     ⋯ menu, each message's id and receipt. Memory only: never saved.
 */
import { realPart } from './presence-story.js?v=20261220y';
import { cleanName } from './presence.js?v=20261220y';

export const SAY_MAX = 280;
export const ACTIVE_MS = 60_000; // "talking" for 60 s after a message
export const FAST_MS = 3_000; // refresh while talking with others present
export const SLOW_MS = 10_000;

// Same set as the server's private.clubhouse_social_clean.
const STRIP = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\ufff9-\ufffb\u25c7\u25cf]/g;
const SPACE = /[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;
export function cleanText(t) {
  return typeof t === 'string' ? t.replace(STRIP, '').replace(SPACE, ' ').trim() : '';
}

/**
 * Parse a command. `t` is the game's normalized lowercase text, `src` what the
 * member typed (case and punctuation kept, for SAY). Returns null when it is
 * not a social command (bare MUTE and REPORT keep their game meanings).
 */
export function parse(t, src = t) {
  let m;
  const s = String(src || '').trim();
  if ((m = s.match(/^(?:say|")\s*(.*)$/i)) && (/^say\b/i.test(s) || s.startsWith('"'))) {
    const body = s.startsWith('"') ? m[1].replace(/"$/, '') : m[1].replace(/^"(.*)"$/, '$1');
    return { cmd: 'say', text: cleanText(body) };
  }
  if ((m = t.match(/^wave(?: (?:to|at))?(?: (.+))?$/))) return { cmd: 'wave', target: m[1] ? cleanText(m[1]) : null };
  if ((m = t.match(/^(mute|unmute|block|unblock|report) (.+)$/))) return { cmd: m[1], name: cleanText(m[2]) };
  if (t === 'unblock' || t === 'blocks' || t === 'blocked') return { cmd: 'blocks' };
  if (t === 'unmute' || t === 'mutes' || t === 'muted') return { cmd: 'mutes' };
  if (['talk rules', 'talking', 'about talking', 'how talking works', 'chat rules', 'privacy'].includes(t)) return { cmd: 'rules' };
  return null;
}

// What to tell the member when the server says no. Plain text.
export const REASONS = {
  not_visible: 'Real members can only hear you while you\'re visible. Press Appear to members here in the panel first.',
  shown_elsewhere: 'Other members see you in the room of your most recent tab. Move here again (or use that tab) to talk here.',
  slow_down: 'Easy there. Give it a few seconds before the next one.',
  duplicate: 'You just said that.',
  room_busy: 'This room is very busy right now. Try again in a moment.',
  busy: 'The Clubhouse is very busy right now. Try again in a moment.',
  invalid_text: `Say something between 1 and ${SAY_MAX} characters.`,
  not_here: 'Nobody by that name is here.',
  ambiguous: 'More than one person here matches that. Use more of their name.',
  silenced: 'A moderator has paused your messages in the Clubhouse for now.',
  social_off: 'Talking in the Clubhouse is switched off right now.',
  paused: 'Presence is paused right now, so nobody can hear you.',
  profile_hidden: 'Your profile is hidden from the member directory, so you can\'t talk here.',
  profile_incomplete: 'Finish your member profile to talk here.',
  expired: 'That message is too old now (messages last a few minutes).',
  not_found: 'That message can\'t be found.',
  too_many: 'You\'ve blocked a lot of people already. Unblock someone first.',
  reports_off: 'Reporting isn\'t switched on yet.',
  network: 'That didn\'t go through. Check your connection and try again.',
};
export const reasonText = (r) => REASONS[r] || 'That didn\'t go through. Try again in a moment.';

// TALK RULES: what members are told about talking, retention and reporting
// (approved 14 Dec 2026; docs/clubhouse/social-phase1.md §6).
export const RULES = [
  'TALKING WITH REAL MEMBERS',
  'Who: signed-in members who chose to be visible, in the same room. Everyone appears under their CharlestonHacks profile name, marked ●. Characters are marked ◇ and never read what members say.',
  'Who hears you: only the members in your room right now. Anyone who walks in later doesn\'t see what was said before.',
  'How long it lasts: messages are deleted from the server after 10 minutes and are never saved with your adventure. They\'re cleared from your screen when you hide, sign out or switch accounts. Others can still read, copy or screenshot what is on their own screen.',
  'Mute: MUTE name hides someone\'s messages for this visit, in this tab. Nobody is told.',
  'Block: BLOCK name stops the two of you seeing each other\'s messages and waves anywhere in the Clubhouse until you UNBLOCK. They aren\'t told. BLOCKS lists them.',
  'Report: the ⋯ next to a message, or REPORT name. A copy of that one message goes to the CharlestonHacks moderators, who can remove it and pause someone\'s messages for a day or a week. The member isn\'t told who reported them. Reports are deleted 30 days after they\'re dealt with, and after 90 days at the latest.',
  `Limits: up to ${SAY_MAX} characters, plain text only (no links or formatting), and a few messages every few seconds. Guests can\'t talk to members.`,
  'For longer discussions, the Guestbook keeps them: GUESTBOOK.',
];

export function createSocial({ now = () => Date.now() } = {}) {
  let cursor = 0;
  let on = false;
  let serverActive = false;
  let lastTalk = -Infinity;
  const mutes = new Set(); // lowercase names, this visit only
  const known = new Map(); // id -> { name, receipt, you, kind } for the ⋯ menu (last 200)
  const lastBy = new Map(); // lowercase name -> id of their latest message

  function remember(id, info) {
    known.set(id, info);
    if (known.size > 200) known.delete(known.keys().next().value);
    if (!info.you) lastBy.set(info.name.toLowerCase(), id);
  }

  return {
    get cursor() { return cursor; },
    get on() { return on; },
    /** True while a conversation is going on in the room (for the faster refresh). */
    active: () => serverActive || now() - lastTalk < ACTIVE_MS,
    sent() { lastTalk = now(); },
    reset() { cursor = 0; on = false; serverActive = false; known.clear(); lastBy.clear(); },

    /** Take the `social` part of a sync answer. Returns { lines, removed }. */
    ingest(social) {
      if (!social || social.on !== true) { on = false; serverActive = false; return { lines: [], removed: [] }; }
      on = true;
      serverActive = social.active === true;
      if (Number.isSafeInteger(social.cursor) && social.cursor > cursor) cursor = social.cursor;
      const lines = [];
      for (const m of Array.isArray(social.messages) ? social.messages.slice(0, 30) : []) {
        if (!m || !Number.isSafeInteger(m.id) || !['say', 'wave'].includes(m.kind)) continue;
        if (m.id > cursor) cursor = m.id;
        const name = cleanName(m.name);
        if (!name) continue;
        const you = m.you === true;
        const toYou = m.to_you === true;
        const to = m.to ? cleanName(m.to) : null;
        remember(m.id, { name, receipt: typeof m.r === 'string' && /^[0-9a-f]{32}$/.test(m.r) ? m.r : null, you, kind: m.kind });
        if (!you && mutes.has(name.toLowerCase())) continue;
        if (!you) lastTalk = now();
        let parts;
        if (m.kind === 'say') {
          const text = cleanText(m.text).slice(0, SAY_MAX);
          if (!text) continue;
          parts = you ? ['You say, “', text, '”'] : [realPart(name), ' says, “', text, '”'];
        } else if (!to) {
          parts = you ? ['You wave.'] : [realPart(name), ' waves.'];
        } else {
          parts = you ? ['You wave to ', realPart(to), '.']
            : [realPart(name), toYou ? ' waves to you.' : ' waves to ', ...(toYou ? [] : [realPart(to), '.'])];
        }
        lines.push({ id: m.id, parts, you, toYou, name, kind: m.kind });
      }
      const removed = (Array.isArray(social.removed) ? social.removed : []).filter(Number.isSafeInteger);
      return { lines, removed };
    },

    message: (id) => known.get(id) || null,
    lastFrom(name) {
      const n = String(name || '').toLowerCase();
      let hit = null;
      for (const [k, id] of lastBy) if (k === n || k.startsWith(n)) { if (hit !== null && hit !== id && k !== n) return { ambiguous: true }; hit = id; if (k === n) break; }
      return hit === null ? null : { id: hit, ...known.get(hit) };
    },
    mute(name) { const n = cleanName(name).toLowerCase(); if (n) mutes.add(n); return n; },
    unmute(name) { const n = cleanName(name).toLowerCase(); return mutes.delete(n) ? n : null; },
    mutes: () => [...mutes],
    isMuted: (name) => mutes.has(String(name || '').toLowerCase()),
  };
}
