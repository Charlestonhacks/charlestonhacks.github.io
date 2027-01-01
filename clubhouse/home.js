/**
 * clubhouse/home.js
 * The Clubhouse's front page: one question, three real destinations, and a door to the adventure.
 * It is a layer in front of the adventure (the `at-home` class on <body>), not another copy of it:
 * every button opens what already exists. index.html loads this on its own, like desk-boot.js, so the
 * page works while the adventure loads, and its links still lead somewhere if the adventure fails.
 *
 * Addresses: /clubhouse/ home · #build · #explore · #account · #play the adventure.
 * Event returns (#event=…) and the supervised pilot (?coop=1) go straight to the adventure, as before.
 * Text only (textContent), never innerHTML. Reads nothing itself; app.js passes what it already has.
 */
import { upcomingEvent } from './arrival-ui.js?v=20261228h';

const RETURN_KEY = 'ch:clubhouse:return-view';
const RETURN_TTL = 15 * 60_000;
export const STARTUP_MS = 8000;
const PAGES = ['home', 'build', 'explore', 'account'];

/** Which view an address asks for. */
export function viewFor({ hash = '', search = '' } = {}) {
  const h = String(hash).replace(/^#/, '');
  if (new URLSearchParams(search).get('coop') === '1' && (!h || h === 'play')) return 'play';
  if (h === 'play' || new URLSearchParams(h).has('event')) return 'play';
  return PAGES.includes(h) ? h : 'home';
}

/** What the home screen says, from data the Clubhouse already has. */
export function homeView({ identity = {}, events = null, returning = false } = {}) {
  const member = identity.state === 'member';
  const signedIn = ['member', 'no-profile', 'disabled'].includes(identity.state);
  const event = upcomingEvent(events);
  return {
    account: identity.state === 'checking' || !identity.state ? '' : member && identity.name ? identity.name : signedIn ? 'Account' : 'Sign in',
    signedIn,
    guestbook: member ? 'Sign the guestbook' : 'Read the guestbook, or sign in to write',
    event: event ? `Next: ${event.title}, ${String(event.when).replace(/ [A-Z]{3,4}$/, '')}` : 'See dates and RSVP links',
    adventure: returning ? 'Continue the adventure' : 'Start the adventure',
  };
}

export function createHome({ doc = document, win = window, now = () => Date.now() } = {}) {
  const root = doc.getElementById('home');
  // A cached older page has no home screen: everything else runs as it did.
  if (!root) return { connect() {}, render() {}, go() {}, fail() {}, connected: () => true, playing: () => true, rememberForSignIn() {} };
  const $ = (id) => doc.getElementById(id);
  let hooks = null, failed = false, pending = null, view = null, needsKey = null;

  function rememberForSignIn() {
    try {
      if (view === 'play') win.sessionStorage.setItem(RETURN_KEY, String(now()));
      else win.sessionStorage.removeItem(RETURN_KEY);
    } catch (_) { /* sign-in still works; it returns to the home screen */ }
  }
  // Someone who signed in from the adventure comes back to it.
  function returningToPlay() {
    try {
      const at = Number(win.sessionStorage.getItem(RETURN_KEY) || NaN);
      win.sessionStorage.removeItem(RETURN_KEY);
      const q = new URLSearchParams(win.location.search);
      const age = now() - at;
      return (q.has('code') || q.has('error')) && age >= 0 && age <= RETURN_TTL;
    } catch (_) { return false; }
  }

  function show(next, focus = false) {
    if (next === view) return;
    view = next;
    doc.body.classList.toggle('at-home', view !== 'play');
    if (view === 'play') { if (focus) hooks?.entered(); return; }
    for (const page of root.querySelectorAll('[data-home-page]')) page.hidden = page.dataset.homePage !== view;
    root.scrollTop = 0;
    if (focus) root.querySelector(`[data-home-page="${view}"] h1`)?.focus({ preventScroll: true });
  }
  /** Change view and address, so Back works. */
  function go(next) {
    if (next === view) return;
    try { win.history.pushState(null, '', win.location.pathname + win.location.search + (next === 'home' ? '' : '#' + next)); } catch (_) {}
    show(next, true);
  }
  const follow = () => { if (win.location.hash !== '#desk') show(viewFor(win.location), true); };
  win.addEventListener('popstate', follow);
  win.addEventListener('hashchange', follow);

  function act(el) {
    if (el.dataset.homeCount) hooks.count(el.dataset.homeCount); // only counted for visitors who said yes (analytics.js)
    if (el.dataset.homePlay !== undefined) hooks.play(el.dataset.homePlay, el.dataset.homeRoom || '');
    else hooks[el.dataset.homeAction]?.();
  }
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-home-action], [data-home-play], [data-home-count]');
    if (!el || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (!el.dataset.homeAction && el.dataset.homePlay === undefined) { hooks?.count(el.dataset.homeCount); return; } // a page of this screen
    if (hooks) { e.preventDefault(); act(el); return; }
    // The Member Desk starts by itself (desk-boot.js), with or without the adventure.
    if (el.dataset.homeAction === 'desk') { e.preventDefault(); $('deskBtn')?.click(); return; }
    if (failed) {
      if (el.dataset.homePlay !== undefined) { e.preventDefault(); go('home'); } // where the problem is explained
      return; // otherwise the link's own address
    }
    e.preventDefault(); pending = el; // still loading: do it as soon as it can
  });

  function needs(feed) {
    const box = $('homeNeeds');
    if (!box || !feed) return;
    const key = JSON.stringify(feed);
    if (key === needsKey) return;
    needsKey = key;
    const say = (text) => { const p = doc.createElement('p'); p.textContent = text; box.replaceChildren(p); };
    if (feed.status === 'loading') return say('Loading community needs…');
    if (feed.status !== 'ok') return say('Community needs couldn\'t be reached just now. You can still browse projects.');
    if (!feed.items.length) return say('No community needs are posted right now. You can still browse projects.');
    const list = doc.createElement('ul');
    for (const n of feed.items) {
      const li = doc.createElement('li');
      const title = doc.createElement('h2'); title.textContent = n.title;
      const about = doc.createElement('p'); about.textContent = (n.organization ? n.organization + ': ' : '') + n.summary;
      const link = doc.createElement('a'); link.href = n.actionUrl; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = n.actionLabel + ' ↗';
      const sr = doc.createElement('span'); sr.className = 'sr'; sr.textContent = ` for ${n.title} (opens in a new tab)`; link.appendChild(sr);
      li.append(title, about, link); list.appendChild(li);
    }
    box.replaceChildren(list);
  }
  const text = (id, value) => { const el = $(id); if (el && el.textContent !== value) el.textContent = value; };
  function render({ identity = {}, who = '', events = null, needs: feed = null, returning = false } = {}) {
    const v = homeView({ identity, events, returning });
    const button = $('homeAccount');
    button.hidden = !v.account; text('homeAccountText', v.account);
    button.classList.toggle('signed-in', v.signedIn);
    text('homeGuestbookHint', v.guestbook); text('homeEventHint', v.event); text('homeAdventure', v.adventure);
    text('homeWho', v.signedIn ? who : 'Use your existing CharlestonHacks account.');
    text('homeAccountTitle', v.signedIn ? 'Your account' : 'Sign in');
    $('homeSignin').hidden = v.signedIn; $('homeSignout').hidden = !v.signedIn;
    needs(feed);
  }
  function fail() {
    if (hooks || failed) return;
    failed = true;
    $('homeProblem').hidden = false;
  }

  show(returningToPlay() ? 'play' : viewFor(win.location));
  return {
    go, render, fail, rememberForSignIn,
    playing: () => view === 'play',
    connected: () => !!hooks,
    /** app.js, once the adventure is running: { count, guestbook, events, newsletters, desk, signOut, play(command, room), entered }. */
    connect(h) {
      hooks = h; failed = false; $('homeProblem').hidden = true;
      if (pending) { const el = pending; pending = null; act(el); }
    },
  };
}

export const home = typeof document === 'undefined' ? null : createHome();
if (home) {
  window.addEventListener('error', (e) => {
    const t = e && e.target;
    if ((t && t.tagName === 'SCRIPT') || (typeof ErrorEvent !== 'undefined' && e instanceof ErrorEvent)) home.fail();
  }, true);
  setTimeout(() => home.fail(), STARTUP_MS);
}
