/**
 * clubhouse/rooms.js
 * The Clubhouse's one screen: what people left for each other, and the next event.
 *   the Lounge   Guestbook notes, pictures and tunes, newest first (guestbook.js: same board, rules and
 *                policies as the BBS). The newest picture hangs in the frame. Making one is making-rooms.js.
 *   next event   one card, from the events the Clubhouse already reads (real.js).
 * No new data, tables or permissions. Everything people wrote is placed with textContent.
 *
 * A failed read is never shown as an empty list: what was loaded stays, with Try again.
 * Signing out or switching accounts empties what members left and drops anything still in flight.
 */
import { createGuestbookData, checkEntry, compare, merge, postProblem, MAX_LENGTH } from './guestbook.js?v=20261228h';
import { Stale } from './workshop.js?v=20261228h';
import { createMaking } from './making-rooms.js?v=20261228h';

const FIRST_NOTES = 8;
const MEETUP = 'https://www.meetup.com/charlestonhacks/';

/** The next event to lead with: CharlestonHacks' own first, never one that is over. */
export function upcomingEvent(events) {
  if (!['ok', 'partial'].includes(events?.status)) return null;
  const upcoming = Array.isArray(events.all) ? events.all : [events.featured, ...(events.others || [])];
  const eligible = upcoming.filter((e) => e && !e.recent && e.title && e.when);
  return eligible.find((e) => e.isCharlestonHacks) || eligible[0] || null;
}

/** What the event card says and where it goes: RSVP before, Nearify check-in while it's on. Meetup when
 * the calendar can't be reached; null when nothing is planned. */
export function eventCard(events) {
  if (events?.status === 'unavailable') return { title: 'See what\'s coming up', facts: '', href: MEETUP, label: 'Our events on Meetup' };
  const e = upcomingEvent(events);
  if (!e) return null;
  const here = e.phase === 'during' && e.nearifyUrl && e.nearifyLabel;
  const [href, label] = here ? [e.nearifyUrl, e.nearifyLabel] : e.link ? [e.link, e.linkLabel] : e.nearifyUrl ? [e.nearifyUrl, e.nearifyLabel || 'Details'] : [MEETUP, 'Our events on Meetup'];
  return { title: e.title, facts: [e.when, e.location].filter(Boolean).join(', '), href, label };
}

