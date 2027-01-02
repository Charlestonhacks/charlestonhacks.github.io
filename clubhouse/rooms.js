/**
 * clubhouse/rooms.js
 * What happens inside the rooms of the home screen's building (home.js moves between them):
 *   lounge    read and write Guestbook notes      (guestbook.js: same board, rules and policies)
 *   workshop  one card at a time: published needs, then open projects for members (workshop.js)
 *   porch     the next event, then all of them    (real.js)
 *   paint, tune  make something and hang it in the Lounge (making-rooms.js)
 *   news      our newsletters and press stories   (newsletter-archive.html, real.js)
 *   swag      one vote at a time                  (swag.js, as on /swag.html)
 *   charleston one local place at a time
 *   roof      the people you're connected to      (yarnwall.js)
 * No new data, tables or permissions. Everything people wrote is placed with textContent.
 *
 * A failed read is never shown as an empty list: what was loaded stays, with Try again.
 * Signing out or switching accounts empties the private rooms and drops anything still in flight.
 */
import { createGuestbookData, checkEntry, compare, merge, postProblem, MAX_LENGTH } from './guestbook.js?v=20261228h';
import { createWorkshopData, Stale } from './workshop.js?v=20261228h';
import { SWAG, readVotes, addVote } from './swag.js?v=20261228h';
import { createMaking } from './making-rooms.js?v=20261228h';
import { yarnMap, NAMED } from './yarn-map.js?v=20261228h';
import { loadReal, initials } from './yarnwall.js?v=20261228h';

const FIRST_NOTES = 3;
const FIRST_PROJECTS = 3;

