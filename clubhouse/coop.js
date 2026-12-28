/**
 * clubhouse/coop.js
 * The Lantern Hour with other members (multiplayer). DOM-free; app.js wires it to the page and
 * presence-ui.js carries its sync. Off by default; the page can opt in with ?coop=1.
 * The server has its own switch and still decides who may participate.
 *
 * The server (innovation-engine 20261217_clubhouse_coop.sql) keeps who is in a round and one
 * ordered log of fixed actions; it decides who may join, act or read, and when a round is
 * complete. This module only:
 *   * turns what you type into one of the fixed actions (canonical thing ids, seat ids, corners);
 *   * replays the log through the same rules as everyone else (lantern.js) and prints the lines
 *     meant for everyone or for your seat;
 *   * answers LOOK, EXAMINE, PANEL and HELP locally (they change nothing for anyone else);
 *   * retries an action once with the same id if the network drops (the server records it once);
 *   * says once, when this tab goes into the background, that you've stepped away for a moment
 *     (clubhouse_coop_away). A server with the away grace (innovation-engine 20261222_clubhouse_coop_away.sql)
 *     then holds your seat for a few minutes instead of stepping you out when your presence lapses.
 *     Nothing is sent while the tab is hidden after that: no background polling. Deliberate departures
 *     (QUIT, Hide me, sign-out, closing the tab) still leave at once.
 * Nothing here is saved. Members' names are plain text with the ● mark, cleared with the other
 * real-member lines when you hide, sign out or switch accounts. Postcards carry no names.
 */
import { RULES_VERSION, CORNERS, CORNER_NAMES, findThing, parse, apply, act, freshRoom, mulberry32 } from './lantern.js?v=20261228g';
import { cleanName } from './presence.js?v=20261228g';
import { REAL_MARK } from './presence-story.js?v=20261228g';

/** Ordinary Clubhouse visits stay solo; ?coop=1 opts this page into multiplayer. */
export const COOP_ENABLED = false;
export const COOP_SYNC = 'clubhouse_coop_sync';
export const COOP_CALLS = Object.freeze(['clubhouse_coop_invite', 'clubhouse_coop_accept', 'clubhouse_coop_start', 'clubhouse_coop_act', 'clubhouse_coop_leave', 'clubhouse_coop_away']);
/** How long a seat is held while its tab is in the background (the server decides; this is only for the words). */
export const AWAY_GRACE_MIN = 5;
/** A tab hidden at least this long says "welcome back" when it returns (a quick tab switch says nothing). */
export const AWAY_NOTICE_MS = 20_000;
export const DECLINED_KEY = 'ch:clubhouse:coop-declined';
export const ROUND_MS = 3_000; // refresh while holding a lantern in a shared round

export const REASONS = {
  paused: 'The Lantern Hour with others is switched off right now. The Lantern Hour on your own is always open: LANTERN HOUR.',
  silenced: 'A moderator has paused your participation with other members for now. The Lantern Hour on your own is still open: LANTERN HOUR.',
  not_here: 'Other members can only find you while you\'re visible in this room. Press Appear to members here in the panel first.',
  not_visible: 'Other members can only find you while you\'re visible in this room. Press Appear to members here in the panel first.',
  profile_hidden: 'Your profile is hidden from the member directory, so you can\'t join others here.',
  profile_incomplete: 'Finish your member profile to join others here.',
  too_soon: 'You lit a lantern for others a few minutes ago. Give it a little while before asking again.',
  round_here: 'Someone in this room has already lit a lantern. JOIN LANTERN to go in.',
  already_in_round: 'You\'re already holding a lantern in a shared Back Room (perhaps in another tab).',
  unavailable: 'That Lantern Hour isn\'t available any more.',
  full: 'All four lanterns are taken.',
  refresh: 'The Clubhouse has been updated since you opened this page. Reload it to join.',
  need_two: 'It takes at least two lanterns. Wait for someone to join, or QUIT and try the Lantern Hour on your own.',
  forming: 'The lanterns aren\'t lit yet. Say START once someone has joined.',
  done: 'The Back Room is open now.',
  ended: 'That Lantern Hour has ended.',
  not_member: 'You aren\'t holding a lantern in that room any more.',
  slow_down: 'Easy there. Give it a second.',
  client_id_conflict: 'That didn\'t go through. Try again.',
  network: 'That didn\'t go through. Check your connection and try again.',
  not_installed: 'The Lantern Hour with others isn\'t available yet. The Lantern Hour on your own is always open: LANTERN HOUR.',
  not_available: 'The Lantern Hour with others is for signed-in members who are visible in this room, when it\'s switched on. The Lantern Hour on your own is always open: LANTERN HOUR.',
};
export const reasonText = (r) => REASONS[r] || 'That didn\'t go through. Try again in a moment.';

