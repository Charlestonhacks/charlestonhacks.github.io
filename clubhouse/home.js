/**
 * clubhouse/home.js
 * The Clubhouse is a deck of cards: you swipe, press the arrows or press a dot to go from one to the next.
 * This file moves through the deck; rooms.js fills the cards in. It is a layer in front of the text adventure
 * (the `at-home` class on <body>). index.html loads it on its own, so the deck works while the rest loads.
 *
 * Addresses: /clubhouse/ the cover · #lounge #paint #tune #next #people #help #news #adventure, a card each
 * (#paint= and #tune=<code> for a piece someone sent) · #account · #play the text adventure, which also takes
 * event returns (#event=…) and the supervised pilot (?coop=1). Addresses of former rooms open the card that
 * took their place.
 */

const RETURN_KEY = 'ch:clubhouse:return-view';
const RETURN_TTL = 15 * 60_000;
export const STARTUP_MS = 8000;
export const CARDS = ['home', 'lounge', 'paint', 'tune', 'next', 'people', 'help', 'news', 'adventure'];
const PAGES = [...CARDS, 'account'];
const MOVED = { settings: 'account', porch: 'next', roof: 'people', workshop: 'help', build: 'help', sandbox: 'paint', explore: 'paint' };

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
    } catch (_) { /* sign-in still works; it returns to the cover */ }
  }
  // Someone who signed in from a card, or from the adventure, comes back to it.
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
    doc.body.classList.toggle('at-home', view !== 'play');
    if (view === 'play') { if (focus) hooks?.entered(); return; }
    const inDeck = view !== 'account';
    for (const page of root.querySelectorAll('[data-home-page]')) page.hidden = (page.dataset.homePage === 'deck') !== inDeck;
    root.scrollTop = 0;
    if (inDeck) deal(was && was !== 'account' && was !== 'play');
    if (focus) (inDeck ? card(view) : root.querySelector('[data-home-page="account"]')).querySelector('h1, h2')?.focus({ preventScroll: true });
  }

  /* ---- the deck: cards side by side, in a row that scrolls sideways and stops at each */
  const deck = $('deck');
  const card = (name) => deck.querySelector(`[data-card="${name}"]`);
  const still = () => !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const middle = (c) => c.offsetLeft + c.offsetWidth / 2 - deck.clientWidth / 2;
  function deal(glide) { mark(); deck.scrollTo({ left: middle(card(view)), behavior: glide && !still() ? 'smooth' : 'instant' }); tilt(); }
  function mark() {
    const at = CARDS.indexOf(view);
    $('deckBack').disabled = at <= 0; $('deckNext').disabled = at === CARDS.length - 1;
    for (const d of $('deckDots').children) { if (d.dataset.go === view) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current'); }
  }
  /** Cards to either side lean away, like a hand being fanned. Returns the card in the middle. */
  function tilt() {
    let near = null; let least = Infinity; const flat = still();
    for (const c of deck.children) {
      const off = (middle(c) - deck.scrollLeft) / (c.offsetWidth || 1); const by = Math.max(-1.5, Math.min(1.5, off));
      if (Math.abs(off) < least) { least = Math.abs(off); near = c; }
      c.style.transform = flat || Math.abs(by) < 0.004 ? '' : `translateY(${(Math.abs(by) * 3).toFixed(2)}%) rotate(${(by * 4).toFixed(2)}deg) scale(${(1 - Math.abs(by) * 0.06).toFixed(3)})`;
    }
    return near;
  }
  let frame = 0; let settling;
  const dealt = () => view && view !== 'play' && view !== 'account';
  /** A swipe, an arrow or a dot changes the address without adding a step to Back. */
  function settle(next, focus = false) {
    if (!dealt() || next === view || deck.classList.contains('turned')) return; // a turned card is turned back first
    try { win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search + (next === 'home' ? '' : '#' + next)); } catch (_) {}
    if (focus) { show(next, true); return; }
    before = view; view = next; hooks?.room(view); mark();
  }
  deck.addEventListener('scroll', () => {
    win.cancelAnimationFrame(frame); frame = win.requestAnimationFrame(tilt);
    clearTimeout(settling); settling = setTimeout(() => { if (dealt() && deck.offsetWidth) settle(tilt().dataset.card); }, 140);
  }, { passive: true });
  win.addEventListener('resize', () => { if (dealt()) deal(false); });
  const step = (by) => { const next = CARDS[CARDS.indexOf(view) + by]; if (next) settle(next, true); };
  $('deckBack').addEventListener('click', () => step(-1));
  $('deckNext').addEventListener('click', () => step(1));
  root.addEventListener('click', (e) => { const to = e.target.closest('[data-go]'); if (to) settle(to.dataset.go, true); });
  doc.addEventListener('keydown', (e) => {
    if (!dealt() || deck.classList.contains('turned') || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || e.target.closest?.('input, textarea, dialog, .grid')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  });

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
    if (!el.dataset.homeAction) { hooks?.count(el.dataset.homeCount); return; } // a link, or a button rooms.js answers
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