/** The next event to lead with: CharlestonHacks' own first, never one that is over. */
export function upcomingEvent(events) {
  if (!['ok', 'partial'].includes(events?.status)) return null;
  const upcoming = Array.isArray(events.all) ? events.all : [events.featured, ...(events.others || [])];
  const eligible = upcoming.filter((e) => e && !e.recent && e.title && e.when);
  return eligible.find((e) => e.isCharlestonHacks) || eligible[0] || null;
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
/** Past events with a poster on this site, newest first, from Poster.html. */
export function readPosters(page) {
  return [...page.querySelectorAll('#past-events article.event-card')].map((a) => ({ title: words(a.querySelector('h3')), date: words(a.querySelector('.event-date')), image: a.querySelector('img')?.getAttribute('src') || '' }))
    .filter((e) => e.title && /^\/?(images|assets)\/[\w./ -]+$/.test(e.image)).map((e) => ({ ...e, image: '/' + e.image.replace(/^\//, '') }));
}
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
  needs, // () => real.needs()
  news = () => ({ status: 'loading', items: [] }), // () => real.news()
  getClient,
  fetchPage = async (path) => { const r = await fetch(path, { credentials: 'same-origin' }); if (!r.ok) throw new Error(path); return new DOMParser().parseFromString(unstyled(await r.text()), 'text/html'); },
  onFollowUp = () => {}, // (event) => void: carry on with an event that is over
  onEvent = () => {}, // usage counts (analytics.js), never content
  notes = createGuestbookData({ getClient }),
  board = createWorkshopData({ getClient }),
  people = async () => loadReal(await getClient()),
  making = createMaking({ doc, identity, notes, onEvent }),
}) {
  const $ = (id) => doc.getElementById(id);
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(doc.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };
  const outside = (label, href, cls = '', about = '') => el('a', { href, target: '_blank', rel: 'noopener noreferrer', className: cls }, label + ' ↗', el('span', { className: 'sr', textContent: `${about ? ` for ${about}` : ''} (opens in a new tab)` }));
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
  const when = (ms) => (ms == null ? '' : new Date(ms).toLocaleDateString(undefined, { dateStyle: 'medium' }));
  function drawNotes() {
    const newest = [...entries].reverse();
    $('loungeNotes').replaceChildren(...(all ? newest : newest.slice(0, FIRST_NOTES)).map((n) => el('li', {},
      making.hung(n.text, n.mine ? 'you' : n.name) || el('p', { className: 'room-words', textContent: n.text }),
      el('p', { className: 'room-by', textContent: [n.mine ? 'You' : n.name, when(n.at), n.verified ? '' : 'early note, name not checked'].filter(Boolean).join(', ') }))));
    $('loungeMore').hidden = all ? !more : newest.length <= FIRST_NOTES && !more;
    $('loungeMore').textContent = all ? 'Older notes' : 'Read more notes';
    if (!entries.length) say('loungeStatus', 'No notes yet. Yours could be the first.');
  }
  const lounge = privateList({
    status: 'loungeStatus', loading: 'Opening the guestbook…', failed: 'The guestbook couldn\'t be read just now.',
    // Everything already opened is read again, so a note a moderator removed goes, however old it is.
    read: () => { landed = []; start = entries[0]; return all && entries.length ? notes.span(entries[0]) : notes.latest(); },
    draw(page) {
      who = page.who;
      const since = start ? entries.filter((e) => compare(e, start) < 0) : [];
      entries = merge([...since, ...landed], page.entries);
      if (page.more !== undefined && !since.length) more = page.more; // a re-read range says nothing about older pages
      $('loungeWrite').hidden = !$('loungeForm').hidden;
      drawNotes();
      if (!counted) { counted = true; onEvent('guestbook_open', { via: 'panel' }); }
    },
  });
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
    $('loungeForm').hidden = !open; $('loungeWrite').hidden = open || !who;
    if (open) { $('loungeText').focus(); counter(); } else if (who) $('loungeWrite').focus();
  }
  async function post() {
    const ck = checkEntry($('loungeText').value);
    if (!ck.ok || !who || posting) { counter(); return; }
    const at = era; posting = true; counter(); say('loungeStatus', 'Posting…');
    let r;
    try { r = await notes.post(ck.text, { userId: who.userId, name: who.name }); } catch (e) { r = { ok: false, why: 'unknown' }; }
    if (at !== era) return;
    posting = false;
    if (r.ok) {
      onEvent('guestbook_post');
      $('loungeText').value = ''; landed.push(r.entry); entries = merge(entries, [r.entry]); drawNotes(); writing(false); say('loungeStatus', 'Posted. Every member can read it.');
    } else if (r.why === 'unknown') say('loungeStatus', 'The connection dropped, so your note may or may not have been posted.', lounge.load, 'Check');
    else say('loungeStatus', postProblem(r)); // the words stay whenever it isn't certain they were posted
    counter();
  }

  /* ---------------- the Workshop: needs and projects */
  // One card at a time: what someone needs, then, for members, projects they could join.
  let card = 0; let cardKey = ''; let projects = [];
  function drawCard() {
    const feed = needs(); const box = $('workshopNeed');
    const wanted = feed.status === 'ok' ? feed.items : []; const count = wanted.length + projects.length;
    if (count) card %= count;
    const key = JSON.stringify([feed, card, projects.map((p) => p.id)]);
    if (key === cardKey) return;
    cardKey = key;
    $('workshopNext').hidden = count < 2;
    if (!count) {
      box.replaceChildren(el('p', { textContent: feed.status === 'loading' ? 'Checking what people need…' : feed.status === 'ok' ? 'Nobody has asked for help right now.' : 'Community needs couldn\'t be reached just now.' }));
      return;
    }
    if (card >= wanted.length) { box.replaceChildren(projects[card - wanted.length].node); return; }
    const n = wanted[card]; const go = needAction(n);
    box.replaceChildren(
      el('p', { className: 'room-by', textContent: 'Someone needs' }), el('h2', { textContent: n.title }),
      el('p', { textContent: (n.organization ? n.organization + ': ' : '') + n.summary }),
      go.outside ? outside(go.label, go.href, 'room-go', n.title) : el('a', { href: go.href, className: 'room-go' }, go.label, el('span', { className: 'sr', textContent: ` with ${n.title} (opens your email)` })));
  }
  const joinProblem = (r) => ({
    signin: 'Sign in first. Nothing was sent.',
    account: 'You\'ve switched accounts, so nothing was sent.',
    busy: 'Still sending the last one.',
    refused: `Innovation Engine said no: ${r.message || 'it wasn\'t accepted'}. Nothing was sent.`,
    not_sent: 'The connection dropped and your request didn\'t arrive. You can ask again.',
  })[r.why] || 'The connection dropped, so your request may or may not have been sent.';
  /** One project: what it is, and a request to join that is only sent on a second, explicit press. */
  function projectNode(p, me) {
    const li = el('div', { className: 'project' }, el('p', { className: 'room-by', textContent: 'A project you could join' }), el('h2', { textContent: p.title }));
    if (p.description) li.append(el('p', { className: 'room-about', textContent: p.description }));
    li.append(el('p', { className: 'room-by', textContent: p.skills.length ? 'Looking for: ' + p.skills.slice(0, 4).join(', ') : p.creator ? 'Started by ' + p.creator : 'Open to new people' }));
    const acts = el('div', { className: 'room-pair' }); const told = el('p', { hidden: true }); told.setAttribute('role', 'status'); li.append(acts, told); // said beside the button that was pressed
    const button = (label, cls, run) => { const b = el('button', { type: 'button', className: cls, textContent: label }); b.addEventListener('click', run); return b; };
    const asked = () => acts.replaceChildren(el('p', { className: 'room-by', textContent: 'You\'ve asked to join' }));
    const offer = () => { const b = button('Ask to join', 'room-main', confirm); b.setAttribute('aria-label', 'Ask to join ' + p.title); acts.replaceChildren(b); return b; };
    function confirm() {
      const yes = button('Yes, ask', 'room-main', send);
      acts.replaceChildren(yes, button('Not now', 'room-second', () => { say(told, ''); offer().focus(); })); yes.focus();
      say(told, `${p.creator || 'The person who started it'} will see your name.`);
    }
    async function send() {
      const at = era; for (const b of acts.querySelectorAll('button')) b.disabled = true;
      say(told, 'Sending…');
      // The project may have closed, or the request may already be there, since this list was read.
      let live;
      try { const b = await board.loadBoard(true, { projectId: p.id }); live = b ? b.projects.find((x) => x.id === p.id) || null : undefined; } catch (_) { live = undefined; }
      if (at !== era) return;
      if (live === undefined) { offer(); say(told, 'Innovation Engine couldn\'t be reached to check first, so nothing was sent.'); return; }
      if (!live) { acts.replaceChildren(); say(told, 'This project isn\'t open any more, so nothing was sent.'); return; }
      if (live.member) { acts.replaceChildren(); say(told, 'You\'re already on this project.'); return; }
      if (live.requested) { asked(); say(told, 'They already had your request.'); return; }
      let r;
      try { r = await board.askToJoin({ id: p.id }, { communityId: me.id, userId: me.userId }); } catch (_) { r = { ok: false, why: 'unknown' }; }
      if (at !== era) return;
      if (r.ok) { if (!r.already) onEvent('workshop_action', { action: 'join_request' }); asked(); say(told, r.already ? 'They already had your request.' : 'Sent. You\'ll hear back in Innovation Engine.'); return; }
      offer();
      if (r.why && !['signin', 'account', 'busy', 'refused', 'not_sent'].includes(r.why)) say(told, joinProblem(r), workshop.load, 'Check'); else say(told, joinProblem(r));
    }
    if (p.requested) asked(); else offer();
    return li;
  }
  const workshop = privateList({
    status: 'workshopStatus', loading: '', failed: 'Projects couldn\'t be read just now.',
    read: () => board.loadBoard(),
    draw(b) {
      if (!member()) return; // sign-in came into doubt while this was being read
      projects = b.projects.filter((p) => !p.yours && !p.member).slice(0, FIRST_PROJECTS).map((p) => ({ id: p.id, node: projectNode(p, b.me) }));
      cardKey = ''; drawCard();
    },
  });

  /* ---------------- the Front Porch: events */
  let everyEvent = false; let eventKey = '';
  const facts = (e) => [e.when, e.location, e.badge].filter(Boolean).join(', ');
  const eventLinks = (e, cls) => [e.link ? outside(e.linkLabel, e.link, cls, e.title) : null, e.nearifyUrl && e.nearifyLabel && (!e.link || e.phase === 'during' || e.recent) ? outside(e.nearifyLabel, e.nearifyUrl, '', e.title) : null].filter(Boolean);
  function drawEvents() {
    const feed = events(); const key = JSON.stringify([feed, everyEvent]);
    if (key === eventKey) return;
    eventKey = key;
    const ready = ['ok', 'partial'].includes(feed.status);
    const list = ready ? (Array.isArray(feed.all) ? feed.all : [feed.featured, ...(feed.others || [])]).filter((e) => e && !e.recent) : [];
    const first = upcomingEvent(feed);
    const rest = list.filter((e) => e !== first);
    $('porchNext').replaceChildren(...(first
      ? [el('h2', { textContent: first.title }), el('p', { textContent: facts(first) }), ...eventLinks(first, 'room-go')]
      : [el('p', { textContent: feed.status === 'loading' ? 'Checking the calendar…' : ready ? 'Nothing is on the calendar right now.' : 'The calendar couldn\'t be reached just now.' }), ...(feed.status === 'loading' ? [] : [outside('Look on Meetup', 'https://www.meetup.com/charlestonhacks/')])]));
    $('porchAll').hidden = !rest.length || everyEvent;
    $('porchList').hidden = !everyEvent || !rest.length;
    $('porchList').replaceChildren(...(everyEvent ? rest : []).map((e) => el('li', {}, el('h2', { textContent: e.title }), el('p', { textContent: facts(e) }), ...eventLinks(e, ''))));
    const last = ready || feed.recent ? feed.recent : null;
    $('porchLast').hidden = !last; $('porchBack').hidden = !!last; // just after an event, that one is what to look back on
    if (last) {
      const carryOn = el('button', { type: 'button', className: 'room-second', textContent: 'Follow up in Innovation Engine' });
      carryOn.addEventListener('click', () => onFollowUp(last));
      $('porchLast').replaceChildren(el('h2', { textContent: 'Last time: ' + last.title }), el('p', { textContent: facts(last) }), ...eventLinks(last, ''), carryOn);
    } else $('porchLast').replaceChildren();
    say('porchStatus', feed.status === 'partial' ? 'Some calendars couldn\'t be reached, so this list may be incomplete.' : '');
  }

  /* ---------------- looking back: posters of past events, one at a time, from the site's own archive page */
  let past = null; let pastAt = -1; let looking = false;
  async function lookBack() {
    if (looking) return;
    looking = true; $('porchBack').disabled = true;
    try {
      // Only posters kept on this site: the page's security policy blocks pictures from anywhere else.
      if (!past) past = readPosters(await fetchPage('/Poster.html'));
      pastAt = (pastAt + 1) % past.length; const e = past[pastAt];
      $('porchPast').replaceChildren(el('img', { src: e.image, alt: 'Event poster' }), el('h2', { textContent: e.title }), el('p', { textContent: e.date }));
      $('porchBack').textContent = 'Show me another past event';
    } catch (_) { past = null; $('porchPast').replaceChildren(el('p', { textContent: 'The posters couldn\'t be reached just now.' })); $('porchBack').textContent = 'Try again'; }
    $('porchPast').hidden = false; $('porchPast').scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); $('porchBack').disabled = false; looking = false;
  }

  /* ---------------- the Newsstand: one edition at a time, read here */
  let editions = null; let edition = 0; let fetching = false;
  async function loadNews() {
    if (editions || fetching) return;
    fetching = true; say('newsStatus', 'Fetching the latest edition…');
    try { editions = readEditions(await fetchPage('/newsletter-archive.html')); say('newsStatus', editions.length ? '' : 'No editions yet.'); drawEdition(); } catch (_) { editions = null; say('newsStatus', 'The newsletters couldn\'t be reached just now.', loadNews); } finally { fetching = false; }
  }
  function drawEdition(whole = false) {
    const n = editions[edition]; $('newsEdition').hidden = !n; $('newsRead').hidden = !n || whole; $('newsNext').hidden = editions.length < 2;
    if (!n) return;
    const body = el('div', { className: 'room-read' }); body.append(...copyText(doc, whole ? n.blocks : n.blocks.filter((b) => b.tagName === 'P').slice(0, 1)));
    $('newsEdition').replaceChildren(el('p', { className: 'room-by', textContent: n.date }), el('h2', { textContent: n.title }), body);
    $('newsNext').textContent = edition === editions.length - 1 ? 'Back to the latest' : 'An earlier one';
  }

  /* ---------------- the Swag Shop: one thing at a time, and a vote for it */
  let swagAt = 0; let votes = null; let voting = false; const voted = new Set();
  function drawSwag() {
    const item = SWAG[swagAt]; const n = votes?.[item.key];
    $('swagItem').replaceChildren(el('img', { src: item.image, alt: item.name }), el('h2', { textContent: item.name }), el('p', { className: 'room-by', textContent: n === undefined ? '' : n === 1 ? '1 vote' : `${n} votes` }));
    $('swagVote').textContent = voted.has(item.key) ? 'You picked this one' : 'I want this one'; $('swagVote').disabled = voting || voted.has(item.key);
  }
  async function loadVotes() {
    drawSwag();
    try { votes = await readVotes(await getClient()); } catch (_) { /* the shop works without the tallies */ }
    drawSwag();
  }
  async function vote() {
    const { key, name } = SWAG[swagAt];
    if (voting || voted.has(key)) return;
    voting = true; drawSwag(); say('swagStatus', 'Counting your vote…');
    try {
      const next = await addVote(await getClient(), key);
      voted.add(key); votes = { ...votes, [key]: next }; say('swagStatus', `Thanks! That's ${next === 1 ? 'the first vote' : next + ' votes'} for the ${name.toLowerCase()}.`);
    } catch (_) { say('swagStatus', 'That vote may not have been counted. Please try again in a moment.'); } finally { voting = false; drawSwag(); }
  }

  /* ---------------- the Harbor: one place at a time */
  function nextPlace() {
    const all = [...$('harborPlaces').querySelectorAll('[data-place]')]; const at = all.findIndex((p) => !p.hidden);
    all.forEach((p, i) => { p.hidden = i !== (at + 1) % all.length; });
  }

  /* ---------------- In the press: from the site's own news page */
  let newsKey = '';
  function drawNews() {
    const feed = news(); const key = JSON.stringify(feed);
    if (key === newsKey) return;
    newsKey = key;
    const stories = feed.status === 'ok' ? feed.items.slice(0, 3) : [];
    $('newsPress').hidden = !stories.length;
    $('newsList').replaceChildren(...stories.map((n) => el('a', { href: n.url, target: '_blank', rel: 'noopener noreferrer' },
      el('b', { textContent: n.title + ' ↗' }), [n.publisher, n.date].filter(Boolean).join(', '), el('span', { className: 'sr', textContent: ' (opens in a new tab)' }))));
  }

  /* ---------------- the Roof: your people */
  const roof = privateList({
    status: 'roofStatus', loading: 'Finding your people…', failed: 'Your connections couldn\'t be read just now.',
    read: () => people().then((r) => (r && r.me.userId === identity().userId ? r : null)),
    draw(r) {
      $('roofPeople').replaceChildren(...r.people.map((p) => {
        const face = el('span', { className: 'room-face', textContent: initials(p.name) }); face.setAttribute('aria-hidden', 'true');
        if (p.photo) { const img = el('img', { src: p.photo, alt: '' }); img.addEventListener('error', () => img.remove()); face.append(img); }
        return el('li', {}, face, el('span', {}, el('b', { textContent: p.name }), p.connected && p.teammate ? 'Connected, on a project together' : p.connected ? 'Connected' : 'On a project together'));
      }));
      const met = $('roofPicked'); met.textContent = '';
      $('roofPeople').classList.toggle('sr', r.people.length > 0 && r.people.length <= NAMED);
      $('roofMap').replaceChildren(...(r.people.length ? [yarnMap(doc, r.people, { initials, onPick: (i) => { met.textContent = r.people[i].name; [...$('roofPeople').children].forEach((li, n) => li.classList.toggle('picked', n === i)); } })] : []));
      say('roofStatus', [r.people.length ? '' : 'Nobody here yet. Say hello in the Lounge, or come to an event.', r.projectsOk === false ? 'Project teammates couldn\'t be checked.' : ''].filter(Boolean).join(' '), r.projectsOk === false ? roof.load : null);
    },
  });

  /* ---------------- who may see what */
  function gates() {
    const state = identity().state; const yes = state === 'member';
    const checking = state === 'checking' || !state;
    for (const node of doc.querySelectorAll('[data-room-member]')) node.hidden = !yes;
    for (const node of doc.querySelectorAll('[data-room-guest]')) node.hidden = yes || checking;
    for (const node of doc.querySelectorAll('[data-room-signin]')) node.hidden = !['visitor', 'unknown'].includes(state);
    for (const node of doc.querySelectorAll('[data-room-profile]')) node.hidden = !['no-profile', 'disabled'].includes(state);
  }
  function forget() {
    era += 1; notes.reset(); board.reset();
    entries = []; more = false; who = null; all = false; posting = false; older = false; landed = []; start = null;
    $('loungeText').value = ''; $('loungeForm').hidden = true; $('loungeWrite').hidden = true; $('loungeMore').hidden = true;
    making.forget(); $('roofPicked').textContent = '';
    projects = []; cardKey = ''; drawCard();
    for (const id of ['loungeNotes', 'roofPeople', 'roofMap']) $(id).replaceChildren();
    lounge.forget(); roof.forget(); workshop.forget(); counter();
  }
  let seen; // undefined until the first answer about who is here
  function identityChanged() {
    if (identity().state === 'checking') { projects = []; drawCard(); gates(); return; }
    if (identity().state === 'unknown') { projects = []; drawCard(); gates(); return; } // couldn't be checked: put away, not thrown away
    const now = account();
    if (seen !== undefined && seen !== now) forget();
    seen = now; gates(); load(); making.identityChanged();
  }
  function load() {
    if (room === 'lounge') lounge.load(); else if (room === 'roof') roof.load(); else if (room === 'workshop') workshop.load();
    else if (room === 'news') loadNews(); else if (room === 'swag') loadVotes();
  }

  $('loungeWrite').addEventListener('click', () => writing(true));
  $('loungeCancel').addEventListener('click', () => writing(false));
  $('loungeText').addEventListener('input', counter);
  $('loungeForm').addEventListener('submit', (e) => { e.preventDefault(); post(); });
  $('loungeMore').addEventListener('click', moreNotes);
  $('porchBack').addEventListener('click', lookBack);
  $('newsRead').addEventListener('click', () => { drawEdition(true); $('newsEdition').querySelector('h2')?.scrollIntoView?.({ block: 'start' }); });
  $('newsNext').addEventListener('click', () => { edition = (edition + 1) % editions.length; drawEdition(); });
  $('swagVote').addEventListener('click', vote);
  $('swagNext').addEventListener('click', () => { swagAt = (swagAt + 1) % SWAG.length; say('swagStatus', ''); drawSwag(); });
  $('harborNext').addEventListener('click', nextPlace);
  $('workshopNext').addEventListener('click', () => { card += 1; drawCard(); });
  $('porchAll').addEventListener('click', () => { everyEvent = true; drawEvents(); $('porchList').querySelector('a')?.focus(); });

  return {
    /** home.js, whenever a room (or null) comes into view. */
    enter(next) {
      if (room === next) return;
      room = next; counted = false; gates(); load(); making.enter(next);
    },
    /** The public feeds moved on. */
    render() { drawCard(); drawEvents(); drawNews(); },
    identityChanged,
    /** The saved-adventure slot moved to another account: the same people change. */
    reset() { forget(); seen = undefined; gates(); },
  };
}