const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** A member's name as the rules show it: cleaned (no markup characters) and marked ● as real. */
export const memberName = (n) => { const c = cleanName(n); return c ? c + REAL_MARK : 'Someone' + REAL_MARK; };

/**
 * One typed action as the server accepts it: { verb, arg } with canonical ids, or null when the
 * words don't name anything (the rules then explain, locally).
 */
export function canonical(s, me, a) {
  if (!a) return null;
  switch (a.verb) {
    case 'show': case 'use': case 'take': case 'power': case 'unplug': {
      const id = findThing(a.what);
      return id ? { verb: a.verb, arg: { what: id } } : null;
    }
    case 'give': {
      const id = findThing(a.what);
      const w = norm(a.to);
      const ppl = s.seats.filter((p) => p.present && p.id !== me);
      const to = ppl.find((p) => norm(p.name) === w) || (w ? ppl.filter((p) => norm(p.name).startsWith(w)) : []).reduce((hit, p, i, all) => (all.length === 1 ? p : hit), null);
      return id && to ? { verb: 'give', arg: { what: id, to: to.id } } : null;
    }
    case 'move': {
      const c = CORNERS.find((x) => x === a.corner || CORNER_NAMES[x].includes(String(a.corner || '')));
      return c ? { verb: 'move', arg: { corner: c } } : null;
    }
    case 'signal': return { verb: 'signal', arg: { what: a.what } };
    case 'ready': case 'unready': return { verb: a.verb, arg: {} };
    default: return null;
  }
}

const uuid = () => (globalThis.crypto && globalThis.crypto.randomUUID ? globalThis.crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)));

