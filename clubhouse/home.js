/**
 * clubhouse/home.js
 * The Clubhouse's front page: two buildings, side by side, whose rooms are the menu. You swipe (or
 * press a dot) from one to the other. This file moves between buildings and rooms;
 * what happens inside (notes, needs, events, people) is rooms.js. It is a layer in front of the
 * adventure (the `at-home` class on <body>), not another copy of it. index.html loads this on its own, so the
 * page works while the adventure loads, and its links still lead somewhere if the adventure fails.
 *
 * Addresses: /clubhouse/ the building · #lounge #workshop #porch #roof #sandbox (#paint #tune) · #more the second building,
 * with #charleston #news #swag #support #follow · #account · #play the adventure. #build and #explore still work.
 * Event returns (#event=…) and the supervised pilot (?coop=1) go straight to the adventure, as before.
 * Text only (textContent), never innerHTML. Reads nothing itself; app.js passes what it already has.
 */

const RETURN_KEY = 'ch:clubhouse:return-view';
const RETURN_TTL = 15 * 60_000;
export const STARTUP_MS = 8000;
const FLOORS = { home: 'What brings you in?', more: 'Take a look around' };
const pageOf = (view) => (FLOORS[view] ? 'home' : view);
const PAGES = ['home', 'lounge', 'workshop', 'porch', 'roof', 'sandbox', 'paint', 'tune', 'more', 'charleston', 'news', 'swag', 'support', 'follow', 'account'];
const MOVED = { build: 'workshop', explore: 'sandbox', settings: 'account' }; // the first home screen's addresses

/** Which view an address asks for. */
export function viewFor({ hash = '', search = '' } = {}) {
  const h = String(hash).replace(/^#/, '');
  if (new URLSearchParams(search).get('coop') === '1' && (!h || h === 'play')) return 'play';
  const sent = /^(paint|tune)=/.exec(h); // a picture or a tune someone passed on (making.js)
  if (sent) return sent[1];
  if (h === 'play' || new URLSearchParams(h).has('event')) return 'play';
  return PAGES.includes(h) ? h : Object.hasOwn(MOVED, h) ? MOVED[h] : 'home';
}

/** What the home screen says, from data the Clubhouse already has. */
export function homeView({ identity = {}, returning = false } = {}) {
  const member = identity.state === 'member';
  const signedIn = ['member', 'no-profile', 'disabled'].includes(identity.state);
  return {
    account: identity.state === 'checking' || !identity.state ? '' : member && identity.name ? identity.name : signedIn ? 'Account' : 'Sign in',
    signedIn,
    adventure: returning ? 'Pick up where you left off' : 'Explore the old warehouse',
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
    } catch (_) { /* sign-in still works; it returns to the building */ }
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
    const was = view;
    view = next;
    hooks?.room(view);
    if (view === 'more') seen();
    doc.body.classList.toggle('at-home', view !== 'play');
    if (view === 'play') { if (focus) hooks?.entered(); return; }
    for (const page of root.querySelectorAll('[data-home-page]')) page.hidden = page.dataset.homePage !== pageOf(view);
    root.scrollTop = 0;
    if (FLOORS[view]) toFloor(was && FLOORS[was]);
    if (focus) root.querySelector(`[data-home-page="${pageOf(view)}"] h1`)?.focus({ preventScroll: true });
  }
  /* ---- the two buildings: one page that scrolls sideways and stops at each */
  const floors = $('floors');
  const floor = (name) => floors.querySelector(`[data-floor="${name}"]`);
  function mark() {
    $('homeTitle').textContent = FLOORS[view];
    for (const f of floors.querySelectorAll('[data-floor]')) f.inert = f.dataset.floor !== view; // only the building in view takes focus
    for (const d of root.querySelectorAll('[data-floor-dot]')) { if (d.dataset.floorDot === view) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current'); }
  }
  const apart = () => floor('more').offsetLeft - floor('home').offsetLeft;
  function toFloor(glide) {
    mark();
    const still = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    floors.scrollTo({ left: view === 'more' ? apart() : 0, behavior: glide && !still ? 'smooth' : 'instant' });
  }
  let seenMore = false;
  function seen() {
    if (!hooks || seenMore) return;
    seenMore = true; hooks.count(floor('more').dataset.homeSeen);
  }
  let settling;
  floors.addEventListener('scroll', () => {
    clearTimeout(settling);
    settling = setTimeout(() => {
      if (!FLOORS[view]) return;
      const here = floors.scrollLeft > apart() / 2 ? 'more' : 'home';
      if (here === view) return;
      // A swipe changes the address without adding a step to Back.
      try { win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search + (here === 'more' ? '#more' : '')); } catch (_) {}
      view = here; hooks?.room(view); if (view === 'more') seen(); mark();
    }, 100);
  }, { passive: true });
  win.addEventListener('resize', () => { if (FLOORS[view]) toFloor(false); });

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
    if (el.dataset.homePlay !== undefined) hooks.play(el.dataset.homePlay, el.dataset.homeRoom || '');
    else hooks[el.dataset.homeAction]?.();
  }
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-home-action], [data-home-play], [data-home-count]');
    if (!el || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (!el.dataset.homeAction && el.dataset.homePlay === undefined) { hooks?.count(el.dataset.homeCount); return; } // a page of this screen
    if (hooks) { e.preventDefault(); act(el); return; }
    if (failed) {
      if (el.dataset.homePlay !== undefined) { e.preventDefault(); go('home'); } // where the problem is explained
      return; // otherwise the link's own address
    }
    e.preventDefault(); pending = el; // still loading: do it as soon as it can
  });

  const text = (id, value) => { const el = $(id); if (el && el.textContent !== value) el.textContent = value; };
  function render({ identity = {}, who = '', returning = false } = {}) {
    const v = homeView({ identity, returning });
    const button = $('homeAccount');
    button.hidden = !v.account; text('homeAccountText', v.account);
    button.classList.toggle('signed-in', v.signedIn);
    text('homeAdventureHint', v.adventure);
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
    /** app.js, once the adventure is running: { count, editor, signOut, play(command, room), room(view), entered }. */
    connect(h) {
      hooks = h; failed = false; $('homeProblem').hidden = true;
      for (const n of root.querySelectorAll('[data-room-failed]')) n.hidden = true;
      for (const n of root.querySelectorAll('[data-room-live]')) n.hidden = false;
      hooks.room(view);
      if (view === 'more') seen();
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
