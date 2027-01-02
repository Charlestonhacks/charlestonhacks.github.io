/**
 * clubhouse/home.js
 * The Clubhouse is one screen, the Lounge, with two things to make (Paint, Make a tune) and an account page.
 * This file moves between them; rooms.js fills them in. It is a layer in front of the text adventure (the
 * `at-home` class on <body>). index.html loads it on its own, so the page works while the rest loads.
 *
 * Addresses: /clubhouse/ the Lounge · #paint #tune (=<code> for a piece someone sent) · #account ·
 * #play the text adventure, which also takes event returns (#event=…) and the supervised pilot (?coop=1).
 * Addresses of rooms that used to be here open the Lounge.
 */

const RETURN_KEY = 'ch:clubhouse:return-view';
const RETURN_TTL = 15 * 60_000;
export const STARTUP_MS = 8000;
const PAGES = ['home', 'paint', 'tune', 'account'];

/** Which view an address asks for. */
export function viewFor({ hash = '', search = '' } = {}) {
  const h = String(hash).replace(/^#/, '');
  if (new URLSearchParams(search).get('coop') === '1' && (!h || h === 'play')) return 'play';
  const sent = /^(paint|tune)=/.exec(h); // a picture or a tune someone passed on (making.js)
  if (sent) return sent[1];
  if (h === 'play' || new URLSearchParams(h).has('event')) return 'play';
  return PAGES.includes(h) ? h : h === 'settings' ? 'account' : 'home';
}

/** What the home screen says, from data the Clubhouse already has. */
export function homeView({ identity = {} } = {}) {
  const member = identity.state === 'member';
  const signedIn = ['member', 'no-profile', 'disabled'].includes(identity.state);
  return {
    account: identity.state === 'checking' || !identity.state ? '' : member && identity.name ? identity.name : signedIn ? 'Account' : 'Sign in',
    signedIn,
  };
}

export function createHome({ doc = document, win = window, now = () => Date.now() } = {}) {
  const root = doc.getElementById('home');
  // A cached older page has no home screen: everything else runs as it did.
  if (!root) return { connect() {}, render() {}, go() {}, fail() {}, connected: () => true, playing: () => true, rememberForSignIn() {} };
  const $ = (id) => doc.getElementById(id);
  let hooks = null, failed = false, pending = null, view = null, before = 'home';

  function rememberForSignIn() {
    try {
      win.sessionStorage.setItem(RETURN_KEY, `${now()} ${view === 'account' ? before : view}`);
    } catch (_) { /* sign-in still works; it returns to the Lounge */ }
  }
  // Someone who signed in from a room, or from the adventure, comes back to it.
  function returningTo() {
    try {
      const [at, from] = (win.sessionStorage.getItem(RETURN_KEY) || '').split(' ');
      win.sessionStorage.removeItem(RETURN_KEY);
      const q = new URLSearchParams(win.location.search);
      const age = now() - Number(at || NaN);
      return (q.has('code') || q.has('error')) && age >= 0 && age <= RETURN_TTL && (from === 'play' || PAGES.includes(from)) ? from : null;
    } catch (_) { return null; }
  }

  function show(next, focus = false) {
    if (next === view) return;
    if (view && view !== 'account') before = view;
    view = next;
    hooks?.room(view);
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
  const follow = () => show(viewFor(win.location), true);
  win.addEventListener('popstate', follow);
  win.addEventListener('hashchange', follow);

  function act(el) {
    if (el.dataset.homeCount) hooks.count(el.dataset.homeCount); // only counted for visitors who said yes (analytics.js)
    hooks[el.dataset.homeAction]?.();
  }
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-home-action], [data-home-count]');
    if (!el || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (!el.dataset.homeAction) { hooks?.count(el.dataset.homeCount); return; } // a page of this screen
    if (hooks) { e.preventDefault(); act(el); return; }
    if (failed) return; // the link's own address
    e.preventDefault(); pending = el; // still loading: do it as soon as it can
  });

  const text = (id, value) => { const el = $(id); if (el && el.textContent !== value) el.textContent = value; };
  function render({ identity = {}, who = '' } = {}) {
    const v = homeView({ identity });
    const button = $('homeAccount');
    button.hidden = !v.account; text('homeAccountText', v.account);
    button.classList.toggle('signed-in', v.signedIn);
    text('homeWho', v.signedIn ? who : 'Use your existing CharlestonHacks account.');
    text('homeAccountTitle', v.signedIn ? 'Your account' : 'Sign in');
    $('homeSignin').hidden = v.signedIn; $('homeSignout').hidden = !v.signedIn;
  }
  function fail() {
    if (hooks || failed) return;
    failed = true;
    $('homeProblem').hidden = false;
    for (const n of root.querySelectorAll('[data-room-failed]')) n.hidden = false;
    for (const n of root.querySelectorAll('[data-room-live]')) n.hidden = true;
  }

  show(returningTo() || viewFor(win.location));
  return {
    go, render, fail, rememberForSignIn,
    playing: () => view === 'play',
    connected: () => !!hooks,
    /** app.js, once the adventure is running: { count, editor, signOut, room(view), entered }. */
    connect(h) {
      hooks = h; failed = false; $('homeProblem').hidden = true;
      for (const n of root.querySelectorAll('[data-room-failed]')) n.hidden = true;
      for (const n of root.querySelectorAll('[data-room-live]')) n.hidden = false;
      hooks.room(view);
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
