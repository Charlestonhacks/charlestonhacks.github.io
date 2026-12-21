/**
 * clubhouse/guestbook-view.js
 * The Guestbook on the page: a dialog that reads and signs the BBS's general board
 * (guestbook.js has the rules), plus GUESTBOOK / SIGN GUESTBOOK commands in the adventure.
 *
 * Open from anywhere (panel button, GUESTBOOK, the lobby's book): no walking or puzzles needed.
 * Kept entries (the Guestbook) and passing room talk (SAY) are labelled differently everywhere.
 * Everything members wrote is placed with textContent. A sign-out or account switch closes
 * the dialog, empties it and drops anything in flight; a typed SIGN waits for POST IT,
 * bound to the account that was asked.
 */
import { createGuestbookData, parse, checkEntry, merge, MAX_LENGTH } from './guestbook.js?v=20261221o';
import { Stale } from './workshop.js?v=20261221o';

const dateLabel = (ms) => ms == null ? 'Undated entries' : new Date(ms).toLocaleDateString(undefined, { dateStyle: 'long' });
const timeLabel = (ms) => ms == null ? '' : new Date(ms).toLocaleTimeString(undefined, { timeStyle: 'short' });

export function createGuestbook({
  doc = document,
  win = window,
  append, // (node) => void, a line in the adventure transcript
  identity, // () => real.identity()
  getClient,
  run, // (command) => void
  onSignIn = () => run('sign in'), // explicit sign-in from the book
  onEvent = () => {}, // (name, params) => void: usage counts (analytics.js), never content
  data = createGuestbookData({ getClient }),
}) {
  let root = null; let listEl = null; let statusEl = null; let box = null; let count = null; let sendBtn = null; let olderBtn = null; let whoEl = null;
  let pageEl = null; let latestBtn = null; let form = null; let refreshBtn = null;
  let epoch = 0; let readingEpoch = null; let waitingForIdentity = false; let loadCompose = null;
  let entries = []; let more = false; let who = null;
  let lastFocus = null;
  let pending = null; // frozen { text, owner, epoch } for a typed SIGN
  let sendingEpoch = null;

  const el = (tag, props = {}, ...kids) => { const n = Object.assign(doc.createElement(tag), props); kids.forEach((k) => k != null && n.append(k)); return n; };
  function line(parts, cls = '') {
    const p = el('p', { className: ('rich gb-line ' + cls).trim() });
    parts.forEach((x) => {
      if (x == null) return;
      if (typeof x === 'string') { p.append(x); return; }
      if (x.cmd) { const b = el('button', { type: 'button', className: 'k', textContent: x.label }); b.dataset.c = x.cmd; p.append(' ', b); return; }
      if (x.strong) p.append(el('strong', { textContent: x.strong }));
    });
    append(p); return p;
  }
  const status = (t) => { if (statusEl) { statusEl.textContent = t || ''; statusEl.hidden = !t; } };

  function build() {
    root = el('dialog', { id: 'guestbook', className: 'gb', hidden: true });
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-labelledby', 'gbTitle');
    const close = el('button', { type: 'button', className: 'gb-close', textContent: '✕' }); close.setAttribute('aria-label', 'Close the Guestbook');
    close.addEventListener('click', hide);
    refreshBtn = el('button', { type: 'button', textContent: 'Refresh' }); refreshBtn.addEventListener('click', refreshNow);
    whoEl = el('p', { className: 'gb-who' });
    const head = el('header', { className: 'gb-head' },
      el('div', {}, el('h2', { id: 'gbTitle', textContent: 'The Guestbook', tabIndex: -1 }),
        el('p', { className: 'gb-sub', textContent: 'Kept for the community. The same messages as the CharlestonHacks BBS.' })),
      refreshBtn, close);
    olderBtn = el('button', { type: 'button', className: 'gb-older', textContent: 'Earlier pages', hidden: true });
    olderBtn.addEventListener('click', loadOlder);
    listEl = el('ol', { className: 'gb-list' }); listEl.setAttribute('aria-label', 'Guestbook entries, oldest first');
    statusEl = el('p', { className: 'gb-status' }); statusEl.setAttribute('role', 'status');
    pageEl = el('div', { className: 'gb-page', tabIndex: 0 }, olderBtn, listEl);
    pageEl.setAttribute('aria-label', 'Guestbook pages');
    pageEl.setAttribute('role', 'region');
    latestBtn = el('button', { type: 'button', className: 'gb-latest', textContent: 'Latest entries', hidden: true });
    latestBtn.addEventListener('click', () => { pageEl.scrollTop = pageEl.scrollHeight; });
    const tools = el('div', { className: 'gb-tools' }, statusEl, latestBtn);
    box = el('textarea', { id: 'gbText', rows: 3, maxLength: MAX_LENGTH + 50, placeholder: 'Write something for the community…' });
    box.setAttribute('aria-describedby', 'gbPrompt gbCount gbNote');
    count = el('span', { id: 'gbCount', className: 'gb-count' });
    sendBtn = el('button', { type: 'submit', className: 'gb-send', textContent: 'Sign the Guestbook' });
    const label = el('label', { htmlFor: 'gbText', className: 'sr', textContent: 'Your Guestbook entry' });
    const note = el('p', { id: 'gbNote', className: 'gb-note', textContent: 'Kept, and readable by every signed-in member, like the BBS. For a quick word with people in your room, use SAY instead: it disappears after 10 minutes.' });
    const prompt = el('p', { id: 'gbPrompt', className: 'gb-prompt', textContent: 'Introduce yourself, share what you’re making, or ask the community a question.' });
    form = el('form', { className: 'gb-form', hidden: true }, whoEl, prompt, label, box, el('div', { className: 'gb-row' }, count, sendBtn), note);
    form.addEventListener('submit', (e) => { e.preventDefault(); send(box.value); });
    box.addEventListener('input', counter);
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(box.value); } });
    // Moderation stays on the BBS page (administrators remove entries there); members don't need it.
    const bbs = el('a', { href: '/bbs.html', target: '_blank', rel: 'noopener noreferrer', className: 'gb-mod', textContent: 'Moderation (administrators) ↗' });
    bbs.append(el('span', { className: 'sr', textContent: ' (opens in a new tab)' }));
    const old = el('button', { type: 'button', className: 'link', textContent: 'The old pages (the characters\' doodles)' });
    old.addEventListener('click', () => { hide(); run('old pages'); });
    const foot = el('footer', { className: 'gb-foot' }, old,
      el('span', { className: 'dim', textContent: 'Something that shouldn\'t be here? Email hello@charlestonhacks.com.' }), bbs);
    root.append(head, pageEl, tools, form, foot);
    // Native modal makes every other surface inert, including controls outside #app.
    root.addEventListener('cancel', (e) => { e.preventDefault(); hide(); });
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(); return; }
      if (e.key !== 'Tab') return;
      const stops = [...root.querySelectorAll('button, a[href], textarea, [tabindex]')]
        .filter((n) => n.tabIndex >= 0 && !n.disabled && visible(n));
      const index = stops.indexOf(doc.activeElement);
      if (index < 0 || (e.shiftKey ? index === 0 : index === stops.length - 1)) {
        e.preventDefault();
        (e.shiftKey ? stops.at(-1) : stops[0])?.focus();
      }
    });
    doc.body.append(root);
  }
  function visible(n) { return !!(n?.isConnected && n.getClientRects().length && win.getComputedStyle(n).visibility !== 'hidden'); }
  function counter() {
    const ck = checkEntry(box.value);
    const left = MAX_LENGTH - (box.value.trim().length);
    count.textContent = left < 0 ? `${-left} characters over` : `${left} left`;
    count.classList.toggle('over', left < 0);
    sendBtn.disabled = sendingEpoch === epoch || readingEpoch === epoch || !ck.ok || !who;
  }

  /* ---- the list */
  function entryNode(e) {
    const li = el('li', { className: 'gb-entry' + (e.mine ? ' gb-mine' : '') + (e.verified ? '' : ' gb-legacy') });
    li.dataset.entryId = String(e.id);
    const meta = el('p', { className: 'gb-meta' }, el('strong', { textContent: e.name }),
      e.mine ? el('span', { className: 'gb-tag', textContent: 'you' }) : null,
      e.verified ? null : el('span', { className: 'gb-tag', textContent: 'early entry, name not verified' }),
      el('time', { textContent: timeLabel(e.at), dateTime: e.at == null ? '' : new Date(e.at).toISOString(), title: e.at == null ? '' : new Date(e.at).toLocaleString() }));
    li.append(meta, el('p', { className: 'gb-text', textContent: e.text }));
    return li;
  }
  function draw({ keep = false, stick = true } = {}) {
    const atBottom = pageEl.scrollHeight - pageEl.scrollTop - pageEl.clientHeight < 40;
    const before = pageEl.scrollTop;
    const pageTop = pageEl.getBoundingClientRect().top;
    const anchor = [...listEl.querySelectorAll('.gb-entry')].find((n) => n.getBoundingClientRect().bottom > pageTop);
    const anchorId = anchor?.dataset.entryId;
    const offset = anchor ? anchor.getBoundingClientRect().top - pageTop : 0;
    const fragment = doc.createDocumentFragment();
    let day;
    for (const entry of entries) {
      const label = dateLabel(entry.at);
      if (label !== day) {
        day = label;
        const heading = el('li', { className: 'gb-date', textContent: day });
        fragment.append(heading);
      }
      fragment.append(entryNode(entry));
    }
    listEl.replaceChildren(fragment);
    if ((!more && doc.activeElement === olderBtn) || (!entries.length && doc.activeElement === latestBtn)) pageEl.focus({ preventScroll: true });
    olderBtn.hidden = !more;
    latestBtn.hidden = !entries.length;
    if (!keep && (stick || atBottom)) pageEl.scrollTop = pageEl.scrollHeight;
    else {
      const same = [...listEl.querySelectorAll('.gb-entry')].find((n) => n.dataset.entryId === anchorId);
      pageEl.scrollTop = before;
      if (same) pageEl.scrollTop += same.getBoundingClientRect().top - pageEl.getBoundingClientRect().top - offset;
    }
  }

  /* ---- loading (one read at a time, scoped to each opening; stale reads cannot unlock a newer one) */
  function beginRead() {
    if (!root || root.hidden || readingEpoch === epoch || sendingEpoch === epoch) return null;
    readingEpoch = epoch;
    refreshBtn.setAttribute('aria-disabled', 'true');
    olderBtn.setAttribute('aria-disabled', 'true');
    counter();
    return epoch;
  }
  function endRead(at) {
    if (readingEpoch !== at) return;
    readingEpoch = null;
    if (at !== epoch) return;
    refreshBtn.removeAttribute('aria-disabled');
    olderBtn.removeAttribute('aria-disabled');
    counter();
  }
  function showMember(p) {
    who = p.who;
    whoEl.textContent = `Signing as ${who.name}`;
    form.hidden = false;
  }
  async function load() {
    const at = beginRead();
    if (at === null) return;
    status('Turning to the latest page…');
    try {
      const p = await data.latest();
      if (at !== epoch) return;
      if (!p) { gate(); return; }
      showMember(p); entries = p.entries; more = p.more;
      status(entries.length ? '' : 'No entries yet. Be the first to sign.');
      draw();
    } catch (e) {
      if (e instanceof Stale || at !== epoch) return;
      status('The Guestbook couldn\'t be opened just now. Try Refresh in a moment.');
    } finally { endRead(at); if (at === epoch && loadCompose) { const focus = loadCompose; loadCompose = null; focus(); } }
  }
  async function loadOlder() {
    if (!entries.length || !more) return;
    const at = beginRead();
    if (at === null) return;
    status('Turning to earlier pages…');
    try {
      const p = await data.older(entries[0]);
      if (at !== epoch) return;
      if (!p) { gate(); return; }
      showMember(p); entries = merge(entries, p.entries); more = p.more;
      draw({ keep: true });
      status(more ? 'Earlier entries loaded.' : 'You’ve reached the first page.');
    } catch (e) { if (!(e instanceof Stale) && at === epoch) status('Earlier pages couldn\'t be loaded. Try again.'); }
    finally { endRead(at); }
  }
  /** Refresh is manual only, including recovery from an interrupted or failed read. */
  async function refreshNow() {
    if (!root || root.hidden || readingEpoch === epoch || sendingEpoch === epoch) return;
    if (identity().state !== 'member') { gate(); return; }
    if (!entries.length) { load(); return; }
    const at = beginRead();
    if (at === null) return;
    status('Checking for changes…');
    try {
      const p = await data.span(entries[0]);
      if (at !== epoch) return;
      if (!p) { gate(); return; }
      showMember(p);
      const before = new Set(entries.map((e) => e.id));
      const fresh = merge([], p.entries);
      const ids = new Set(fresh.map((e) => e.id));
      const added = fresh.filter((e) => !before.has(e.id)).length;
      const removed = entries.filter((e) => !ids.has(e.id)).length;
      entries = fresh;
      draw({ stick: false });
      status(added || removed ? [added ? `${added} new` : '', removed ? `${removed} removed by a moderator` : ''].filter(Boolean).join(', ') + '.' : 'Up to date.');
      if (!p.complete) status('Up to date as far as loaded. Close and reopen for the latest page.');
    } catch (e) {
      if (!(e instanceof Stale) && at === epoch) status('Couldn\'t check for changes just now. Try Refresh again.');
    } finally { endRead(at); }
  }
  function gate() {
    const st = identity().state;
    waitingForIdentity = st === 'checking';
    if (form.contains(doc.activeElement) || doc.activeElement === olderBtn || doc.activeElement === latestBtn) root.querySelector('#gbTitle').focus();
    who = null; entries = []; more = false; listEl.replaceChildren(); olderBtn.hidden = true; latestBtn.hidden = true; form.hidden = true; counter();
    whoEl.textContent = '';
    status(st === 'visitor' || st === 'unknown'
      ? 'The Guestbook is for CharlestonHacks members. Sign in to read it and sign it.'
      : st === 'checking' ? 'Checking your sign-in…'
        : 'Reading and signing the Guestbook needs an active member profile.');
    if (st === 'visitor' || st === 'unknown') {
      const b = el('button', { type: 'button', textContent: 'Sign in' });
      b.addEventListener('click', () => { hide(); onSignIn(); });
      statusEl.append(' ', b);
    }
  }

  async function send(text) {
    const ck = checkEntry(text);
    if (!ck.ok || !who || sendingEpoch === epoch || readingEpoch === epoch) { counter(); return; }
    const at = epoch;
    sendingEpoch = at; counter(); status('Signing…');
    let r;
    try { r = await data.post(ck.text, { userId: who.userId, name: who.name }); } catch (e) { if (e instanceof Stale) return; r = { ok: false, why: 'unknown' }; } finally { if (sendingEpoch === at) sendingEpoch = null; if (at === epoch) counter(); }
    if (at !== epoch) return;
    if (r.ok) {
      onEvent('guestbook_post');
      box.value = ''; entries = merge(entries, [r.entry]); draw(); status(r.reconciled ? 'Signed. (The connection hiccuped, but it arrived once.)' : 'Signed. It\'s in the Guestbook.');
    } else status(reason(r)); // the words stay in the box whenever it isn't certain they were posted
    counter();
  }
  function reason(r) {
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

  /* ---- open / close */
  function show({ compose = false, via = 'command' } = {}) {
    if (!root) build();
    if (!root.hidden) { if (compose && !form.hidden) box.focus(); return; }
    onEvent('guestbook_open', { via });
    epoch += 1;
    who = null; entries = []; more = false;
    waitingForIdentity = false;
    listEl.replaceChildren(); whoEl.textContent = ''; status('');
    olderBtn.hidden = true; latestBtn.hidden = true; form.hidden = true;
    refreshBtn.removeAttribute('aria-disabled'); olderBtn.removeAttribute('aria-disabled');
    counter();
    lastFocus = doc.activeElement;
    root.hidden = false; root.showModal(); doc.body.classList.add('gb-open');
    if (identity().state !== 'member') gate(); else load(); // read on open; after that, Refresh (no automatic polling)
    // Focus the heading, not a button: opened with Enter, the same keypress would otherwise "click" it.
    root.querySelector('#gbTitle').focus({ preventScroll: true });
    if (compose && identity().state === 'member') { const at = epoch; const ready = () => { if (at === epoch && !form.hidden && doc.activeElement === root.querySelector('#gbTitle')) box.focus(); }; if (readingEpoch === at) loadCompose = ready; else ready(); }
  }
  function hide() {
    if (!root || root.hidden) return;
    root.close(); root.hidden = true; doc.body.classList.remove('gb-open');
    epoch += 1; who = null; entries = []; listEl.replaceChildren(); status('');
    loadCompose = null; waitingForIdentity = false;
    const fallback = doc.querySelector('#panelBtn');
    const target = visible(lastFocus) && lastFocus !== doc.body ? lastFocus : visible(fallback) ? fallback : doc.querySelector('#cmd');
    target?.focus({ preventScroll: true });
  }

  /* ---- typed commands in the adventure */
  async function typedPost(text) {
    const st = identity().state;
    if (st !== 'member') { line([st === 'visitor' || st === 'unknown' ? 'The Guestbook is for members: sign in to sign it.' : 'Signing the Guestbook needs an active member profile.', st === 'visitor' || st === 'unknown' ? { cmd: 'sign in', label: 'SIGN IN' } : null, { cmd: 'doodle ' + text.slice(0, 100), label: 'DOODLE IN THE MARGIN INSTEAD' }]); return; }
    const ck = checkEntry(text);
    if (!ck.ok) { line([reason({ why: ck.why, over: ck.over })]); return; }
    const at = epoch;
    let me = null;
    try { me = await data.me(); } catch (e) { if (e instanceof Stale) return; }
    if (at !== epoch) return;
    if (!me) { line(['Your member profile couldn\'t be checked just now. Try again in a moment.']); return; }
    pending = Object.freeze({ text: ck.text, owner: Object.freeze({ userId: me.userId, name: me.name }), epoch });
    line(['✎ Sign the Guestbook as ', { strong: me.name }, ': “', ck.text, '”'], 'gb-preview');
    line(['It will be kept, and every signed-in member can read it.', { cmd: 'post it', label: 'POST IT' }, { cmd: 'cancel', label: 'CANCEL' }], 'amb');
  }
  async function confirm() {
    const p = pending; pending = null;
    if (!p || p.epoch !== epoch) { line(['Nothing is waiting to be posted.']); return; }
    let r;
    try { r = await data.post(p.text, p.owner); } catch (e) { if (e instanceof Stale) return; r = { ok: false, why: 'unknown' }; }
    if (p.epoch !== epoch) return;
    if (r.ok) onEvent('guestbook_post');
    if (r.ok) line(['✎ Signed. It\'s in the Guestbook.', { cmd: 'guestbook', label: 'OPEN THE GUESTBOOK' }], 'gb-done');
    else if (r.why === 'unknown') line(['The connection dropped before the Guestbook answered, so it may or may not have been posted. Open the Guestbook to check before signing again.', { cmd: 'guestbook', label: 'OPEN THE GUESTBOOK' }]);
    else line([reason(r)]);
  }

  return {
    open: show,
    close: hide,
    isOpen: () => !!root && !root.hidden,
    identityChanged() {
      if (!root || root.hidden) return;
      if (identity().state !== 'member') {
        epoch += 1; refreshBtn.removeAttribute('aria-disabled'); olderBtn.removeAttribute('aria-disabled'); gate();
      } else if (waitingForIdentity) { waitingForIdentity = false; load(); }
    },
    hasPending: () => !!pending,
    /** Sign-out or account switch: close, empty, drop anything in flight. */
    reset() { hide(); pending = null; epoch += 1; data.reset(); if (box) { box.value = ''; counter(); } }, // a draft never carries over to another account
    /** Returns 'handled' or null. 'old' and 'doodle' are left to the game (the fictional back pages). */
    command(t, src) {
      const c = parse(t, src, { pending: !!pending });
      if (!c || c.cmd === 'old' || c.cmd === 'doodle') return null;
      if (c.cmd === 'open') show();
      else if (c.cmd === 'compose') show({ compose: true });
      else if (c.cmd === 'post') typedPost(c.text);
      else if (c.cmd === 'confirm') confirm();
      else if (c.cmd === 'cancel') { pending = null; line(['Never mind. Nothing was posted.']); }
      return 'handled';
    },
  };
}
