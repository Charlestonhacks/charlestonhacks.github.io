/**
 * clubhouse/rooms.js
 * What is on the Clubhouse's cards (home.js moves between them).
 *   The Lounge   Guestbook notes, pictures and tunes (guestbook.js: same board, rules and policies as the
 *                BBS). The newest picture hangs in the frame. Making one is making-rooms.js.
 *   Next         one event, from the events the Clubhouse already reads (real.js).
 *   Your people  accepted connections and project teammates, as yarn (yarnwall.js, yarn-map.js).
 *   Lend a hand  published needs, one at a time (real.js).
 *   The news     the newsletters, read from the site's own archive page and shown on the card.
 * No new data, tables or permissions. Everything people wrote is placed with textContent.
 *
 * A failed read is never shown as an empty list: what was loaded stays, with Try again.
 * Signing out or switching accounts empties what members left and drops anything still in flight.
 */
import { createGuestbookData, checkEntry, compare, merge, postProblem, MAX_LENGTH } from './guestbook.js?v=20261228h';
import { Stale } from './workshop.js?v=20261228h';
import { createMaking } from './making-rooms.js?v=20261228h';
import { yarnMap } from './yarn-map.js?v=20261228h';
import { loadReal, initials } from './yarnwall.js?v=20261228h';

const FIRST_NOTES = 8;
const MEETUP = 'https://www.meetup.com/charlestonhacks/';

/** The next event to lead with: CharlestonHacks' own first, never one that is over. */
export function upcomingEvent(events) {
  if (!['ok', 'partial'].includes(events?.status)) return null;
  const upcoming = Array.isArray(events.all) ? events.all : [events.featured, ...(events.others || [])];
  const eligible = upcoming.filter((e) => e && !e.recent && e.title && e.when);
  return eligible.find((e) => e.isCharlestonHacks) || eligible[0] || null;
}