export function createRooms({
  doc = document,
  identity, // () => real.identity()
  events, // () => real.events()
  getClient,
  onSignIn = () => {}, // someone who isn't signed in wants to write
  onEvent = () => {}, // usage counts (analytics.js), never content
  onHung = () => {}, // a picture or tune went up, and its maker is still looking at it: show them the Lounge
  notes = createGuestbookData({ getClient }),
  making: makers = null,
}) {
  const making = makers || createMaking({ doc, identity, notes, onEvent, onHung: hungUp });
  const $ = (id) => doc.getElementById(id);
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(doc.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };
  const say = (id, text, retry = null, label = 'Try again') => {
    const box = typeof id === 'string' ? $(id) : id; box.replaceChildren(); box.hidden = !text;
    if (text) box.append(text);
    if (retry) { const b = el('button', { type: 'button', className: 'room-retry', textContent: label }); b.addEventListener('click', retry); box.append(' ', b); }
  };
  const member = () => identity().state === 'member';
  const account = () => (member() ? identity().userId || '' : null);
  let room = null;
  let era = 0; // bumped when the person changes: older answers are dropped

  /** One private list: loads on entering, keeps what it has when a read fails. */
  function privateList({ status, read, draw, loading, failed }) {
    let reading = null; let loaded = false;
    async function load() {
      if (!member() || reading === era) return;
      const at = era; reading = at;
      if (!loaded) say(status, loading);
      try {
        const got = await read();
        if (at !== era) return;
        if (!got) { say(status, 'Your sign-in couldn\'t be confirmed just now.', load); return; }
        loaded = true; say(status, ''); draw(got);
      } catch (e) {
        if (at !== era || e instanceof Stale) return;
        say(status, failed, load);
      } finally { if (reading === at) reading = null; }
    }
    return { load, forget() { loaded = false; reading = null; say(status, ''); } };
  }

  /* ---------------- the Lounge: Guestbook notes */
  let entries = []; let more = false; let who = null; let all = false; let posting = false; let older = false;
  let landed = []; // posted while a read was under way: that read may not have them
  let start = null; // the oldest note when that read began: anything older has arrived since, freshly read
  let counted = false; // this visit to the Lounge
  let news = ''; // said under the frame until they leave: what they hung is up
  const cards = new Map(); // a note's card stays the same one, so a tune that is playing keeps its Stop
  const when = (ms) => {
    if (ms == null) return '';
    const d = new Date(ms); const recent = Math.abs(Date.now() - ms) < 300 * 86_400_000; // the year only once it could be another one
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(recent ? {} : { year: 'numeric' }) });
  };
  const by = (n) => [n.mine ? 'You' : n.name, when(n.at), n.verified ? '' : 'early note, name not checked'].filter(Boolean).join(', ');
  function drawNotes() {
    const newest = [...entries].reverse();
    $('loungeNotes').replaceChildren(...(all ? newest : newest.slice(0, FIRST_NOTES)).map((n) => {
      if (cards.has(n.id)) return cards.get(n.id);
      const made = making.hanging(n.text, n.mine ? 'you' : n.name);
      const li = el('li', { className: made ? 'left made' : n.text.length > 70 ? 'left long' : 'left' }, made || el('p', { className: 'room-words', textContent: n.text }), el('p', { className: 'room-by', textContent: by(n) }));
      cards.set(n.id, li); return li;
    }));
    making.frame(newest, news);
    $('loungeMore').hidden = all ? !more : newest.length <= FIRST_NOTES && !more;
    $('loungeMore').textContent = all ? 'Older ones' : 'See more';
    if (!entries.length) say('loungeStatus', 'Nothing here yet. Yours could be the first.');
  }
  const lounge = privateList({
    status: 'loungeStatus', loading: '', failed: 'What people left couldn\'t be read just now.',
    // Everything already opened is read again, so a note a moderator removed goes, however old it is.
    read: () => { landed = []; start = entries[0]; return all && entries.length ? notes.span(entries[0]) : notes.latest(); },
    draw(page) {
      who = page.who;
      const since = start ? entries.filter((e) => compare(e, start) < 0) : [];
      entries = merge([...since, ...landed], page.entries);
      if (page.more !== undefined && !since.length) more = page.more; // a re-read range says nothing about older pages
      drawNotes();
      if (!counted) { counted = true; onEvent('guestbook_open', { via: 'panel' }); }
    },
  });
  /** A picture or a tune just went up: it is there at once, whatever the next read says. */
  function hungUp(kind, entry) {
    if (room === kind) { onHung(); news = kind === 'paint' ? 'It\'s up! Every member can see it.' : 'Your tune is up! Every member can play it.'; }
    landed.push(entry); entries = merge(entries, [entry]); drawNotes();
  }
  async function moreNotes() {
    if (!all) { all = true; drawNotes(); return; }
    if (older || !entries.length) return;
    const at = era; older = true; say('loungeStatus', 'Turning back the pages…');
    try {
      const page = await notes.older(entries[0]);
      if (at !== era) return;
      if (!page) { say('loungeStatus', 'Your sign-in couldn\'t be confirmed just now.', moreNotes); return; }
      entries = merge(entries, page.entries); more = page.more; say('loungeStatus', ''); drawNotes();
    } catch (e) { if (at === era && !(e instanceof Stale)) say('loungeStatus', 'Older notes couldn\'t be read just now.', moreNotes); } finally { if (at === era) older = false; }
  }
  function counter() {
    const ck = checkEntry($('loungeText').value);
    const left = MAX_LENGTH - $('loungeText').value.trim().length;
    $('loungeLeft').textContent = left < 0 ? `${-left} characters too long` : left <= 100 ? `${left} characters left` : '';
    $('loungePost').disabled = posting || !ck.ok;
  }
  function writing(open) {
    $('loungeForm').hidden = !open; $('loungeWrite').hidden = open;
    if (open) { $('loungeText').focus(); counter(); } else $('loungeWrite').focus();
  }
  async function post() {
    const ck = checkEntry($('loungeText').value);
    if (!ck.ok || posting) { counter(); return; }
    const at = era; posting = true; counter(); say('loungeStatus', 'Posting…');
    let r;
    let me = who; // the list may still be on its way, or have failed: who is writing is asked for on its own
    try { me = me || await notes.me(); } catch (e) { r = { ok: false, why: e instanceof Stale ? 'account' : 'unreachable' }; }
    if (at !== era) return;
    if (!r && (!me || me.userId !== identity().userId)) r = { ok: false, why: 'signin' };
    try { r = r || await notes.post(ck.text, { userId: me.userId, name: me.name }); } catch (e) { r = { ok: false, why: 'unknown' }; }
    if (at !== era) return;
    posting = false;
    if (r.ok) {
      onEvent('guestbook_post');
      $('loungeText').value = ''; landed.push(r.entry); entries = merge(entries, [r.entry]); drawNotes(); writing(false); say('loungeStatus', 'Posted. Every member can read it.');
    } else if (r.why === 'unknown') say('loungeStatus', 'The connection dropped, so your note may or may not have been posted.', lounge.load, 'Check');
    else say('loungeStatus', postProblem(r)); // the words stay whenever it isn't certain they were posted
    counter();
  }

  /* ---------------- the next event */
  let eventKey = null;
  function drawEvent() {
    const card = eventCard(events()); const key = JSON.stringify(card);
    if (key === eventKey) return;
    eventKey = key; const a = $('homeEvent'); a.hidden = !card;
    if (!card) return;
    a.href = card.href;
    a.replaceChildren(...[el('span', { className: 'room-by', textContent: 'Meet in person' }), el('b', { textContent: card.title }), card.facts ? el('span', { textContent: card.facts }) : null, el('span', { className: 'event-go', textContent: card.label + ' ↗' }), el('span', { className: 'sr', textContent: ' (opens in a new tab)' })].filter(Boolean));
  }

  /* ---------------- who may see what */
  function gates() {
    const state = identity().state; const yes = state === 'member';
    for (const node of doc.querySelectorAll('[data-room-member]')) node.hidden = !yes;
    for (const node of doc.querySelectorAll('[data-room-signin]')) node.hidden = !['visitor', 'unknown'].includes(state);
    for (const node of doc.querySelectorAll('[data-room-profile]')) node.hidden = !['no-profile', 'disabled'].includes(state);
  }
  function forget() {
    era += 1; notes.reset(); making.forget();
    entries = []; more = false; who = null; all = false; posting = false; older = false; landed = []; start = null; news = ''; wants = false; cards.clear();
    $('loungeText').value = ''; $('loungeForm').hidden = true; $('loungeWrite').hidden = false; $('loungeMore').hidden = true;
    $('loungeNotes').replaceChildren(); making.frame([]); lounge.forget(); counter();
  }
  let wants = false; // pressed Write a note before we knew who they are
  function write() {
    const { state } = identity(); wants = state === 'checking' || !state;
    if (member()) writing(true); else if (!wants) onSignIn();
  }
  let seen; // undefined until the first answer about who is here
  function identityChanged() {
    const state = identity().state; const pressed = wants;
    gates();
    if (state === 'checking') return;
    wants = false;
    if (state === 'unknown') { making.frame([]); return; } // couldn't be checked: put away, not thrown away
    const now = account();
    if (seen !== undefined && seen !== now) forget();
    seen = now; if (room === 'home') { lounge.load(); if (pressed) write(); }
  }

  $('loungeWrite').addEventListener('click', write);
  $('loungeCancel').addEventListener('click', () => writing(false));
  $('loungeText').addEventListener('input', counter);
  $('loungeForm').addEventListener('submit', (e) => { e.preventDefault(); post(); });
  $('loungeMore').addEventListener('click', moreNotes);
  making.frame([]);

  return {
    /** home.js, whenever a page comes into view. */
    enter(next) {
      if (room === next) return;
      room = next; counted = false; news = ''; wants = false; gates(); making.enter(next);
      if (room === 'home') lounge.load();
    },
    /** The public events moved on. */
    render: drawEvent,
    identityChanged,
    /** The saved-adventure slot moved to another account: the same people change. */
    reset() { forget(); seen = undefined; gates(); },
  };
}
