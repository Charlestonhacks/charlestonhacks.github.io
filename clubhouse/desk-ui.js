/**
 * clubhouse/desk-ui.js
 * HOST's Member Desk: one dialog with guided discovery and every member service, reachable from the
 * status bar, the DESK command, the lobby's member desk and /clubhouse/#desk. Its links are plain HTML in index.html, so they work and
 * can be found even before any script runs.
 *
 * It starts on its own (desk-boot.js), before and independently of the adventure, so the
 * desk still opens if the game fails to start. app.js then connect()s the live parts:
 * your account, the events, the Guestbook and "find it in the Clubhouse".
 *
 * Text only (textContent), never innerHTML. Reads nothing new: the events and the
 * sign-in state come from real.js, which the panel already uses.
 */

import { EVENT_CONTEXT_KEY, eventContext, hostBriefing } from './desk.js?v=20261221m';

export function createDeskUI({
  doc = document,
  win = window,
  storage = (() => { try { return win.localStorage; } catch (_) { return null; } })(),
} = {}) {
  const dialog = doc.getElementById('desk');
  if (!dialog) return { open() {}, close() {}, render() {}, connect() {}, fail() {}, openFromAddress: () => false, isOpen: () => false, connected: () => false };
  const $ = (id) => doc.getElementById(id);
  let opener = null;
  // Filled in by app.js once the adventure is running. Until then (or if it never starts) the desk
  // shows its static links and says plainly what isn't available.
  let hooks = null;
  let failed = false;
  let view = 'services';
  const sources = { charlestonhacks: true, community: true };

  // Intention buttons are local navigation, never saved, transmitted or interpreted as
  // arbitrary commands. Each answer has explicit, fixed links/actions in the HTML.
  function selectIntent(intent, focus = false) {
    let selected = null;
    dialog.querySelectorAll('[data-host-answer]').forEach((answer) => {
      answer.hidden = answer.dataset.hostAnswer !== intent;
      if (!answer.hidden) selected = answer;
    });
    dialog.querySelectorAll('[data-host-intent]').forEach((b) => b.setAttribute('aria-pressed', String(!!selected && b.dataset.hostIntent === intent)));
    if (focus && selected) selected.querySelector('h4')?.focus();
  }
  function showView(next, intent = null) {
    const guide = $('deskGuide'), services = $('deskServices');
    if (!guide || !services) { view = 'services'; return; } // older cached HTML still opens its plain desk
    view = next === 'guide' ? 'guide' : 'services';
    guide.hidden = view !== 'guide';
    services.hidden = view !== 'services';
    dialog.querySelectorAll('[data-desk-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.deskMode === view)));
    selectIntent(view === 'guide' ? intent : null);
    dialog.scrollTop = 0;
  }
  function open(next = 'services', intent = null) {
    showView(next, intent);
    render();
    if (dialog.open) return;
    opener = doc.activeElement;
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
    const note = $('deskNote');
    if (note) note.hidden = !failed;
    if (!hooks) {
      $('deskWho').textContent = failed ? 'Sign-in isn\'t available here right now, because the Clubhouse couldn\'t start in this browser.' : 'Checking sign-in…';
      $('deskSignin').hidden = true; $('deskSignoutRow').hidden = true;
      return;
    }
    const id = hooks.identity();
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
    const href = '/clubhouse/innovation-engine.html';
    win.location.assign(hooks?.workspaceHref?.(href) || href);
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
    const filters = $('deskEventFilters');
    const status = $('deskEventStatus');
    box.replaceChildren();
    if (status) status.textContent = '';
    if (!hooks) { box.textContent = failed ? 'The live calendar isn\'t available here right now. The poster archive and Meetup below still work.' : 'Loading the calendar…'; if (filters) filters.hidden = true; return; }
    const ev = hooks.events();
    if (ev.status === 'loading') { box.textContent = 'Loading the calendar…'; if (filters) filters.hidden = true; return; }
    const upcoming = Array.isArray(ev.all) ? ev.all : [ev.featured, ...(ev.others || [])].filter(Boolean);
    const all = ev.recent ? [ev.recent, ...upcoming] : upcoming;
    if (filters) filters.hidden = !all.length;
    if (!all.length) { box.textContent = ev.status === 'unavailable' ? 'The calendar couldn\'t be reached just now.' : 'No events are scheduled right now.'; return; }
    const list = all.filter((e) => (e.isCharlestonHacks ? sources.charlestonhacks : sources.community));
    if (status) status.textContent = `${list.length} of ${all.length} events shown.`;
    if (!list.length) { box.textContent = 'No events match. Turn a source back on above.'; return; }
    const ul = doc.createElement('ul'); ul.className = 'desk-events';
    list.forEach((e) => {
      const li = doc.createElement('li');
      const t = doc.createElement('div'); t.className = 'evt'; t.textContent = (e.recent ? 'Last CharlestonHacks event · ' : e.isCharlestonHacks ? '★ ' : '') + e.title;
      const w = doc.createElement('div'); w.className = 'dim'; w.textContent = [e.recent ? '' : e.isCharlestonHacks ? 'CharlestonHacks' : 'Community', e.when, e.location, e.badge].filter(Boolean).join(' · ');
      const acts = doc.createElement('div'); acts.className = 'desk-acts';
      if (e.link) acts.appendChild(link(e.linkLabel + ' ↗', e.link, true));
      if (e.nearifyUrl && e.nearifyLabel) acts.appendChild(link(e.nearifyLabel + ' ↗', e.nearifyUrl, true));
      if (e.recent) {
        const talk = doc.createElement('button'); talk.type = 'button'; talk.className = 'link';
        talk.textContent = 'Continue the conversation in the Guestbook'; talk.dataset.run = 'guestbook';
        acts.appendChild(talk);
      }
      const b = doc.createElement('button'); b.type = 'button'; b.className = 'link'; b.textContent = 'Follow up in Innovation Engine';
      b.addEventListener('click', () => followUp(e));
      acts.appendChild(b);
      li.append(t, w, acts); ul.appendChild(li);
    });
    box.appendChild(ul);
    if (ev.status === 'partial') { const p = doc.createElement('p'); p.className = 'legend'; p.textContent = 'Some calendars couldn\'t be reached, so this list may be incomplete.'; box.appendChild(p); }
  }

  function canWalk() {
    try { return !!hooks && hooks.canWalk(); } catch (_) { return false; }
  }
  function renderGuide() {
    const walk = canWalk();
    dialog.querySelectorAll('[data-go], [data-guide-run]').forEach((b) => { b.hidden = !walk; });
    const note = $('hostWalkNote');
    if (note) note.hidden = walk;
    // The same public briefing that greets visitors in the adventure, regardless of intent.
    const briefing = hostBriefing(hooks?.events(), hooks?.needs?.());
    const event = $('hostNextEvent');
    if (event) {
      event.hidden = !briefing.event;
      const text = $('hostNextEventText');
      if (text && text.textContent !== briefing.event) text.textContent = briefing.event;
    }
    const need = $('hostNeedsText');
    if (need) {
      need.hidden = !briefing.need;
      if (need.textContent !== briefing.need) need.textContent = briefing.need;
    }
  }
  function render() {
    renderAccount();
    renderEvents();
    renderGuide();
  }

  dialog.addEventListener('click', (e) => {
    const mode = e.target.closest('[data-desk-mode]');
    if (mode) { showView(mode.dataset.deskMode); return; }
    const intent = e.target.closest('[data-host-intent]');
    if (intent && view === 'guide') { selectIntent(intent.dataset.hostIntent, true); return; }
    if (e.target.closest('[data-host-events]')) {
      showView('services');
      const heading = $('deskH-happening');
      if (heading) { heading.focus(); heading.scrollIntoView({ block: 'start' }); }
      return;
    }
    if (e.target.closest('[data-guide-close]')) { close(); return; }
    const suggested = e.target.closest('[data-guide-run]');
    if (suggested && canWalk()) {
      close();
      hooks.run(suggested.dataset.guideRun);
      return;
    }
    const f = e.target.closest('[data-source-filter]');
    if (f) {
      const k = f.dataset.sourceFilter;
      sources[k] = !sources[k];
      f.setAttribute('aria-pressed', String(sources[k]));
      renderEvents();
      return;
    }
    const go = e.target.closest('[data-go]');
    if (go && canWalk()) {
      close();
      hooks.run('go to ' + go.dataset.go);
      if (go.dataset.thing) hooks.run('examine ' + go.dataset.thing);
      return;
    }
    const r = e.target.closest('[data-run]');
    if (r) {
      // The Guestbook opens here when the Clubhouse is running; otherwise its button goes to the BBS's board.
      if (hooks) { close(); hooks.run(r.dataset.run); } else if (r.dataset.href) win.location.assign(r.dataset.href);
    }
  });
  const closeBtn = $('deskClose'); if (closeBtn) closeBtn.addEventListener('click', close);
  const so = $('deskSignout'); if (so) so.addEventListener('click', () => { if (hooks) hooks.onSignOut(); });
  const btn = $('deskBtn'); if (btn) btn.addEventListener('click', () => open());

  /** /clubhouse/#desk opens the desk once, then tidies the address. */
  function openFromAddress() {
    if (win.location.hash !== '#desk') return false;
    try { win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search); } catch (_) {}
    open('services');
    return true;
  }

  return {
    open, close, render, openFromAddress,
    isOpen: () => !!dialog.open,
    connected: () => !!hooks,
    /** app.js, once the adventure is running: { identity, events, needs, canWalk, run, onSignOut }. */
    connect(h) { hooks = h; failed = false; render(); },
    /** The adventure didn't start: keep the desk, say so, leave the static links working. */
    fail() { if (hooks) return; failed = true; render(); },
  };
}
