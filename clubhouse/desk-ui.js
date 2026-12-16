/**
 * clubhouse/desk-ui.js
 * The Member Desk on the page: a dialog with every member service, reachable from the
 * status bar, the DESK command, the lobby's member desk and /clubhouse/#desk (where
 * /hub.html sends people). Its links are plain HTML in index.html, so they work and
 * can be found even before any script runs; this module adds the live parts:
 * your account, the next events, and "find it in the Clubhouse".
 *
 * Text only (textContent), never innerHTML. Reads nothing new: the events and the
 * sign-in state come from real.js, which the panel already uses.
 */

import { EVENT_CONTEXT_KEY, eventContext } from './desk.js?v=20261220d';

export function createDeskUI({
  doc = document,
  win = window,
  identity = () => ({ state: 'checking', name: '' }),
  events = () => ({ status: 'loading', featured: null, others: [] }),
  canWalk = () => true,
  run = () => {},
  onSignOut = () => {},
  storage = (() => { try { return win.localStorage; } catch (_) { return null; } })(),
} = {}) {
  const dialog = doc.getElementById('desk');
  if (!dialog) return { open() {}, close() {}, render() {}, isOpen: () => false };
  const $ = (id) => doc.getElementById(id);
  let opener = null;

  function open() {
    if (dialog.open) return;
    opener = doc.activeElement;
    render();
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    doc.body.classList.add('desk-open');
    // Focus the title, not a button: an Enter that opened the desk must not also press Close.
    const title = $('deskTitle'); if (title) title.focus();
  }
  function close() {
    if (typeof dialog.close === 'function' && dialog.open) dialog.close(); else dialog.removeAttribute('open');
  }
  dialog.addEventListener('close', () => {
    doc.body.classList.remove('desk-open');
    if (opener && typeof opener.focus === 'function' && doc.contains(opener)) opener.focus();
    opener = null;
  });
  // A click on the dimmed backdrop (outside the panel) closes it, like Escape.
  dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });

  function renderAccount() {
    const id = identity();
    const text = { member: `Signed in as ${id.name}.`, checking: 'Checking sign-in…', 'no-profile': 'Signed in. This account has no active member profile yet; finish it in Innovation Engine.', disabled: 'Signed in. Member features are unavailable for this account.', unknown: 'Sign-in couldn\'t be checked right now.', visitor: 'You\'re visiting, not signed in. Sign in with the Google or GitHub account you already use for CharlestonHacks.' }[id.state] || '';
    $('deskWho').textContent = text;
    const signedIn = ['member', 'no-profile', 'disabled'].includes(id.state);
    $('deskSignin').hidden = !['visitor', 'unknown'].includes(id.state);
    $('deskSignoutRow').hidden = !signedIn;
  }

  function followUp(e) {
    const ctx = eventContext(e);
    if (!ctx) return;
    try { if (storage) storage.setItem(EVENT_CONTEXT_KEY, JSON.stringify(ctx)); } catch (_) {}
    win.location.assign('/clubhouse/innovation-engine.html');
  }

  function link(text, href, external) {
    const a = doc.createElement('a'); a.href = href; a.textContent = text;
    if (external) {
      a.target = '_blank'; a.rel = 'noopener noreferrer';
      const sr = doc.createElement('span'); sr.className = 'sr'; sr.textContent = ' (opens in a new tab)'; a.appendChild(sr);
    }
    return a;
  }

  function renderEvents() {
    const box = $('deskEvents'); if (!box) return;
    const ev = events();
    box.replaceChildren();
    if (ev.status === 'loading') { box.textContent = 'Loading the calendar…'; return; }
    const list = [ev.featured, ...(ev.others || [])].filter(Boolean).slice(0, 6);
    if (!list.length) { box.textContent = ev.status === 'unavailable' ? 'The calendar couldn\'t be reached just now.' : 'No events are scheduled right now.'; return; }
    const ul = doc.createElement('ul'); ul.className = 'desk-events';
    list.forEach((e) => {
      const li = doc.createElement('li');
      const t = doc.createElement('div'); t.className = 'evt'; t.textContent = (e.isCharlestonHacks ? '★ ' : '') + e.title;
      const w = doc.createElement('div'); w.className = 'dim'; w.textContent = [e.when, e.location, e.badge].filter(Boolean).join(' · ');
      const acts = doc.createElement('div'); acts.className = 'desk-acts';
      if (e.link) acts.appendChild(link(e.linkLabel + ' ↗', e.link, true));
      if (e.nearifyUrl && e.nearifyLabel) acts.appendChild(link(e.nearifyLabel + ' ↗', e.nearifyUrl, true));
      const b = doc.createElement('button'); b.type = 'button'; b.className = 'link'; b.textContent = 'Follow up in Innovation Engine';
      b.addEventListener('click', () => followUp(e));
      acts.appendChild(b);
      li.append(t, w, acts); ul.appendChild(li);
    });
    box.appendChild(ul);
    if (ev.status === 'partial') { const p = doc.createElement('p'); p.className = 'legend'; p.textContent = 'Some calendars couldn\'t be reached, so this list may be incomplete.'; box.appendChild(p); }
  }

  function render() {
    renderAccount();
    renderEvents();
    const walk = canWalk();
    dialog.querySelectorAll('[data-go]').forEach((b) => { b.hidden = !walk; });
  }

  dialog.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) {
      close();
      run('go to ' + go.dataset.go);
      if (go.dataset.thing) run('examine ' + go.dataset.thing);
      return;
    }
    const r = e.target.closest('[data-run]');
    if (r) { close(); run(r.dataset.run); }
  });
  const closeBtn = $('deskClose'); if (closeBtn) closeBtn.addEventListener('click', close);
  const so = $('deskSignout'); if (so) so.addEventListener('click', () => { onSignOut(); });

  /** /clubhouse/#desk (the /hub.html entrance) opens the desk once, then tidies the address. */
  function openFromAddress() {
    if (win.location.hash !== '#desk') return false;
    try { win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search); } catch (_) {}
    open();
    return true;
  }

  return { open, close, render, openFromAddress, isOpen: () => !!dialog.open };
}