const DAYS = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
const MONTHS = { Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', Jun: 'June', Jul: 'July', Aug: 'August', Sep: 'September', Oct: 'October', Nov: 'November', Dec: 'December' };
/** What the event card says and where it goes: RSVP before, Nearify check-in while it's on, Meetup when there is nothing to show. */
export function eventCard(events) {
  if (!events || events.status === 'loading') return null;
  const e = upcomingEvent(events);
  if (!e) return { title: 'Meet in person', day: '', about: events.status === 'unavailable' ? 'The calendar couldn\'t be reached just now.' : 'Nothing is planned just yet.', href: MEETUP, label: 'Look on Meetup' };
  const on = e.phase === 'during'; const here = on && e.nearifyUrl && e.nearifyLabel;
  const [href, label] = here ? [e.nearifyUrl, e.nearifyLabel] : e.link ? [e.link, e.linkLabel] : e.nearifyUrl ? [e.nearifyUrl, e.nearifyLabel || 'Details'] : [MEETUP, 'Look on Meetup'];
  const d = /^(\w{3}), (\w{3}) (\d{1,2})(?: · (.+))?$/.exec(e.when); // real.js's own wording, in Charleston's time
  return { title: e.title, ...(d ? { above: `${DAYS[d[1]] || d[1]}, ${MONTHS[d[2]] || d[2]}`, day: d[3], below: d[4] || '' } : { above: '', day: '', below: e.when }), about: [on ? 'Happening now.' : '', e.location].filter(Boolean).join(' '), href, label };
}

/**
 * Where "I can help" goes. A need posted with just this site's front page as its link leads nowhere,
 * so it becomes an email to CharlestonHacks that says which need it is about.
 */
export function needAction(n) {
  let home = false;
  try { const u = new URL(n.actionUrl); home = /^(www\.)?charlestonhacks\.com$/.test(u.hostname) && /^\/(index\.html)?$/.test(u.pathname) && !u.search && !u.hash; } catch (_) {}
  return home ? { label: 'I can help', href: 'mailto:hello@charlestonhacks.com?subject=' + encodeURIComponent('I can help: ' + n.title) } : { label: n.actionLabel, href: n.actionUrl, outside: true };
}

/** Another page's own styling is never used here, and this page's security policy would only complain about it. */
const unstyled = (html) => html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/\sstyle=("[^"]*"|'[^']*')/gi, '');
const words = (node) => (node?.textContent || '').replace(/\s+/g, ' ').trim();
/** Published newsletters, newest first, from newsletter-archive.html. */
export function readEditions(page) {
  return [...page.querySelectorAll('article.issue')].map((a) => ({ title: words(a.querySelector('h2')), date: words(a.querySelector('.date')), 
    // The first edition has its text straight inside the article, without the wrapper later ones have.
    blocks: [...(a.querySelector('.newsletter-body') || a).children].filter((b) => b.tagName !== 'H2' && !b.matches?.('.date')) })).filter((n) => n.title && n.blocks.length);
}
/** Copies text, headings, lists, emphasis and https links. Anything else in the source is left behind. */
export function copyText(doc, nodes) {
  return [...nodes].flatMap((n) => {
    if (n.nodeType === 3) return [n.textContent];
    if (n.nodeType !== 1 || /^(SCRIPT|STYLE|IFRAME|FORM|TEMPLATE|SVG)$/i.test(n.tagName)) return [];
    const kids = copyText(doc, n.childNodes); const tag = n.tagName.toLowerCase();
    if (tag === 'br') return [doc.createElement('br')];
    if (tag === 'a') {
      const href = n.getAttribute('href') || '';
      if (!/^(https:\/\/|mailto:)/.test(href)) return kids;
      const a = doc.createElement('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.append(...kids); return [a];
    }
    if (!['p', 'h3', 'h4', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'blockquote'].includes(tag)) return kids;
    const copy = doc.createElement(tag); copy.append(...kids); return [copy];
  });
}

export function createRooms({
  doc = document,
  identity, // () => real.identity()
  events, // () => real.events()
  needs = () => ({ status: 'loading', items: [] }), // () => real.needs()
  getClient,
  onSignIn = () => {}, // someone who isn't signed in wants to write
  onEvent = () => {}, // usage counts (analytics.js), never content
  onHung = () => {}, // a picture or tune went up, and its maker is still looking at it: show them the Lounge
  notes = createGuestbookData({ getClient }),
  people = async () => loadReal(await getClient()),
  fetchPage = async (path) => { const r = await fetch(path, { credentials: 'same-origin' }); if (!r.ok) throw new Error(path); return new DOMParser().parseFromString(unstyled(await r.text()), 'text/html'); },
  making: makers = null,
}) {
  const making = makers || createMaking({ doc, identity, notes, onEvent, onHung: hungUp, onSignIn });
  const $ = (id) => doc.getElementById(id);
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(doc.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };
  const say = (id, text, retry = null, label = 'Try again') => {
    const box = typeof id === 'string' ? $(id) : id; box.replaceChildren(); box.hidden = !text;
    if (text) box.append(text);
    if (retry) { const b = el('button', { type: 'button', className: 'room-retry', textContent: label }); b.addEventListener('click', retry); box.append(' ', b); }
  };
  const member = () => identity().state === 'member';
  const account = () => (member() ? identity().userId || '' : null);
  /** A card can turn to a second side (a list, a form, something to read). */
  // Turned, it fills the screen, and the rest of the deck waits behind it. Each side has its own button back.
  let turned = null;
  const side = (id, name = '') => {
    const c = $(id); c.dataset.side = name;
    if (name) turned = c; else if (turned === c) turned = null; else return;
    $('deck').classList.toggle('turned', !!turned);
    for (const n of doc.querySelectorAll('.card, .home-head, .deck-nav, #homeAsk')) n.inert = !!turned && n !== turned;
  };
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
    const framed = making.frame(newest, news);
    $('loungeStrip').replaceChildren(...newest.filter((n) => n !== framed).slice(0, 4).map(small));
    $('loungeAll').hidden = !entries.length;
    $('loungeMore').hidden = all ? !more : newest.length <= FIRST_NOTES && !more;
    $('loungeMore').textContent = all ? 'Older ones' : 'See more';
    if (!entries.length) say('loungeStatus', 'Nothing here yet. Yours could be the first.');
  }
  const tiles = new Map();
  /** What sits in the row under the frame: a picture or tune as itself, a note as a scrap of paper that opens the list. */
  function small(n) {
    if (tiles.has(n.id)) return tiles.get(n.id);
    let t = making.tile(n.text, n.mine ? 'you' : n.name);
    if (!t) { t = el('button', { type: 'button', className: 'scrap', textContent: n.text.length > 42 ? n.text.slice(0, 40) + '…' : n.text }); t.setAttribute('aria-label', `A note by ${n.mine ? 'you' : n.name}. Read what people left`); t.addEventListener('click', () => wall(true)); }
    tiles.set(n.id, t); return t;
  }
  function wall(open) { side('loungeCard', open ? 'list' : ''); $('loungeAll').textContent = open ? 'Back' : 'See all'; }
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
      if (!counted && room === 'lounge') { counted = true; onEvent('guestbook_open', { via: 'panel' }); }
    },
  });
  /** A picture or a tune just went up: it is there at once, whatever the next read says. */
  function hungUp(kind, entry) {
    if (room === kind) { onHung(); news = kind === 'paint' ? 'It\'s up! Anyone can see it.' : 'Your tune is up! Press it to play.'; }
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
    wall(false); if (open) side('loungeCard', 'write');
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
    const c = eventCard(events()); const key = JSON.stringify(c);
    if (key === eventKey || !c) return;
    eventKey = key;
    $('nextTitle').textContent = c.title; $('nextTitle').classList.toggle('long', c.title.length > 18);
    $('nextDate').replaceChildren(...[c.above ? el('small', { textContent: c.above }) : null, c.day ? el('b', { textContent: c.day }) : null, c.below ? el('small', { textContent: c.below }) : null].filter(Boolean));
    $('nextAbout').textContent = c.about;
    const a = $('homeEvent'); a.hidden = false; a.href = c.href; a.replaceChildren(c.label, el('span', { className: 'sr', textContent: ' (opens in a new tab)' }));
  }

  /* ---------------- Lend a hand: one need at a time */
  let need = 0; let needKey = null;
  function drawNeed() {
    const feed = needs(); const key = JSON.stringify([feed, need]);
    if (key === needKey || feed.status === 'loading') return;
    needKey = key;
    const list = feed.status === 'ok' ? feed.items : []; const n = list[need % (list.length || 1)];
    $('helpNext').hidden = list.length < 2; $('helpGo').hidden = !n;
    $('helpTitle').textContent = n ? n.title : feed.status === 'ok' ? 'Nobody has asked for help right now.' : 'Requests for help couldn\'t be reached just now.';
    $('helpAbout').textContent = n ? (n.organization ? n.organization + ': ' : '') + n.summary : '';
    if (!n) return;
    const go = needAction(n); const a = $('helpGo'); a.href = go.href; a.target = go.outside ? '_blank' : '';
    a.replaceChildren(go.label, el('span', { className: 'sr', textContent: ` with ${n.title} (${go.outside ? 'opens in a new tab' : 'opens your email'})` }));
  }

  /* ---------------- The news: one edition at a time, read on the card */
  let editions = null; let edition = 0; let fetching = false;
  async function loadNews() {
    if (editions || fetching) return;
    fetching = true;
    try { editions = readEditions(await fetchPage('/newsletter-archive.html')); say('newsStatus', editions.length ? '' : 'No newsletters yet.'); drawEdition(); } catch (_) { editions = null; say('newsStatus', 'The newsletters couldn\'t be reached just now.', loadNews); } finally { fetching = false; }
  }
  function drawEdition() {
    const n = editions[edition];
    $('newsRead').hidden = !n; $('newsNext').hidden = editions.length < 2;
    if (!n) return;
    $('newsTitle').textContent = n.title; $('newsDate').textContent = n.date;
    $('newsText').replaceChildren(...copyText(doc, n.blocks)); $('newsText').scrollTop = 0;
    $('newsNext').textContent = edition === editions.length - 1 ? 'The latest' : 'Older';
  }
  let reading = false;
  function read(open) { reading = open; side('newsCard', open ? 'read' : ''); $('newsRead').textContent = open ? 'Close' : 'Read it'; }

  /* ---------------- Your people */
  const YOURS = 'Who you\'ve met, and who you build with.';
  let circle = [];
  function drawPeople(list) {
    $('peopleMap').replaceChildren(yarnMap(doc, list, { initials, onPick: (i) => { $('peopleSaid').textContent = list[i].name; } }));
    $('peopleList').replaceChildren(...list.map((p) => el('li', { textContent: `${p.name}: ${p.connected && p.teammate ? 'connected, on a project together' : p.connected ? 'connected' : 'on a project together'}` })));
    $('peopleSaid').textContent = YOURS;
  }
  const yours = privateList({
    status: 'peopleStatus', loading: '', failed: 'Your people couldn\'t be read just now.',
    read: () => people().then((r) => (r && r.me.userId === identity().userId ? r : null)),
    draw(r) {
      if (!member()) return; // sign-in came into doubt while this was being read
      circle = r.people; drawPeople(circle);
      if (!r.people.length) $('peopleSaid').textContent = 'Nobody here yet. Come to an event and meet someone.';
      if (r.projectsOk === false) say('peopleStatus', 'Project teammates couldn\'t be checked.', yours.load);
    },
  });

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
    $('loungeText').value = ''; wall(false); $('loungeAll').hidden = true; $('loungeMore').hidden = true; tiles.clear();
    $('loungeNotes').replaceChildren(); $('loungeStrip').replaceChildren(); making.frame([]); lounge.forget(); yours.forget(); circle = []; drawPeople([]); counter();
  }
  /* ---------------- what a visitor sees: the newest pictures and tunes, without names */
  let art = []; let asking = false;
  const guest = () => ['visitor', 'unknown'].includes(identity().state);
  function drawArt() {
    if (!guest()) return;
    const framed = making.frame(art);
    $('artStrip').replaceChildren(...art.filter((n) => n !== framed).slice(0, 4).map((n) => making.tile(n.text, 'a member')).filter(Boolean));
  }
  async function loadArt() {
    if (asking || identity().state !== 'visitor') return;
    asking = true;
    // Asked on every visit to the card: new pieces appear, and ones a moderator removed go. If it fails, what was up stays.
    try {
      const now = (await notes.art()).filter((n) => making.tile(n.text, 'a member'));
      if (now.map((n) => n.id).join() !== art.map((n) => n.id).join()) { art = now; drawArt(); } // unchanged, it isn't redrawn: a tune may be playing
    } catch (_) { /* the heart, or the last art, stays up */ } finally { asking = false; }
  }
  let wants = false; // pressed Write a note before we knew who they are
  function write() {
    const { state } = identity(); wants = state === 'checking' || !state;
    if (member()) writing(true); else if (!wants) onSignIn();
  }
  /** Reads what the card in view needs. The cover is next to the Lounge, so the Lounge is ready by the time it's reached. */
  function fill() { if (room === 'home' || room === 'lounge') lounge.load(); if (room === 'home' || room === 'lounge') loadArt(); if (room === 'people') yours.load(); if (room === 'news') loadNews(); }
  let seen; // undefined until the first answer about who is here
  function identityChanged() {
    const state = identity().state; const pressed = wants;
    gates();
    if (!member()) { making.frame([]); drawArt(); drawPeople([]); } // put away while membership is in question, not thrown away
    if (state === 'checking') return;
    wants = false;
    if (state === 'unknown') { wall(false); return; } // couldn't be checked
    const now = account();
    if (seen !== undefined && seen !== now) { forget(); drawArt(); }
    else if (member()) { if (entries.length) drawNotes(); if (circle.length) drawPeople(circle); }
    seen = now; fill(); if (pressed && room === 'lounge') write();
  }

  $('loungeWrite').addEventListener('click', write);
  $('loungeCancel').addEventListener('click', () => writing(false));
  $('loungeText').addEventListener('input', counter);
  $('loungeForm').addEventListener('submit', (e) => { e.preventDefault(); post(); });
  $('loungeMore').addEventListener('click', moreNotes);
  $('loungeAll').addEventListener('click', () => wall($('loungeCard').dataset.side !== 'list'));
  $('helpNext').addEventListener('click', () => { need += 1; drawNeed(); });
  $('newsRead').addEventListener('click', () => read(!reading));
  $('newsNext').addEventListener('click', () => { edition = (edition + 1) % editions.length; drawEdition(); });
  doc.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !turned || doc.querySelector('dialog[open]')) return;
    const at = turned.dataset.side; if (turned === $('newsCard')) read(false); else if (at === 'write') writing(false); else wall(false);
  });
  // A phone's keyboard covers the page without resizing it: an open card keeps to the part that can be seen.
  const view = doc.defaultView?.visualViewport; const fit = () => { const d = $('deck').style; d.setProperty('--seen', `${view.height}px`); d.setProperty('--from', `${view.offsetTop}px`); };
  if (view) { view.addEventListener('resize', fit); view.addEventListener('scroll', fit); fit(); }
  making.frame([]); drawPeople([]);

  return {
    /** home.js, whenever a card comes into view. */
    enter(next) {
      if (room === next) return;
      wall(false); read(false); // a card that is left is turned back; a draft stays in its box
      room = next; counted = false; news = ''; wants = false; gates(); making.enter(next);
      fill();
    },
    /** The public feeds moved on. */
    render() { drawEvent(); drawNeed(); },
    identityChanged,
    /** The saved-adventure slot moved to another account: the same people change. */
    reset() { forget(); seen = undefined; gates(); },
  };
}
