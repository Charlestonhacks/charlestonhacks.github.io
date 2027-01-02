/**
 * clubhouse/guestbook.js
 * The Guestbook: the CharlestonHacks BBS's general board, read and signed from the Clubhouse.
 * No DOM here (guestbook-view.js draws it), so the rules are testable under Node.
 *
 * Same messages, same table, same rules as the BBS page (/bbs.html, assets/js/bbs.js):
 *   - read:  public.bbs_messages, general board only (channel_id IS NULL), newest page first,
 *            under the existing policy (signed-in accounts). Visitors get only the newest pictures and tunes, as
 *            codes without names, from the database's clubhouse_art()
 *   - post:  insert { user_id: you, username: your active community name, text } under the
 *            existing policy (active member, your own name, 1-500 characters), exactly as bbs.js does
 * No new storage and no second copy of any message. Nothing here deletes or edits: moderation
 * stays where it is (administrators, on the BBS page). Project and direct-message channels are
 * never read or written here.
 *
 * Shown only to signed-in ACTIVE members (a stricter gate than the server's current read policy,
 * which any signed-in account passes; see docs/clubhouse/README.md, "Guestbook").
 */
import { Stale, definite } from './workshop.js?v=20261228h';

export const MAX_LENGTH = 500; // the BBS limit (policy and bbs.js)
export const PAGE = 50;
export const COOLDOWN_MS = 10_000;
const FIELDS = 'id, user_id, username, text, created_at';

const strip = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '') : '');
/** What the member typed, trimmed the way the policy counts it. */
export function cleanEntry(text) { return strip(text).replace(/\r\n?/g, '\n').trim(); }
export function checkEntry(text) {
  const t = cleanEntry(text);
  if (!t) return { ok: false, why: 'empty' };
  if (t.length > MAX_LENGTH) return { ok: false, why: 'long', over: t.length - MAX_LENGTH };
  return { ok: true, text: t };
}

/**
 * One entry as the Guestbook shows it. `verified` is false for the early BBS messages written
 * before sign-in was required: their names were typed freely and are not checked.
 */
export function shapeEntry(row, myUserId = null) {
  if (!row || !Number.isFinite(Number(row.id)) || typeof row.text !== 'string') return null;
  const at = Date.parse(row.created_at || '');
  return {
    id: Number(row.id),
    ts: String(row.created_at || ''), // the database's own timestamp (microseconds): the pagination cursor
    name: strip(row.username).replace(/\s+/g, ' ').trim().slice(0, 60) || 'Guest',
    text: strip(row.text).slice(0, MAX_LENGTH * 2),
    at: Number.isFinite(at) ? at : null,
    verified: !!row.user_id,
    mine: !!row.user_id && !!myUserId && row.user_id === myUserId,
  };
}

/** The Guestbook's total order: created_at, then id (two entries can share a timestamp). */
export function compare(a, b) { return (a.at || 0) - (b.at || 0) || (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0) || a.id - b.id; }
/** Merges entries by id, in order. */
export function merge(list, more) {
  const byId = new Map(list.map((e) => [e.id, e]));
  more.forEach((e) => { if (e) byId.set(e.id, e); });
  return [...byId.values()].sort(compare);
}
/** PostgREST filters for "strictly before" / "strictly after" a (timestamp, id) cursor. */
const q = (ts) => `"${String(ts).replace(/"/g, '')}"`;
export const before = (e) => `created_at.lt.${q(e.ts)},and(created_at.eq.${q(e.ts)},id.lt.${e.id})`;
export const after = (e) => `created_at.gt.${q(e.ts)},and(created_at.eq.${q(e.ts)},id.gt.${e.id})`;
export const from = (e) => `created_at.gt.${q(e.ts)},and(created_at.eq.${q(e.ts)},id.gte.${e.id})`;

/**
 * Commands. `t` is the engine's normalized text, `src` what was typed. null = not ours.
 * "sign in" / "sign out" are the account's, never the Guestbook's.
 */
