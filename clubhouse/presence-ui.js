/**
 * clubhouse/presence-ui.js
 * Connects the presence controller (presence.js) to the page: the opt-in
 * switch and "who's here" list in the side panel, head counts on the
 * building map, and the browser events that pause or end presence.
 *
 * Off by default and per account: nothing is sent until a signed-in member
 * presses the button, on this page, in this tab. Names come only from the
 * server, only for the room you're shown in, and are rendered as text.
 * The only database calls are the two presence functions below.
 */

import { createPresence, ROOMS } from './presence.js?v=20261221e';
import { readConsent, writeConsent } from './yarnwall.js?v=20261221e';
import { COOP_SYNC, COOP_CALLS } from './coop.js?v=20261221e';

// Release switch for the browser side. Set to false (one line, one deploy) to
// remove presence from the page entirely; gameplay is unaffected. The
// database switch (private.clubhouse_presence_switch) pauses it instantly
// without a deploy.
export const PRESENCE_ENABLED = true;

const SYNC = 'clubhouse_presence_sync';
const LEAVE = 'clubhouse_presence_leave';
// Clubhouse social (Phase 1). Off: presence behaves exactly as before. On: the
// sync goes through clubhouse_social_sync (same request, plus room messages),
// falling back to clubhouse_presence_sync by itself if the database doesn't
// have it, so this can ship before the migration. Pause on the server with
// ops/clubhouse_social_pause.sql (innovation-engine).
export const SOCIAL_ENABLED = true;
const SOCIAL_SYNC = 'clubhouse_social_sync';
export const SOCIAL_CALLS = ['clubhouse_social_send', 'clubhouse_social_block', 'clubhouse_social_blocks', 'clubhouse_social_unblock', 'clubhouse_social_report'];
// The Lantern Hour with others (coop.js): off unless the page passes an enabled `coop`. When on, the sync
// goes through clubhouse_coop_sync (presence + social + multiplayer in the same single request),
// stepping down to social and then presence by itself if the database doesn't have it.
const ALLOWED = new Set([SYNC, LEAVE, SOCIAL_SYNC, ...SOCIAL_CALLS, COOP_SYNC, ...COOP_CALLS]);