export function createCoop({
  enabled = COOP_ENABLED,
  call, // (fn, args) => Promise<{ data, error }>, with this tab's p_session added (presence-ui)
  syncNow = () => {},
  room = () => 'lounge', // the room this tab is in (invitations are for one room)
  print = () => {}, // (text, cls) => void
  newId = uuid,
  wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
  session = (() => { try { return globalThis.sessionStorage || null; } catch (_) { return null; } })(), // NOT NOW lasts for this visit
} = {}) {
  let on = false; // the server says multiplayer is available to this member
  let reason = null;
  let invite = null; // { round, host, status, lanterns } from the server
  // Invitations declined in this tab, kept for the rest of the visit (sessionStorage: this tab only, gone when it
  // closes, never sent anywhere). Only round ids, at most 20.
  let generation = 0;
  let declinedKey = DECLINED_KEY;
  const readDeclined = () => new Set((() => { try { const v = JSON.parse((session && session.getItem(declinedKey)) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.length <= 64).slice(-20) : []; } catch (_) { return []; } })());
  let declined = readDeclined();
  const keepDeclined = () => { try { if (session) session.setItem(declinedKey, JSON.stringify([...declined].slice(-20))); } catch (_) { /* best effort */ } };
  let hiddenAt = null; // when this tab went into the background while holding a lantern
  let returning = false; // back from the background: say what happened on the next answer
  const announced = new Set();
  let r = null; // the round this tab holds a seat in
  const real = 'has-real';
  const say = (text, cls = 'amb') => print(text, `${cls} ${real}`.trim());

  function newRound(id, seat) {
    return { id, seat, me: `s${seat}`, status: 'forming', seq: 0, rosterVer: null, roster: [], seed: null, s: null, leaving: false, ended: false };
  }

  function end(msg) {
    if (!r) return;
    const was = r; r = null;
    if (msg && !was.leaving) say(msg);
  }

  /** The round part of a sync or act answer. */
  function ingest(view) {
    if (!r || !view || view.id !== r.id) return;
    if (view.state !== 'member') {
      const wasAway = returning; returning = false;
      end(r.status === 'done' ? 'The Back Room has closed up for the evening. (Back in the Clubhouse.)'
        : wasAway ? `Your lantern went out while this tab was in the background (seats are held for about ${AWAY_GRACE_MIN} minutes). The others carried on. (Back in the Clubhouse.)`
          : 'You\'re no longer holding a lantern in the shared Back Room. (Back in the Clubhouse.)');
      return;
    }
    if (returning) { returning = false; say('Welcome back. Your lantern stayed lit while you were away.', 'amb'); }
    if (view.rules !== RULES_VERSION) { const id = r.id; r.leaving = true; end(); say(reasonText('refresh')); call('clubhouse_coop_leave', { p_round: id }); return; }
    const before = r.status;
    if (['forming', 'open', 'done'].includes(view.status)) r.status = view.status;
    if (Number.isSafeInteger(view.roster_ver)) {
      if (Array.isArray(view.roster)) {
        const was = new Map(r.roster.map((p) => [p.seat, p]));
        r.roster = view.roster.filter((p) => p && Number.isInteger(p.seat)).map((p) => ({ seat: p.seat, name: memberName(p.name), you: p.you === true, away: p.away === true }));
        // Someone's tab went into the background, or came back (a server with the away grace says so).
        for (const p of r.roster) {
          const o = was.get(p.seat);
          if (p.you || !o || o.name !== p.name) continue;
          if (p.away && !o.away) say(`${p.name} has stepped away for a moment. Their lantern stays lit for a few minutes; you can carry on or WAIT.`, 'amb');
          if (!p.away && o.away) say(`${p.name} is back.`, 'amb');
        }
      }
      r.rosterVer = view.roster_ver;
    }
    if (Number.isSafeInteger(view.seed) && r.seed === null) { r.seed = view.seed; r.s = freshRoom([], mulberry32(view.seed)); }
    if (r.s && Array.isArray(view.actions)) {
      for (const a of view.actions) {
        if (!Array.isArray(a) || !Number.isSafeInteger(a[0]) || a[0] !== r.seq + 1) continue; // dense, in order, once
        const [seq, n, verb, raw] = a;
        const arg = verb === 'join' ? { name: memberName(raw && raw.name) } : (raw && typeof raw === 'object' ? raw : {});
        const lines = apply(r.s, n, verb, arg);
        r.seq = seq;
        for (const l of lines) if (l.to === 'all' || l.to === r.me) say(l.text, l.cls || '');
      }
      if (view.more === true) syncNow();
    }
    if (before === 'forming' && r.status === 'open') say('The lanterns are lit. Type LOOK to see your corner, HELP for what you can do.', 'amb');
  }

  async function rpc(fn, args) {
    let res;
    try { res = await call(fn, args); } catch (e) { res = { error: e }; }
    if (res && res.error) {
      const e = res.error;
      const refused = e.code === '42501' || e.status === 401 || e.status === 403;
      if (e.code === 'PGRST202' || e.status === 404) return { ok: false, reason: 'not_installed' }; // the database doesn't have it yet
      return { ok: false, reason: refused ? 'not_visible' : e.code === '22023' || e.status === 400 ? 'invalid' : 'network', network: !refused && e.code !== '22023' && e.status !== 400 };
    }
    return (res && res.data) || { ok: false };
  }

  async function send(verb, arg) {
    if (!r || r.status !== 'open') return;
    const round = r; const id = r.id; const clientId = newId();
    const args = { p_round: id, p_client: clientId, p_verb: verb, p_arg: arg, p_seq: r.seq };
    let res = await rpc('clubhouse_coop_act', args);
    if (!res.ok && res.network) { await wait(1000); if (r === round) res = await rpc('clubhouse_coop_act', { ...args, p_seq: r.seq }); }
    if (r !== round) return;
    if (res.ok) { ingest(res.round); syncNow(); return; }
    if (res.reason === 'not_member' || res.reason === 'silenced' || res.reason === 'paused') { end(reasonText(res.reason)); syncNow(); return; }
    if (res.reason === 'done') { syncNow(); return; }
    say(reasonText(res.reason));
  }

  const api = {
    enabled: () => !!enabled,
    /** Multiplayer can be offered here: enabled, and the server says this member may take part. */
    available: () => !!enabled && on,
    reason: () => reason,
    inRound: () => !!r,
    phase: () => (r ? r.status : null),
    roster: () => (r ? r.roster.map((p) => ({ ...p })) : []),
    invitation: () => (invite && !declined.has(invite.round) && !r ? { ...invite } : null),

    /** For presence-ui: extra sync arguments, answers, and the refresh interval while in a round. */
    args: () => (r ? { p_round: r.id, p_seq: r.seq, p_roster: r.rosterVer } : {}),
    interval: () => (r ? ROUND_MS : null),
    onData(data) {
      if (!enabled) return;
      const c = data && data.coop;
      if (!c || typeof c !== 'object') { on = false; reason = null; invite = null; return; }
      on = c.on === true; reason = typeof c.reason === 'string' ? c.reason : null;
      const inv = c.invite && typeof c.invite === 'object' && typeof c.invite.round === 'string' ? c.invite : null;
      invite = inv ? { round: inv.round, host: memberName(inv.host), status: inv.status === 'open' ? 'open' : 'forming', lanterns: Math.max(1, Math.min(4, Number(inv.lanterns) || 1)) } : null;
      if (r) ingest(c.round);
      if (!r && on && invite && !declined.has(invite.round) && !announced.has(invite.round)) {
        announced.add(invite.round);
        say(`${invite.host} has lit a lantern behind the lounge bookshelf and is looking for company for the Lantern Hour (${invite.lanterns} of 4 lanterns${invite.status === 'open' ? ', already under way' : ''}). It\'s optional. [[JOIN LANTERN|join lantern]] · [[NOT NOW|not now lantern]]`);
      }
    },

    /** LANTERN HOUR WITH OTHERS: light a lantern here and wait for company. Resolves true when seated. */
    async invite() {
      if (!enabled) return false;
      if (r) { say(reasonText('already_in_round')); return false; }
      if (!on) { say(reasonText(reason || 'not_available')); return false; } // nothing is sent until the server says it's on for you
      const at = generation;
      const res = await rpc('clubhouse_coop_invite', { p_room: room(), p_rules: RULES_VERSION });
      if (at !== generation || r || !on) return false;
      if (!res.ok) { say(reasonText(res.reason)); return false; }
      r = newRound(res.round, res.seat);
      say('You light a lantern by the bookshelf and wait. Anyone visible here can see you\'re looking for company, and may JOIN. When someone does, say START. QUIT blows out your lantern; nobody is told why.');
      syncNow();
      return true;
    },
    /** JOIN LANTERN: accept the invitation in this room. Resolves true when seated. */
    async accept() {
      if (!enabled) return false;
      if (r) { say(reasonText('already_in_round')); return false; }
      if (!on) { say(reasonText(reason || 'not_available')); return false; }
      const inv = invite && !declined.has(invite.round) ? invite : null;
      if (!inv) { say('Nobody here is looking for company for the Lantern Hour right now. LANTERN HOUR WITH OTHERS lights a lantern so others can join you.'); return false; }
      const at = generation;
      const res = await rpc('clubhouse_coop_accept', { p_round: inv.round, p_rules: RULES_VERSION });
      if (at !== generation || r || !on) return false;
      if (!res.ok) { say(reasonText(res.reason)); return false; }
      r = newRound(res.round, res.seat);
      say(inv.status === 'open' ? 'You take a lantern from the hook and slip into the Back Room.' : `You take a lantern from the hook. ${inv.host} smiles. When you're both ready to begin, either of you can say START.`);
      syncNow();
      return true;
    },
    /** NOT NOW: this tab won't mention that invitation again during this visit, reloads included. Nobody is told. */
    decline() { if (invite) { declined.add(invite.round); keepDeclined(); } say('No problem. Nobody is told; that invitation stays quiet in this tab for the rest of your visit.'); },
    /**
     * The tab went into the background (true) or came back (false). Going away while holding a lantern sends
     * one clubhouse_coop_away, so a server with the away grace holds the seat; nothing more is sent until the
     * tab is back. A server without it simply doesn't have the function (ignored): the seat lapses as before.
     */
    background(hidden) {
      if (!enabled || !r) { hiddenAt = null; return; }
      if (hidden) {
        if (hiddenAt !== null) return;
        hiddenAt = now();
        if (['forming', 'open', 'done'].includes(r.status)) rpc('clubhouse_coop_away', { p_round: r.id });
        return;
      }
      if (hiddenAt !== null && now() - hiddenAt >= AWAY_NOTICE_MS) returning = true;
      hiddenAt = null;
    },
    async start() {
      if (!r) return false;
      const round = r;
      const res = await rpc('clubhouse_coop_start', { p_round: round.id });
      if (r !== round) return false;
      if (!res.ok) { if (res.reason === 'not_member') end(reasonText('not_member')); else say(reasonText(res.reason)); return false; }
      syncNow();
      return true;
    },
    /** Step out (QUIT, hiding, signing out). Safe to repeat. */
    async leave() {
      generation++; hiddenAt = null; returning = false;
      if (!r) return;
      const id = r.id; r.leaving = true; r = null;
      await rpc('clubhouse_coop_leave', { p_round: id });
    },
    /** Forget the round in this tab without asking the server (account switch: the old lease lapses). */
    drop(owner) {
      generation++;
      r = null; on = false; reason = null; invite = null; announced.clear(); hiddenAt = null; returning = false;
      declinedKey = owner ? DECLINED_KEY + ':' + owner : DECLINED_KEY;
      declined = readDeclined();
    },

    /** Typed input while holding a lantern. Returns { end: 'left' | 'postcard' | null, result? }. */
    input(text) {
      if (!r) return { end: 'left' };
      const a = parse(text);
      if (a && a.verb === 'leave') {
        say(r.status === 'done' ? 'You step back out into the lounge. The Back Room stays as you all made it.' : 'You hang your lantern on its hook and step back out. The others carry on.');
        api.leave(); return { end: 'left' };
      }
      if (r.status === 'forming') {
        if (a && a.verb === 'ready') { api.start(); return { end: null }; }
        if (/^(start|begin|light (?:the )?lanterns|go)$/i.test(String(text).trim())) { api.start(); return { end: null }; }
        const n = r.roster.length;
        say(n > 1 ? `${r.roster.filter((p) => !p.you).map((p) => p.name).join(' and ')} ${n > 2 ? 'are' : 'is'} here with you. Say START to light the lanterns, or QUIT.` : 'Waiting for company. Anyone visible in this room can JOIN. QUIT blows out your lantern.');
        return { end: null };
      }
      if (!r.s) { say('One moment: the lanterns are being lit.'); return { end: null }; }
      if (a && a.verb === 'postcard') {
        if (!r.s.done) return { end: null };
        return { end: 'postcard', result: { name: r.s.result.name } };
      }
      if (r.status === 'done' || r.s.done) { say(r.s.result ? `The Back Room is ${r.s.result.name}. [[KEEP A POSTCARD|keep postcard]] or [[QUIT|quit]].` : 'The Back Room is quiet now. QUIT to step out.'); return { end: null }; }
      if (!a) { say('Try LOOK, EXAMINE, SHOW, TRY, TAKE, GIVE … TO name, MOVE TO a corner, PANEL, a signal, READY or QUIT.'); return { end: null }; }
      if (a.verb === 'help') {
        say('LOOK · EXAMINE thing · SHOW thing (to everyone) · TRY thing · TAKE / GIVE thing TO name · MOVE TO stage, kitchenette, workbench or window · PANEL, POWER / UNPLUG thing · signals: OOH, TRY IT, WAIT, NOT SURE, YOUR CALL, HA · READY / NOT READY · QUIT. There\'s no chat in here, just signals; nobody is scored.');
        say('Everyone sees a different part of the room. Your PANEL lists only the things you\'ve seen, so it may differ from the others\'. SHOW a thing to put it on everyone\'s panel. To decide together, SHOW what you\'d choose, then YOUR CALL hands the choice over, TRY IT agrees, WAIT or NOT SURE holds off.', 'amb');
        return { end: null };
      }
      if (a.verb === 'ask') { say('In a shared room, people answer for themselves. Try a signal: [[YOUR CALL|your call]] · [[TRY IT|try it]] · [[WAIT|wait]].'); return { end: null }; }
      const c = canonical(r.s, r.me, a);
      if (!c) {
        // Looking, examining and the panel change nothing for anyone else: answered here, on a copy.
        const copy = JSON.parse(JSON.stringify(r.s));
        for (const l of act(copy, r.me, a.verb, a)) if (l.to === r.me || (l.to === 'all' && ['look', 'examine', 'panel'].includes(a.verb))) say(l.text, l.cls || '');
        return { end: null };
      }
      send(c.verb, c.arg);
      return { end: null };
    },
  };
  return api;
}