export function parse(t, src = t, { pending = false } = {}) {
  const raw = String(src || '').trim();
  let m;
  if (/^sign (in|out)\b/.test(t) || /^sign ?in$/.test(t)) return null;
  if (pending && /^(post it|post|confirm|yes|y)$/.test(t)) return { cmd: 'confirm' };
  if (pending && /^(cancel|no|n|never mind)$/.test(t)) return { cmd: 'cancel' };
  if (t === 'post it') return { cmd: 'confirm' }; // nothing waiting: says so
  if (/^(guestbook|read guestbook|open guestbook|read book|open book|examine guestbook|x guestbook|look at guestbook|guest book|messages|message board)$/.test(t)) return { cmd: 'open' };
  if (/^(old pages|read old pages|margin|read margin|old guestbook|characters' pages|character pages)$/.test(t)) return { cmd: 'old' };
  if ((m = raw.match(/^\s*doodle\s*:?\s+([\s\S]+)$/i))) return { cmd: 'doodle', text: m[1] };
  if (/^(sign guestbook|sign book|sign|write in guestbook|write)$/.test(t)) return { cmd: 'compose' };
  if ((m = raw.match(/^\s*(?:sign\s+(?:the\s+)?(?:guestbook|book)|write(?:\s+in\s+(?:the\s+)?guestbook)?|post|guestbook)\s*:?\s+([\s\S]+)$/i))) return { cmd: 'post', text: m[1] };
  if ((m = raw.match(/^\s*sign\s*:?\s+(?!(?:in|out|up|on|off)\b)([\s\S]+)$/i))) return { cmd: 'post', text: m[1] };
  return null;
}

/** Why a note wasn't posted, in plain words. Never claims more than is known. */
export function postProblem(r) {
  return ({
    empty: 'Write something first.',
    long: `That's ${r.over || 'a few'} characters over the ${MAX_LENGTH}-character limit.`,
    slow_down: 'Give it a few seconds before signing again.',
    busy: 'Still signing the last one.',
    signin: 'Sign in with an active member account to sign the Guestbook.',
    account: 'You\'ve switched accounts since this was written, so nothing was posted.',
    duplicate: 'You just signed that. It\'s already in the Guestbook.',
    unreachable: 'The Guestbook couldn\'t be reached to check first, so nothing was posted. Your words are still in the box.',
    refused: `The BBS didn't accept it: ${r.message || 'try again'}. Nothing was posted.`,
    unknown: 'The connection dropped before the Guestbook answered, so it may or may not have been posted. Refresh in a moment to check before signing again.',
  })[r.why] || 'Not signed. Try again in a moment.';
}

export function createGuestbookData({ getClient, now = () => Date.now() }) {
  let gen = 0;
  let writing = false;
  let lastPost = 0;
  const fence = (g) => { if (g !== gen) throw new Stale(); };

  /** You, checked against the session every time: { userId, name } for an active member, else null. */
  async function me(g = gen) {
    const c = await getClient();
    const { data } = await c.auth.getSession();
    fence(g);
    const user = data && data.session && data.session.user;
    if (!user) return null;
    const r = await c.from('community').select('name, is_disabled').eq('user_id', user.id).maybeSingle();
    fence(g);
    if (r.error) throw r.error;
    if (!r.data || r.data.is_disabled || typeof r.data.name !== 'string' || !r.data.name) return null;
    return { userId: user.id, name: r.data.name };
  }

  /** What anyone may see: the newest pictures and tunes, as bare codes without names (the database's clubhouse_art). Newest first. */
  async function art() {
    const c = await getClient();
    const r = await c.rpc('clubhouse_art');
    if (r.error) throw r.error;
    return (Array.isArray(r.data) ? r.data : []).filter((p) => p && /^(paint|tune)$/.test(p.kind) && /^[\w-]+$/.test(p.code)).map((p) => ({ id: `${p.kind} ${p.code}`, text: `https://charlestonhacks.com/clubhouse/#${p.kind}=${p.code}`, name: 'A member', mine: false }));
  }

  async function page(build) {
    const g = gen;
    const who = await me(g);
    if (!who) return null;
    const c = await getClient();
    const r = await build(c.from('bbs_messages').select(FIELDS).is('channel_id', null));
    fence(g);
    if (r.error) throw r.error;
    return { who, entries: (r.data || []).map((row) => shapeEntry(row, who.userId)).filter(Boolean) };
  }
  const desc = (qq) => qq.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(PAGE);
  const asc = (qq) => qq.order('created_at', { ascending: true }).order('id', { ascending: true }).limit(PAGE);
  /** The newest page, oldest first. */
  const latest = () => page(desc).then((p) => p && { ...p, entries: p.entries.reverse(), more: p.entries.length === PAGE });
  /** The page strictly before an entry (by time, then id), oldest first. */
  const older = (oldest) => page((qq) => desc(qq.or(before(oldest))))
    .then((p) => p && { ...p, entries: p.entries.reverse(), more: p.entries.length === PAGE });
  /**
   * Everything from an entry (inclusive) to now, read again in full: what Refresh shows.
   * Entries a moderator removed are simply absent, new ones are included, nothing is skipped
   * at a shared timestamp. Pages through until done (the window is what was already loaded, plus new).
   */
  async function span(oldest) {
    let cursor = null; let who = null; let all = [];
    for (let i = 0; i < 40; i += 1) {
      const p = await page((qq) => asc(qq.or(cursor ? after(cursor) : from(oldest))));
      if (!p) return null;
      who = p.who; all = all.concat(p.entries);
      if (p.entries.length < PAGE) return { who, entries: all, complete: true };
      cursor = p.entries[p.entries.length - 1];
    }
    return { who, entries: all, complete: false };
  }

  /** Signs the Guestbook as the account that was asked, once, with an unclear outcome checked first. */
  async function post(text, owner) {
    const ck = checkEntry(text);
    if (!ck.ok) return { ok: false, why: ck.why };
    if (writing) return { ok: false, why: 'busy' };
    if (now() - lastPost < COOLDOWN_MS) return { ok: false, why: 'slow_down' };
    writing = true;
    const g = gen;
    const started = now();
    try {
      const who = await me(g);
      if (!who) return { ok: false, why: 'signin' };
      if (!owner || owner.userId !== who.userId || owner.name !== who.name) return { ok: false, why: 'account' };
      const c = await getClient();
      // The same words from you in the last two minutes: already there (a double press, or a lost answer that landed).
      const dupe = await c.from('bbs_messages').select(FIELDS).is('channel_id', null).eq('user_id', who.userId).eq('text', ck.text)
        .gte('created_at', new Date(started - 120_000).toISOString()).limit(1);
      fence(g);
      if (dupe.error) return { ok: false, why: 'unreachable' };
      if ((dupe.data || []).length) return { ok: false, why: 'duplicate', entry: shapeEntry(dupe.data[0], who.userId) };
      let res;
      try { res = await c.from('bbs_messages').insert({ user_id: who.userId, username: who.name, text: ck.text }).select(FIELDS).single(); } catch (e) { res = { error: e }; }
      fence(g);
      if (!res.error) { lastPost = now(); return { ok: true, entry: shapeEntry(res.data, who.userId) }; }
      if (definite(res.error)) return { ok: false, why: 'refused', message: res.error.message };
      // No clear answer: look before claiming anything.
      let found = null;
      try {
        const r = await c.from('bbs_messages').select(FIELDS).is('channel_id', null).eq('user_id', who.userId).eq('text', ck.text)
          .gte('created_at', new Date(started - 120_000).toISOString()).limit(1);
        found = r.error ? null : (r.data || [])[0] || false;
      } catch (_) { found = null; }
      fence(g);
      if (found) { lastPost = now(); return { ok: true, reconciled: true, entry: shapeEntry(found, who.userId) }; }
      // Not found yet is not "not sent": the write may still land. Say we don't know, and the two-minute
      // duplicate check stops a hasty second copy if it did.
      lastPost = now();
      return { ok: false, why: 'unknown' };
    } finally { writing = false; }
  }

  return { me, art, latest, older, span, post, busy: () => writing, reset: () => { gen += 1; } };
}