export function createPresenceUI({
  getRoom, // () => the game's current room id
  roomName, // (id) => display name
  identity, // () => { state, name } from real.js
  onChange = () => {},
  social = null, // { args: () => ({ p_after }), onData: (data) => void, interval: () => ms }
  coop = null, // { enabled: () => bool, args, onData, interval: () => ms | null, leave: () => Promise, drop: () => void }
  loadClient = () => import('/assets/js/supabaseClient.js?v=20261221e'),
  doc = document,
  win = window,
}) {
  const coopOn = !!(coop && coop.enabled());
  // Step out of a shared Lantern Hour whenever this tab stops being visible by choice or signs out.
  const coopLeave = () => (coopOn ? Promise.resolve(coop.leave()).catch(() => {}) : Promise.resolve());
  let client = null;
  const getClient = async () => {
    if (!client) client = (await loadClient()).supabase;
    return client;
  };
  // supabase-js returns { data, error } and never throws for HTTP errors.
  const rpc = async (fn, args) => {
    if (!ALLOWED.has(fn)) throw new Error('not a presence call');
    const sb = await getClient();
    return sb.rpc(fn, args);
  };

  const presence = createPresence({
    rpc,
    onChange: () => { render(); onChange(); },
    ...(SOCIAL_ENABLED && social && coopOn ? {
      syncFn: COOP_SYNC, fallbackFn: [SOCIAL_SYNC, SYNC],
      syncArgs: (fn) => ({ ...social.args(), ...(fn === COOP_SYNC ? coop.args() : {}) }),
      onData: (d) => { social.onData(d); coop.onData(d); },
      refreshMs: () => Math.min(social.interval(), coop.interval() || Infinity),
    } : SOCIAL_ENABLED && social ? {
      syncFn: SOCIAL_SYNC, fallbackFn: SYNC, syncArgs: social.args, onData: social.onData, refreshMs: social.interval,
    } : {}),
  });
  const $ = (id) => doc.getElementById(id);

  /*
   * Remembered, explicit consent. A member chooses "Appear to members here" or
   * "Explore privately"; only if they tick "Remember my choice in this browser" is it
   * kept (localStorage, per account, on this device only). A remembered "appear" makes
   * them visible when they come back, exactly as if they had pressed the button;
   * everything else (5-minute idle, background tabs, sign-out, account switch) still
   * hides them. The choice itself is never stored on the server.
   *
   * Scope: "Explore privately" and "Hide me" apply to every Clubhouse tab of this account in
   * this browser (a storage event tells the other tabs, which hide and say why). Appearing
   * is per tab. A private member isn't in the Clubhouse's live presence, so no other member
   * sees them there, administrators included. (Like any website, the hosting keeps routine
   * technical logs; this is about what members see, not about the infrastructure.)
   */
  let authUser = null;
  let privateNow = false; // chose "Explore privately" this visit (not remembered)
  let rememberWanted = false; // ticked "Remember", waiting for the member's choice
  const store = () => { try { return win.localStorage; } catch (_) { return null; } };
  const remembered = () => (store() && authUser ? readConsent(store(), authUser) : null);
  const remember = (choice) => { const st = store(); if (st && authUser) writeConsent(st, authUser, choice); };
  const wantsRemember = () => { const b = $('presenceRemember'); return !!(b && b.checked); };
  const HIDE_KEY = 'ch:clubhouse:presence-hide:v1';
  let notice = '';
  /** Tell this account's other tabs in this browser to hide too. */
  function hideEverywhere() {
    const st = store(); if (!st || !authUser) return;
    try { st.setItem(HIDE_KEY, JSON.stringify({ u: authUser, at: Date.now(), n: Math.random() })); } catch (_) { /* best effort */ }
  }
  win.addEventListener('storage', (e) => {
    if (e.key !== HIDE_KEY || !e.newValue || !authUser) return;
    let m = null; try { m = JSON.parse(e.newValue); } catch (_) { return; }
    if (!m || m.u !== authUser) return; // another account's choice never touches this tab
    if (m.signout) { coopLeave(); return; } // signing out in another tab: leave a shared round now, while this tab's token still works
    const was = presence.state().optedIn;
    if (was) { coopLeave(); presence.optOut(); }
    privateNow = true;
    notice = was ? 'You chose to explore privately in another tab, so this tab is hidden too.' : '';
    render();
  });
  function adopt(userId) {
    authUser = userId || null;
    privateNow = false; rememberWanted = false; notice = '';
    if (coopOn) coop.drop(authUser); // another account's round is never carried over (its lease lapses on the server)
    presence.setUser(authUser);
    const choice = remembered();
    if (choice === 'appear') presence.optIn(getRoom()); // their own remembered choice
    if (choice === 'private') privateNow = true;
    render();
  }
  async function watchAuth() {
    try {
      const sb = await getClient();
      const { data } = await sb.auth.getSession();
      adopt(data && data.session && data.session.user ? data.session.user.id : null);
      sb.auth.onAuthStateChange((_event, session) => {
        // Defer: Supabase holds its auth lock during this callback, and leaving
        // presence makes a request (same pattern as real.js and the BBS).
        const next = session && session.user ? session.user.id : null;
        setTimeout(() => { if (next !== authUser) adopt(next); else render(); }, 0);
      });
    } catch (_) { /* no sign-in: presence stays off */ }
  }

  function wireBrowser() {
    let last = 0;
    const active = () => { const t = Date.now(); if (t - last > 5000) { last = t; presence.activity(); } };
    ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((e) => doc.addEventListener(e, active, { passive: true }));
    // A background tab is temporary inactivity, not a departure: coop.js tells a shared round once (its seat is
    // held for a few minutes), then presence pauses as before. Nothing is sent while hidden after that.
    doc.addEventListener('visibilitychange', () => { if (coopOn) coop.background(doc.hidden); presence.setHidden(doc.hidden); });
    win.addEventListener('online', () => presence.setOnline(true));
    win.addEventListener('offline', () => presence.setOnline(false));
    win.addEventListener('pagehide', () => { coopLeave(); presence.pageHide(); });
    win.addEventListener('pageshow', (e) => { if (e.persisted) presence.setHidden(false); });
    presence.setHidden(doc.hidden);
    if (win.navigator && win.navigator.onLine === false) presence.setOnline(false);
    $('presenceBtn').addEventListener('click', () => {
      const s = presence.state();
      notice = '';
      if (s.optedIn && ['visible', 'starting', 'paused', 'error'].includes(s.status)) {
        coopLeave(); presence.optOut(); privateNow = true; hideEverywhere();
        if (wantsRemember()) remember('private'); else if (remembered() === 'appear') remember(null); // hiding never keeps a remembered "appear"
      } else {
        presence.optIn(getRoom()); privateNow = false;
        if (wantsRemember()) remember('appear');
      }
      render();
    });
    const priv = $('presencePrivate');
    if (priv) priv.addEventListener('click', () => { coopLeave(); notice = ''; privateNow = true; hideEverywhere(); if (wantsRemember()) remember('private'); render(); });
    const rem = $('presenceRemember');
    if (rem) rem.addEventListener('change', () => {
      rememberWanted = rem.checked;
      if (!rem.checked) { remember(null); render(); return; }
      const s = presence.state();
      if (s.optedIn) remember('appear'); else if (privateNow) remember('private');
      render();
    });
  }

  // What the panel says, for each state. Plain text only.
  function describe() {
    const s = presence.state();
    const id = identity();
    if (!PRESENCE_ENABLED || id.state !== 'member' || s.status === 'unavailable') return null;
    const here = roomName(s.shown || getRoom());
    const base = { button: 'Appear to members here', list: [], note: '' };
    switch (s.status) {
      case 'off': {
        const r = remembered();
        if (privateNow || r === 'private') return { ...base, text: notice || `You're exploring privately${r === 'private' ? ' (remembered in this browser)' : ''}. You're not in the Clubhouse's live presence.`, note: 'Other members, administrators included, don\'t see you in the rooms or the head counts. This applies to all your Clubhouse tabs in this browser until you choose to appear.' };
        return { ...base, choose: true, text: 'How would you like to explore?', note: 'Appearing shows your profile name to members in the same room (this tab), and a head count in other rooms. It turns off after 5 minutes away, when you leave, or if you switch accounts. Exploring privately keeps you out of live presence in all your tabs here.' };
      }
      case 'starting':
        return { ...base, text: 'Joining…', button: 'Hide me' };
      case 'visible': {
        const others = s.people.filter((p) => !p.you).map((p) => p.name);
        const elsewhere = s.shown && s.shown !== getRoom();
        return {
          ...base,
          button: 'Hide me',
          text: elsewhere ? `Visible as ${id.name}, shown in the ${here} (your most recent tab).` : `Visible as ${id.name} in the ${here}.`,
          list: others,
          note: others.length ? '' : 'No other members in this room right now.',
        };
      }
      case 'paused':
        return { ...base, button: 'Hide me', text: 'Paused while this tab is in the background or offline. Members stop seeing you within 90 seconds.' };
      case 'idle':
        return { ...base, text: 'Hidden after 5 minutes away. Press any key or tap to reappear.', button: 'Appear to members here' };
      case 'error':
        return { ...base, button: 'Hide me', text: 'Reconnecting…' };
      case 'refused':
        return {
          ...base,
          button: s.reason === 'clubhouse_full' ? 'Try again' : 'Appear to members here',
          text: ({
            clubhouse_full: 'The Clubhouse has reached its limit of 50 visible members. Keep playing: you\'re not visible.',
            too_many_tabs: 'You\'re already visible in 5 tabs. Close one and try again.',
            profile_hidden: 'Your profile is hidden from the member directory, so you can\'t appear here.',
            profile_incomplete: 'Finish your member profile to appear here.',
            not_member: 'Presence is for active members who are signed in.',
            paused: 'Presence is paused right now. Keep playing: you\'re not visible.',
          })[s.reason] || 'Presence isn\'t available right now. Keep playing.',
        };
      default:
        return null;
    }
  }

  function render() {
    const box = $('presence');
    if (!box) return;
    const d = describe();
    box.hidden = !d;
    if (!d) return;
    $('presenceText').textContent = d.text;
    const btn = $('presenceBtn');
    btn.textContent = d.button;
    btn.setAttribute('aria-pressed', String(['visible', 'starting', 'paused', 'error'].includes(presence.state().status)));
    const list = $('presenceHere');
    list.replaceChildren(...d.list.map((name) => { const li = doc.createElement('li'); li.textContent = name; return li; }));
    list.hidden = !d.list.length;
    $('presenceNote').textContent = d.note;
    $('presenceNote').hidden = !d.note;
    const priv = $('presencePrivate'); if (priv) priv.hidden = !d.choose;
    const r = remembered();
    const rem = $('presenceRemember'); if (rem) rem.checked = !!r || rememberWanted;
    const remText = $('presenceRememberText'); if (remText) remText.textContent = r ? `Remember my choice in this browser (${r === 'appear' ? 'appear' : 'private'})` : 'Remember my choice in this browser';
  }

  return {
    start() { if (!PRESENCE_ENABLED) return; wireBrowser(); watchAuth(); render(); },
    // Call after every game command: room changes are sent at once.
    setRoom(room) { if (ROOMS.includes(room)) presence.setRoom(room); },
    render,
    // For the game text (WHO, HOST, REAL) and the map. Members only.
    snapshot() {
      const s = presence.state();
      if (!PRESENCE_ENABLED || identity().state !== 'member' || s.status === 'unavailable') return { available: false };
      return { available: true, status: s.status, reason: s.reason, away: s.away, shown: s.shown, people: s.people, counts: s.counts };
    },
    /** True while this member explores privately (chosen now, or remembered in this browser). */
    isPrivate() { return privateNow || remembered() === 'private'; },
    beforeSignOut: async () => {
      // Signing out is a deliberate departure in every tab of this account, including one in the background.
      const st = store();
      if (coopOn && st && authUser) { try { st.setItem(HIDE_KEY, JSON.stringify({ u: authUser, at: Date.now(), n: Math.random(), signout: true })); } catch (_) { /* best effort */ } }
      await coopLeave(); return presence.beforeSignOut();
    },
    // Social calls, members only, from this visible tab. Returns { data, error }.
    async call(fn, args = {}) {
      const isCoop = coopOn && COOP_CALLS.includes(fn);
      if (!isCoop && (!SOCIAL_ENABLED || !SOCIAL_CALLS.includes(fn))) throw new Error('not a social call');
      const s = presence.state();
      // Every multiplayer call is bound to this tab's presence session (the server checks it).
      const withSession = fn === 'clubhouse_social_send' || isCoop ? { ...args, p_session: s.session } : args;
      try { return await rpc(fn, withSession); } catch (e) { return { data: null, error: e }; }
    },
    syncNow: () => presence.syncNow(),
    socialInstalled: () => presence.usingFn() === SOCIAL_SYNC || presence.usingFn() === COOP_SYNC,
    coopInstalled: () => presence.usingFn() === COOP_SYNC,
  };
}
