/**
 * clubhouse/app.js
 * Renders the Clubhouse game, side panel and sound. Wires real-data adapters.
 */

import { createGame, DOORS, CHARACTER_MARK, CHARACTERS } from './engine.js?v=20261228h';
import { createReal, safeHttps } from './real.js?v=20261228h';
import { createPresenceUI } from './presence-ui.js?v=20261228h';
import { createPresenceStory } from './presence-story.js?v=20261228h';
import { createSocialUI, realNode as realNodeFor } from './social-ui.js?v=20261228h';
import { createCoop, COOP_ENABLED } from './coop.js?v=20261228h';
import { createWorkshopUI } from './workshop-ui.js?v=20261228h';
import { createYarnWall } from './yarnwall-view.js?v=20261228h';
import { createBulletinBoardView } from './bulletinboard-view.js?v=20261228h';
import { createGuestbook } from './guestbook-view.js?v=20261228h';
import { createAnalytics, identityExcluded } from './analytics.js?v=20261228h';
import { createAccount, PROVIDERS, rememberGuestbookReturn, takeGuestbookReturn } from './account.js?v=20261228h';
import { saveContinuation, readContinuation, clearContinuation, continuationCommand } from './continuation.js?v=20261228h';
import { createProgress, storedUserId, slotKey } from './progress.js?v=20261228h';
import { desk } from './desk-boot.js?v=20261228h';
import { nearifyHandoff, eventHandoffFragment, eventConversation as chooseEventConversation } from './real-core.js?v=20261228h';
import { loadArchivedNearifyEvent, rememberEventHandoff, takeEventHandoff } from './nearify-archive.js?v=20261228h';
import { createTheremin } from './theremin.js?v=20261228h';
import { createSoundtrack, soundtrackChoice, STYLE_VOICE, VOICES } from './sound-lab.js?v=20261228h';
import { BEAT_STYLES, DEFAULT_BEAT, validBeat } from './theremin-beats.js?v=20261228h';
import { createMuralStudio, renderMuralCanvas } from './mural-ui.js?v=20261228h';
import { createNewsletterDesk } from './newsletter-editor.js?v=20261228h';
import { createTrophyCase } from './trophies.js?v=20261228h';
import { createArrivalUI } from './arrival-ui.js?v=20261228h';
import { home } from './home.js?v=20261228h';
import { createRooms } from './rooms.js?v=20261228h';

const $ = (s) => document.querySelector(s);
const out = $('#out');
const cmd = $('#cmd');
const finePointer = window.matchMedia('(pointer: fine)').matches;
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------------- saved adventures (browser-local only; progress.js) */
// One save slot per person on this browser: guests, and each signed-in account separately.
const progress = createProgress({ storage: window.localStorage });
// Pick the slot before the game starts, from the session Supabase already keeps in this browser.
progress.setOwner(storedUserId(window.localStorage));
const store = { load: () => progress.load(), save: (s) => progress.save(s), clear: () => progress.clear() };

/* ---------------- rendering */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MARK_HTML = `<span class="fx" aria-hidden="true" title="fictional character">${CHARACTER_MARK}</span><span class="sr"> (character)</span>`;

function markup(text) {
  return esc(text)
    .replace(/\[\[(.+?)\|(.+?)\]\]/g, (m, a, b) => `<button type="button" class="k" data-c="${b}">${a}</button>`)
    .replace(/\{(.+?)\}/g, (m, a) => `<button type="button" class="k" data-c="examine ${a}">${a}</button>`)
    .replace(/\(\((.+?)\|(\w+)\)\)/g, (m, label, id) => DOORS[id]
      ? (DOORS[id].href.startsWith('mailto:')
        ? `<a class="door" href="${esc(DOORS[id].href)}">${label}</a>`
        : `<a class="door" href="${esc(workspaceHref(DOORS[id].href))}" target="_blank" rel="noopener noreferrer">${label} ↗<span class="sr"> (opens in a new tab)</span></a>`)
      : label)
    .replace(new RegExp(CHARACTER_MARK, 'g'), MARK_HTML);
}

function para(cls) { const p = document.createElement('p'); if (cls) p.className = cls; return p; }
function append(node) { out.appendChild(node); while (out.children.length > 400) out.firstChild.remove(); out.scrollTop = out.scrollHeight; }

function linkNode(part) {
  if (Array.isArray(part.skills)) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'k';
    button.textContent = part.text;
    const wanted = part.skills.filter(x => typeof x === 'string').map(x => x.replace(/[^\p{L}\p{N} +#.–-]/gu, '').trim()).filter(Boolean).slice(0, 3).join(', ');
    if (!wanted) return document.createTextNode(part.text);
    button.addEventListener('click', () => run('collaborate ' + wanted));
    return button;
  }
  const href = part.href && (part.href.startsWith('/') && !part.href.startsWith('//') ? part.href : safeHttps(part.href));
  if (!href) return document.createTextNode(part.text);
  const a = document.createElement('a');
  a.className = 'door'; a.href = workspaceHref(href); a.target = '_blank'; a.rel = 'noopener noreferrer';
  a.textContent = part.text;
  const sr = document.createElement('span'); sr.className = 'sr'; sr.textContent = ' (opens in a new tab)'; a.appendChild(sr);
  if (part.action === 'idea') {
    a.addEventListener('click', () => {
      try { navigator.clipboard.writeText(part.value).then(() => note('Idea copied. Paste it into a new project in Innovation Engine.'), () => {}); } catch (_) {}
    });
  }
  return a;
}

// A real member's name: plain text, green ●, and said as "real member" to screen readers.
const realNode = (name) => realNodeFor(document, name);
function print(item) {
  if (item.kind === 'text') { const p = para(item.cls); p.innerHTML = markup(item.text); append(p); return; }
  if (item.kind === 'rich') {
    const p = para('rich ' + (item.cls || '') + (item.parts.some((x) => x && x.real) ? ' has-real' : ''));
    item.parts.forEach((part) => p.appendChild(typeof part === 'string' ? document.createTextNode(part) : part.real ? realNode(part.text) : linkNode(part)));
    append(p); return;
  }
  if (item.kind === 'pre') { const pre = document.createElement('pre'); pre.textContent = item.text; append(pre); return; }
  if (item.kind === 'mural') {
    const canvas = document.createElement('canvas'); canvas.className = 'mural-transcript';
    canvas.setAttribute('role','img'); canvas.setAttribute('aria-label','Your local 64-column by 32-row pixel mural');
    if(renderMuralCanvas(canvas,item.rows,4)) append(canvas);
    else { const p=para('amb');p.textContent='Open the Mural Studio to view your artwork.';append(p); }
    return;
  }
  if (item.kind === 'spark') {
    const pre = document.createElement('pre'); pre.className = 'reels'; pre.setAttribute('aria-hidden', 'true'); append(pre);
    const draw = () => item.reels.map((r) => r[Math.floor(Math.random() * r.length)].slice(0, 14).padEnd(14)).join(' | ');
    if (reduceMotion()) { pre.textContent = '[ ✦ ✦ ✦ ]'; return; }
    let n = 0; const iv = setInterval(() => { pre.textContent = '[ ' + draw() + ' ]'; sound('tick'); if (++n > 12) { clearInterval(iv); pre.textContent = '[ ✦ ✦ ✦ ]'; } }, 70);
  }
}
function note(text) { print({ kind: 'text', text, cls: 'amb' }); }

// One welcome line, updated in place as the existing public feeds settle.
// Provider text stays plain text rather than being parsed as adventure commands.
let greetingText;
// Preserve only the public event reference during an explicitly initiated
// Clubhouse sign-in. The existing, allowlisted OAuth callback stays unchanged.
const fragmentHandoff = nearifyHandoff(window.location.hash);
let restoredHandoff = null;
try { restoredHandoff = takeEventHandoff(window.sessionStorage, window.location.search); } catch (_) {}
const eventHandoff = fragmentHandoff || restoredHandoff;
if (!fragmentHandoff && restoredHandoff) {
  try {
    const url = new URL(window.location.href);
    url.hash = new URLSearchParams({ event: restoredHandoff.id, ...(restoredHandoff.slug ? { slug: restoredHandoff.slug } : {}) }).toString();
    window.history.replaceState(window.history.state, '', url.href);
  } catch (_) {}
}
// The workspace is another page of the Clubhouse, not a new event visit.
// Same-site portal links carry only the public event reference in the hash.
const workspacePath = '/clubhouse/innovation-engine.html';
function workspaceHref(href) {
  return href === workspacePath ? href + eventHandoffFragment(eventHandoff) : href;
}
document.querySelectorAll('a[href="/clubhouse/innovation-engine.html"]').forEach(a => {
  a.setAttribute('href', workspaceHref(workspacePath));
});
let conversationLine, conversationKey, returnCard, archivedEvent = null, archiveStarted = false, archiveSettled = false;
function eventButton(label, action, cls = 'k') {
  const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label;
  b.addEventListener('click', action); return b;
}

// A public event return belongs to the visit, not to the scrollback or a
// particular room. Construct it here so it also works with cached older HTML.
function buildEventReturnCard() {
  const root = document.createElement('section');
  root.id = 'eventReturnCard'; root.className = 'event-return-card'; root.setAttribute('aria-label', 'Nearify event return');
  const head = document.createElement('div'); head.className = 'event-return-head';
  const info = document.createElement('div'); info.className = 'event-return-info'; info.setAttribute('aria-live', 'polite'); info.setAttribute('aria-atomic', 'true');
  const source = para('event-return-source'); source.textContent = 'From Nearify';
  const title = document.createElement('h2'); title.className = 'event-return-title';
  const meta = para('event-return-meta');
  info.append(source, title, meta);
  const body = document.createElement('div'); body.id = 'eventReturnBody'; body.className = 'event-return-body';
  const toggle = eventButton('Minimize', () => {
    const collapsed = !body.hidden;
    body.hidden = collapsed;
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', collapsed ? 'Expand event card' : 'Minimize event card');
    toggle.textContent = collapsed ? 'Expand' : 'Minimize';
  }, 'event-return-toggle');
  toggle.setAttribute('aria-controls', body.id); toggle.setAttribute('aria-expanded', 'true'); toggle.setAttribute('aria-label', 'Minimize event card');
  head.append(info, toggle);
  const prompt = para('event-return-prompt');
  const actions = document.createElement('div'); actions.className = 'event-return-actions';
  const guest = eventButton('Open the Guestbook', () => guestbook.open({ via: 'panel' }), 'event-return-primary');
  const nearify = document.createElement('span'); nearify.className = 'event-return-nearify'; nearify.hidden = true;
  const calendar = eventButton('Event calendar', () => desk.open('events'), 'event-return-calendar');
  actions.append(guest, nearify, calendar);
  body.append(prompt, actions); root.append(head, body);
  out.before(root);
  return { root, title, meta, prompt, nearify, key: null, linkKey: null };
}
function renderEventReturnCard(e, loading) {
  if (!returnCard) returnCard = buildEventReturnCard();
  const phase = e?.phase || (loading ? 'loading' : 'unavailable');
  const title = e ? e.title : loading ? 'Finding your event details…' : 'Event details unavailable';
  const meta = e ? ({
    after: 'Past event', during: 'Happening now', before: 'Upcoming event',
  }[phase] + ' · ' + e.when) : '';
  const prompt = e
    ? (phase === 'after' ? 'What ideas did the event spark? Share a thought in the community Guestbook.'
      : phase === 'during' ? 'Meet in person, then choose who to reconnect with in Nearify.'
      : 'Get ready to meet people in person.')
    : loading ? 'Feel free to explore the Clubhouse while we look.'
      : 'You can still keep the conversation going in the Guestbook or explore upcoming community events.';
  const key = JSON.stringify([phase, title, meta, prompt]);
  if (key !== returnCard.key) {
    returnCard.key = key;
    returnCard.root.dataset.phase = phase;
    returnCard.title.textContent = title;
    returnCard.meta.textContent = meta; returnCard.meta.hidden = !meta;
    returnCard.prompt.textContent = prompt;
  }
  // Only link to the exact verified public event. Leave the Guestbook and
  // calendar controls mounted so resolving the lookup never steals focus.
  const linkKey = JSON.stringify([e?.nearifyUrl, e?.nearifyLabel]);
  if (linkKey !== returnCard.linkKey) {
    returnCard.linkKey = linkKey;
    returnCard.nearify.hidden = !(e?.nearifyUrl && e?.nearifyLabel);
    returnCard.nearify.replaceChildren();
    if (!returnCard.nearify.hidden) returnCard.nearify.append(linkNode({ text: e.nearifyLabel + ' ↗', href: e.nearifyUrl }));
  }
}
function renderEventConversation() {
  if (!eventHandoff && (!conversationLine || !out.contains(conversationLine))) return;
  const events = real.events();
  const current = chooseEventConversation(events, eventHandoff);
  if (eventHandoff?.id && !current && !archiveStarted && events.status !== 'loading') {
    archiveStarted = true;
    loadArchivedNearifyEvent(eventHandoff).then(event => {
      archivedEvent = event;
      archiveSettled = true;
      renderEventConversation();
    });
  }
  // Resolve the handoff against public data only; don't show an unrelated event
  // or infer attendance from the link alone.
  if (eventHandoff) {
    const e = current || archivedEvent;
    const loading = !e && (events.status === 'loading' || (eventHandoff.id && !archiveSettled));
    renderEventReturnCard(e, loading);
    return;
  }
  // Ordinary Lounge visits retain the existing in-adventure conversation.
  const e = current;
  const summary = e
    ? (e.phase === 'after' ? `After ${e.title} · ${e.when}. What ideas did the event spark? Share a thought in the community Guestbook.`
      : e.phase === 'during' ? `Happening now: ${e.title} · ${e.when}. Meet in person; choose who to reconnect with in Nearify.`
      : `Coming up: ${e.title} · ${e.when}. Get ready to meet people in person.`)
    : 'Keep the conversation going in the Guestbook, or explore upcoming community events.';
  const key = JSON.stringify([summary, e?.nearifyUrl, e?.nearifyLabel]);
  if (key === conversationKey) return;
  conversationKey = key;
  const actions = [eventButton('Open the Guestbook', () => guestbook.open({ via: 'panel' })),
    document.createTextNode(' · '), eventButton('Event calendar', () => desk.open('events'))];
  if (e?.nearifyUrl && e.nearifyLabel) actions.unshift(linkNode({ text: e.nearifyLabel + ' ↗', href: e.nearifyUrl }), document.createTextNode(' · '));
  else if (!e || e.phase === 'after') actions.unshift(linkNode({ text: 'Your Nearify connections ↗', href: 'https://nearify.org/connections/' }), document.createTextNode(' · '));
  conversationLine.replaceChildren(document.createTextNode(summary + '\n'), ...actions);
}
function eventConversation() {
  // The pinned card already supplies the handoff conversation in every room.
  // The adventure transcript must not echo it on each Lounge arrival.
  if (eventHandoff) { renderEventConversation(); return; }
  conversationLine?.remove();
  conversationLine = para('rich event-conversation');
  conversationKey = null;
  append(conversationLine);
  renderEventConversation();
}
function renderHostGreeting() {
  if (!greetingText || !out.contains(greetingText)) return;
  const message = 'Make yourself at home. I can help you find something to do or a way to connect.';
  if (greetingText.textContent !== message) greetingText.textContent = message;
}
function hostGreeting() {
  const p = para('rich host-briefing');
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'k'; button.dataset.c = 'host'; button.textContent = 'HOST';
  greetingText = document.createElement('span');
  p.append(button, document.createTextNode(': '), greetingText);
  append(p);
  renderHostGreeting();
  if (eventHandoff) renderEventConversation();
}

/* ---------------- side panel */
/* ---------------- usage counts (consent first; see analytics.js) */
function renderUsage() {
  const box = $('#usageBox'); if (!box) return;
  const c = analytics.consent();
  const say = (t) => { for (const n of [$('#usageText'), $('#homeUsageText')]) if (n) n.textContent = t; };
  const excluded = analytics.excluded();
  $('#usageTest').textContent = analytics.testing() ? 'End testing mode' : 'Testing mode';
  $('#usageTest').setAttribute('aria-pressed', String(analytics.testing()));
  // The same two buttons in the adventure's panel and in Settings; the building only asks the first time.
  $('#homeAsk').hidden = !analytics.shouldAsk();
  for (const yes of document.querySelectorAll('[data-usage="yes"]')) {
    if (yes.closest('#homeAsk')) continue;
    yes.hidden = excluded || c === 'granted' || analytics.browserSaysNo();
    yes.textContent = c === 'denied' ? 'Turn on' : 'Allow anonymous counts';
  }
  for (const no of document.querySelectorAll('[data-usage="no"]')) {
    if (no.closest('#homeAsk')) continue;
    no.hidden = excluded ? c !== 'granted' : c !== 'granted' && !analytics.shouldAsk();
    no.textContent = c === 'granted' ? 'Turn off' : 'No thanks';
  }
  if (analytics.browserSaysNo()) say('Your browser asks sites not to track you, so the Clubhouse sends no usage counts.');
  else if (analytics.testing()) say('Testing mode: this browser sends no usage counts, even when signed out.');
  else if (real.identity().isAdmin) say('Admin activity is excluded from Clubhouse Insights. For signed-out testing, enable testing mode.');
  else if (excluded) say('Usage counts are unavailable while sign-in is unverified or this page is outside the live site.');
  else if (c === 'granted') say('Anonymous usage counts are on: rooms visited, home screen buttons pressed, and whether the Guestbook, Yarn Wall and Workshop get used. Never names, messages, relationships or what you type, and nothing while you explore privately.');
  else if (c === 'denied') say('Usage counts are off.');
  else say('Help us see which parts of the Clubhouse people choose to use? Anonymous counts on CharlestonHacks\' Google Analytics: rooms visited, home screen buttons pressed, and whether the Guestbook, Yarn Wall and Workshop get used. Never names, messages, relationships or what you type.');
}
function countUsage() {
  if (returningVisit === null) return;
  const id = real.identity();
  if (id.state === 'checking') return;
  analytics.visit({ returning: returningVisit, member: id.state === 'member' });
  if (home.playing()) analytics.room(game.state.room); // a room is visited in the adventure, not from the home screen
}
function renderSide() {
  const s = game.snapshot();
  // Lantern Hour is a display location, not a saved adventure or presence room.
  const inBackRoom = game.mode === 'lantern' || game.mode === 'lantern-shared';
  renderUsage(); countUsage();
  $('#stRoom').textContent = (inBackRoom ? 'The Back Room' : s.roomName) + (s.name ? '  ·  ' + s.name : '');
  $('#stScore').textContent = `Score ${s.score}/${s.max} · Moves ${s.moves}`;
  const rank = $('#stRank'); if (rank) rank.textContent = `Rank: ${s.rank}`;
  renderHostGreeting();
  renderEventConversation();
  arrivalUI.render();

  const id = real.identity();
  const idText = { member: `Signed in as ${id.name}`, checking: 'Checking sign-in…', 'no-profile': 'Signed in · no active member profile', disabled: 'Signed in · member features unavailable', unknown: 'Sign-in couldn\'t be checked', visitor: 'Visiting · not signed in' }[id.state];
  $('#who').textContent = idText;
  const signedIn = ['member', 'no-profile', 'disabled'].includes(id.state);
  $('#signinBox').hidden = !['visitor', 'unknown'].includes(id.state);
  $('#signinTop').hidden = $('#signinBox').hidden;
  $('#signoutRow').hidden = !signedIn;
  home.render({ identity: id, who: idText, returning: returningVisit === true || !!s.name });
  rooms.render();


  presenceUI.setRoom(s.room);
  const pres = presenceUI.snapshot();
  const live = pres.available && pres.status === 'visible';
  $('#realLegend').hidden = !live;
  const map = $('#map'); map.replaceChildren();
  const roomPurpose = { porch: 'Welcome', lobby: 'News & events', lounge: 'Connect', workshop: 'Build', sandbox: 'Experiment', roof: 'Discover' };
  s.rooms.forEach((r) => {
    // Real members who chose to be visible: a head count per room (names only in the panel, for your own room).
    const others = live && r.known ? (pres.counts[r.id] || 0) - (r.id === pres.shown ? 1 : 0) : 0;
    const here = !inBackRoom && r.id === s.room;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'rm' + (here ? ' here' : '') + (r.id === 'sandbox' ? ' wide' : '');
    b.disabled = !r.known; b.dataset.c = 'go to ' + (r.id === 'cellar' ? 'archive' : r.id);
    b.setAttribute('aria-label', (r.known ? r.name : 'Unknown room') + (here ? ', you are here' : '') + (others > 0 ? `, ${others} other ${others === 1 ? 'member' : 'members'} (real)` : '') + (r.chars.length ? ', characters: ' + r.chars.map((c) => c.name).join(', ') : ''));
    const n = document.createElement('span'); n.textContent = r.known ? r.name : '???'; b.appendChild(n);
    if (r.known && roomPurpose[r.id]) {
      const purpose = document.createElement('span');
      purpose.className = 'room-purpose'; purpose.textContent = roomPurpose[r.id];
      b.appendChild(purpose);
      b.setAttribute('aria-label', b.getAttribute('aria-label') + ', ' + roomPurpose[r.id]);
    }
    const line = document.createElement('span'); line.className = 'occ';
    if (here) { const me = document.createElement('i'); me.className = 'me'; me.textContent = '@'; line.appendChild(me); }
    r.chars.forEach((c) => { const i = document.createElement('i'); i.className = 'c-' + c.id; i.textContent = c.name[0]; i.title = c.name + ' (character)'; line.appendChild(i); });
    if (s.cat === r.id) { const i = document.createElement('i'); i.textContent = 'c'; i.title = 'Pixel the cat'; line.appendChild(i); }
    if (others > 0) { const i = document.createElement('i'); i.className = 'real-n'; i.textContent = '+' + others; i.title = `${others} other ${others === 1 ? 'member' : 'members'} here (real)`; line.appendChild(i); }
    b.appendChild(line); map.appendChild(b);
  });

  // The Back Room is an activity mode, not a presence room or a new engine exit.
  if (game.state.backroom || inBackRoom) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rm' + (inBackRoom ? ' here' : '');
    b.dataset.c = 'lantern hour';
    b.disabled = game.mode !== 'normal';
    b.setAttribute('aria-label', 'Back Room, behind the Lounge bookshelf' + (inBackRoom ? ', you are here' : ''));
    const n = document.createElement('span'); n.textContent = 'Back Room'; b.appendChild(n);
    const line = document.createElement('span'); line.className = 'occ';
    if (inBackRoom) { const me = document.createElement('i'); me.className = 'me'; me.textContent = '@'; line.appendChild(me); }
    b.appendChild(line);
    map.appendChild(b);
  }

  renderTrophies();
  $('#yarn').textContent = real.identity().state === 'member'
    ? 'Your private map of accepted connections and project teammates.'
    : 'Sign in to reconnect with people and projects. Character memories are separate.';
  presenceUI.render();
  if (desk.isOpen()) desk.render();
  if (theremin.isOpen() && (s.room !== 'sandbox' || game.mode !== 'normal')) theremin.close();
  if (mural.isOpen() && (s.room !== 'sandbox' || game.mode !== 'normal')) mural.close({ discard: true });
  $('#saveNote').textContent = !progress.available
    ? 'This browser isn\'t letting the Clubhouse save (private browsing or blocked site data). Your adventure ends when you close it.'
    : progress.owner ? `Early access. Your adventure saves in this browser for ${id.state === 'member' ? id.name : 'this account'}.` : 'Early access. Your adventure saves in this browser. Sign in to keep it with your account.';
  $('#snd').textContent = AU.on ? 'on' : 'off';
  $('#snd').setAttribute('aria-pressed', String(AU.on));
  $('#soundtrackName').textContent = VOICES[STYLE_VOICE[AU.choice.style]].name + ' · ' + AU.choice.bpm + ' BPM';
  updateMusicVolume();
  chips(s);
}

function chips(s) {
  const DN = { n: 'N', s: 'S', e: 'E', w: 'W', u: 'UP', d: 'DOWN', sw: 'SW', se: 'SE' };
  const talk = game.mode === 'normal' && socialUI.canTalk(); // real members here and you can talk
  const invitation = game.mode === 'normal' && s.room === 'lounge' && coop.invitation();
  const ws = game.mode === 'normal' ? workshopUI.chips(game.state.room) : [];
  const list = game.mode === 'normal' ? [...ws, ...(talk ? ['WAVE', 'SAY…'] : []), ...(s.room === 'lounge' ? ['LANTERN HOUR'] : []), ...(s.room === 'sandbox' ? ['MURAL STUDIO'] : []), ...(invitation ? ['JOIN LANTERN'] : []), 'LOOK', 'I', ...s.exits.map((k) => DN[k]), 'REAL', 'HINT', 'HELP'] : game.mode === 'cabinet' ? ['LOOK', 'HELP', 'QUIT'] : game.mode === 'lantern' ? ['LOOK', 'PANEL', 'OOH', 'YOUR CALL', 'TRY IT', 'READY', 'HELP', 'QUIT'] : game.mode === 'lantern-shared' ? (coop.phase() === 'forming' ? ['START', 'QUIT'] : ['LOOK', 'PANEL', 'OOH', 'YOUR CALL', 'TRY IT', 'WAIT', 'READY', 'HELP', 'QUIT']) : [];
  const root = $('#chips');
  const wasExpanded = !!root.querySelector('details')?.open;
  const progressive = game.mode === 'normal' && ['porch', 'lobby', 'lounge'].includes(s.room);
  let primary = list;
  let secondary = [];
  if (progressive) {
    const preferred = ['LOOK'];
    if (invitation) preferred.push('JOIN LANTERN');
    else if (talk) preferred.push('WAVE', 'SAY…');
    else if (s.room === 'lounge') preferred.push('LANTERN HOUR');
    const direction = s.exits.length ? DN[s.exits[0]] : null;
    if (direction) preferred.push(direction);
    if (['porch', 'lobby'].includes(s.room) && preferred.length < 3) preferred.push('HELP');
    const selected = new Set(preferred.slice(0, 3));
    primary = list.filter((c) => typeof c !== 'object' && selected.has(c));
    secondary = list.filter((c) => typeof c === 'object' || !selected.has(c));
  }
  const makeChip = (c) => {
    const b = document.createElement('button'); b.type = 'button';
    if (typeof c === 'object') { // Workshop chips: a command, or text to finish typing
      b.className = 'chip-ws'; b.textContent = c.label;
      if (c.fill) b.dataset.fill = c.fill; else b.dataset.c = c.c;
      return b;
    }
    if (c === 'SAY…') { b.className = 'chip-real'; b.dataset.say = '1'; b.textContent = 'SAY…'; b.setAttribute('aria-label', 'Say something to the real members here'); return b; }
    b.dataset.c = c.toLowerCase(); b.textContent = c === 'I' ? 'INVENTORY' : c === 'LANTERN HOUR' ? 'ENTER BACK ROOM' : c;
    if (c === 'WAVE' && talk) { b.className = 'chip-real'; b.setAttribute('aria-label', 'Wave to everyone here, real members included'); }
    return b;
  };
  const nodes = primary.map(makeChip);
  if (secondary.length) {
    const more = document.createElement('details');
    more.className = 'chip-more';
    more.open = wasExpanded;
    const summary = document.createElement('summary');
    summary.textContent = 'More commands';
    more.appendChild(summary);
    const listNode = document.createElement('div');
    listNode.className = 'chip-more-list';
    secondary.forEach((c) => listNode.appendChild(makeChip(c)));
    more.appendChild(listNode);
    nodes.push(more);
  }
  root.replaceChildren(...nodes);
}

/* ---------------- sound (generative, starts only on request) */
const SOUNDTRACK_KEY = 'ch:clubhouse:soundtrack:v1';
function savedSoundtrack() {
  try { return soundtrackChoice(JSON.parse(localStorage.getItem(SOUNDTRACK_KEY))); }
  catch (_) { return { ...DEFAULT_BEAT }; }
}
const AU = { ctx: null, on: false, choice: savedSoundtrack(), labOpen: false, revision: 0 };
function updateMusicVolume() {
  if (!AU.ctx || !AU.music) return;
  const room = game.state.room;
  AU.music.gain.setTargetAtTime(.55 * (room === 'lounge' ? 1 : ['cellar','roof','porch'].includes(room) ? .25 : .5), AU.ctx.currentTime, .4);
}
function selectSoundtrack(beat) {
  if (!validBeat(beat)) return;
  AU.choice = soundtrackChoice(beat);
  try { localStorage.setItem(SOUNDTRACK_KEY,JSON.stringify(AU.choice)); } catch (_) {}
  if (AU.on && !AU.labOpen && AU.ctx?.state === 'running') {
    if (!AU.track.start(AU.choice)) sound('off');
  }
  renderSide();
}
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);
function audioInit() {
  if (AU.ctx) return;
  const A = new (window.AudioContext || window.webkitAudioContext)(); AU.ctx = A;
  AU.master = A.createGain(); AU.master.gain.value = 0.5; AU.master.connect(A.destination);
  AU.music = A.createGain(); AU.music.gain.value = 0.3; AU.music.connect(AU.master);
  AU.track = createSoundtrack(A, { destination: AU.music });
  AU.fx = A.createGain(); AU.fx.gain.value = 0.6; AU.fx.connect(AU.master);
  const b = A.createBuffer(1, A.sampleRate * 2, A.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; AU.noise = b;
}
function tone(f, t, dur, type, vol, dest, att = 0.01) { const A = AU.ctx; const o = A.createOscillator(); const g = A.createGain(); o.type = type; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + att); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.connect(g); g.connect(dest || AU.music); o.start(t); o.stop(t + dur + 0.05); }
function nz(t, dur, vol, freq, type = 'highpass', dest) { const A = AU.ctx; const s = A.createBufferSource(); s.buffer = AU.noise; const f = A.createBiquadFilter(); f.type = type; f.frequency.value = freq; const g = A.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); s.connect(f); f.connect(g); g.connect(dest || AU.music); s.start(t, Math.random()); s.stop(t + dur + 0.02); }
function sound(what) {
  if (what === 'on') {
    const revision = ++AU.revision;
    try {
      audioInit(); AU.on = true; updateMusicVolume();
      Promise.resolve(AU.ctx.resume()).then(() => {
        if (revision !== AU.revision || !AU.on) return;
        if (AU.ctx.state !== 'running' || (!AU.labOpen && !AU.track.start(AU.choice))) {
          sound('off'); note('This browser could not start sound.'); return;
        }
        note('Sound on: ' + VOICES[STYLE_VOICE[AU.choice.style]].name + '. The jukebox is loudest in the lounge. SOUND OFF to mute.');
        renderSide();
      }).catch(() => { if (revision === AU.revision) { sound('off'); note('This browser blocked sound.'); } });
      renderSide();
    } catch (_) { AU.on = false; note('This browser blocked sound.'); renderSide(); }
    return;
  }
  if (what === 'off') {
    ++AU.revision; theremin.silence(); AU.on = false; AU.track?.stop();
    if (AU.ctx) Promise.resolve(AU.ctx.suspend()).catch(() => {});
    note('Sound off.'); renderSide(); return;
  }
  if (what === 'next') {
    const styles = Object.keys(BEAT_STYLES), style = styles[(styles.indexOf(AU.choice.style)+1)%styles.length];
    selectSoundtrack({ ...AU.choice, style, bpm: BEAT_STYLES[style].bpm });
    if (!AU.on) sound('on');
    else note('Jukebox: ' + VOICES[STYLE_VOICE[style]].name + '.');
    return;
  }
  if (!AU.on || !AU.ctx) return;
  const t = AU.ctx.currentTime;
  if (what === 'ding') [0, 4, 7, 12].forEach((n, i) => tone(mtof(72 + n), t + i * 0.08, 0.5, 'triangle', 0.06, AU.fx));
  if (what === 'tick') tone(1500 + Math.random() * 700, t, 0.03, 'square', 0.02, AU.fx);
  if (what === 'key') nz(t, 0.03, 0.05, 2500, 'bandpass', AU.fx);
  if (what === 'hiss') nz(t, 1.2, 0.08, 3000, 'highpass', AU.fx);
}
// Playing the Theremin is an explicit, separate audio gesture. Quiet the
// ambient soundtrack while its field is open, then restore the existing setting.
const theremin = createTheremin({
  slot: () => progress.key,
  onSoundtrack: selectSoundtrack,
  onOpenChange: open => {
    AU.labOpen = open;
    if (!AU.ctx) return;
    AU.master.gain.setTargetAtTime(open ? 0 : .5, AU.ctx.currentTime, .025);
    if (open) AU.track.stop();
    else if (AU.on && AU.ctx.state === 'running' && !AU.track.start(AU.choice)) sound('off');
  },
});
window.addEventListener('pagehide', () => { ++AU.revision; AU.on = false; AU.track?.stop(); if (AU.ctx) Promise.resolve(AU.ctx.suspend()).catch(() => {}); });
// The mural reads and commits only the local adventure; each completed stroke
// uses the same revision guard as the command line (never an independent save).
const mural = createMuralStudio({
  commit: (expected, next, undo) => {
    if (catchUp()) return { status: 'stale', rows: game.state.mural.slice() };
    return game.editMural(expected, next, undo);
  },
  onChange: () => renderSide(),
});
function effect(fx) {
  if (reduceMotion()) return;
  if (fx === 'disco') { document.body.classList.add('disco'); setTimeout(() => document.body.classList.remove('disco'), 6000); }
  if (fx === 'flicker') { document.body.classList.add('flicker'); setTimeout(() => document.body.classList.remove('flicker'), 1200); }
  if (fx === 'confetti') {
    const pre = document.createElement('pre'); pre.setAttribute('aria-hidden', 'true');
    const cls = Object.values(MURAL).slice(1);
    for (let r = 0; r < 3; r++) { for (let i = 0; i < 40; i++) { const s = document.createElement('span'); s.className = cls[Math.floor(Math.random() * cls.length)]; s.textContent = '*~+o.:'[Math.floor(Math.random() * 6)]; pre.appendChild(s); } pre.appendChild(document.createTextNode('\n')); }
    append(pre);
  }
}

/* ---------------- boot */
let offeredName = false;
// Whose adventure is showing follows the signed-in account. 'checking' and 'unknown' keep the current one.
function followAccount() {
  const id = real.identity();
  if (!['member', 'no-profile', 'disabled', 'visitor'].includes(id.state)) return;
  switchSlot(id.state === 'visitor' ? null : (id.userId || null));
}
function switchSlot(next) {
  if (slotKey(next) === progress.key) return;
  // Loading an unnamed adventure prints the member prompt in engine.boot().
  // Only offer it here if identity resolves later or the guest slot is kept.
  offeredName = false;
  clearRealLog(); // another person's view of who was here doesn't carry over
  // Members-only Innovation Engine lists, idea card and pending confirmations don't carry over either.
  out.querySelectorAll('.ws').forEach((p) => p.remove());
  workshopUI.reset();
  yarnWall.reset(); // another account's real yarn never carries over
  rooms.reset(); // nor the home screen's rooms
  guestbook.reset(); // nor an open Guestbook or a typed SIGN waiting for POST IT
  theremin.close(); // finish the previous slot's local take before switching
  mural.close({ discard: true }); // never move an unfinished brush stroke into another account
  game.flush(); // keep the current adventure in its own slot first
  if (next && !progress.owner) {
    const kept = progress.claimGuest(next);
    const saved = progress.setOwner(next);
    if (kept) { note('You\'re signed in. This adventure is now saved for your account in this browser.'); return; }
    offeredName = real.identity().state === 'member';
    game.load(saved, saved ? 'You\'re signed in. Here\'s the adventure saved for this account in this browser. The one you were playing is kept for when you\'re signed out.' : 'You\'re signed in. Starting a fresh adventure for this account.');
    return;
  }
  const saved = progress.setOwner(next);
  offeredName = real.identity().state === 'member';
  game.load(saved, next ? 'Switched accounts. Showing the adventure saved for this account in this browser.' : 'Signed out. Your adventure stays saved for your account; sign in to pick it up again.');
}

let newsletterDesk;
const real = createReal({ onChange: (what) => {
  if (what === 'identity-checking') { yarnWall.suspend(); }
  if (what === 'identity') { trophies.identityChanged(); followAccount(); guestbook.identityChanged(); yarnWall.identityChanged(); rooms.identityChanged(); resumeContinuationIfReady(); }
  renderSide();
  if (newsletterDesk && ['events', 'news', 'needs', 'github'].includes(what)) newsletterDesk.render();
  const id = real.identity();
  if (what === 'identity' && !offeredName && game.mode === 'name' && id.state === 'member') {
    offeredName = true;
    note(`(You're signed in as ${id.name}. Type YES to use your first name, or type another name. It's only used inside this game.)`);
  }
} });
newsletterDesk = createNewsletterDesk({
  snapshot: () => ({ events: real.events(), news: real.news(), needs: real.needs(), github: real.github() }),
  identity: () => real.identity(),
  refreshPublicSources: () => real.refreshNewsletterSources(),
  getClient: async () => (await import('/assets/js/supabaseClient.js?v=20261228h')).supabase,
});
$('#newsletterDeskOpen').addEventListener('click', () => newsletterDesk.open());
// Opt-in only for this signed-in browser tab. No milestone state is saved.
const trophies = createTrophyCase({
  identity: () => real.identity(),
  getClient: async () => (await import('/assets/js/supabaseClient.js?v=20261228h')).supabase,
  onChange: () => renderTrophies(),
});
let lastTrophyView, lastTrophyIdentity;
function renderTrophies() {
  const snapshot = trophies.snapshot(), status = snapshot.status, id = real.identity();
  if (snapshot === lastTrophyView && id.state === lastTrophyIdentity) return;
  lastTrophyView = snapshot; lastTrophyIdentity = id.state;
  const visible = status !== 'hidden';
  $('#trophyShow').hidden = visible || id.state !== 'member';
  $('#trophySignin').hidden = visible || !['visitor', 'unknown'].includes(id.state);
  $('#trophyRefresh').hidden = !visible || status === 'loading';
  $('#trophyHide').hidden = !visible;
  $('#trophyNote').textContent = status === 'hidden'
    ? 'Your real milestones from Innovation Engine and permitted Nearify activity. Show them privately for this visit.'
    : status === 'loading' ? 'Checking your account’s milestones…'
    : status === 'unavailable' ? 'Your milestones could not be checked. Try refreshing.'
    : 'Only you can see these. Based on current records, not game points or a leaderboard.';
  const box = $('#case'); box.replaceChildren();
  if (status !== 'ready') return;
  for (const t of snapshot.items) {
    const row = document.createElement('div'); row.className = 'trophy-row' + (t.status === 'earned' ? ' got' : '');
    const title = document.createElement('div'); title.className = 'trophy-name';
    title.textContent = (t.status === 'earned' ? '◆ ' : '◇ ') + t.title;
    const detail = document.createElement('div'); detail.className = 'legend';
    detail.textContent = t.status === 'earned' ? t.description :
      t.status === 'next' ? t.description.replace(/\.$/, '') + ' — not yet recorded.' :
      t.status === 'not-enabled' ? 'No accepted Innovation Engine connection recorded. Nearify relationship context is optional.' :
      'Could not verify this milestone.';
    row.append(title, detail);
    if (t.status === 'next' || t.status === 'not-enabled') row.appendChild(linkNode({ text: t.action, href: t.href }));
    if (t.nearifyHref && ['next', 'not-enabled'].includes(t.status)) { row.appendChild(document.createTextNode(' · ')); row.appendChild(linkNode({ text: 'Nearify connections', href: t.nearifyHref })); }
    box.appendChild(row);
  }
}
function openTrophies() {
  if (window.matchMedia('(max-width: 860px)').matches) togglePanel(true);
  $('#trophyBox').open = true;
  $('#trophyBox').scrollIntoView({ block: 'nearest' });
  $('#trophyTitle').focus({ preventScroll: true });
}
$('#trophyShow').addEventListener('click', () => trophies.show());
$('#trophyRefresh').addEventListener('click', () => trophies.refresh());
$('#trophyHide').addEventListener('click', () => trophies.hide());
// The Member Desk (desk-ui.js): every member service, without playing. Opened from the status bar,
// the panel, the DESK command, the lobby's member desk, and /clubhouse/#desk.
$('#deskOpenPanel').addEventListener('click', () => { if (window.matchMedia('(max-width: 860px)').matches) togglePanel(false); desk.open(); });

// Real members arriving and leaving, told in the adventure. Memory only: never saved.
const story = createPresenceStory();
// Usage counts (analytics.js): only after the visitor says yes, never while exploring privately,
// fixed events only. Created first so every feature can report what was used (never content).
// Until presence is ready, treat the visitor as private: nothing is sent.
const analytics = createAnalytics({
  isPrivate: () => { try { return presenceUI.isPrivate(); } catch (_) { return true; } },
  isInternal: () => identityExcluded(real.identity()),
  // Who is using the page, compared in this browser only (never sent): a different person gets a fresh counting id.
  who: () => { const id = real.identity(); if (!['member', 'no-profile', 'disabled', 'visitor'].includes(id.state)) return undefined; return id.state === 'visitor' ? 'visitor' : 'account:' + (id.userId || ''); },
});
const count = (name, params) => analytics.track(name, params);
let returningVisit = null; // set once the saved adventure (if any) is loaded
// WAVE / SAY between visible members in the same room (social-ui.js). Memory only: never saved.
const socialUI = createSocialUI({
  out, append, note,
  presence: () => presenceUI,
  identity: () => real.identity(),
  onChange: () => renderSide(),
});
// The Lantern Hour with other members (coop.js). Off unless COOP_ENABLED, or when the page is opened with
// ?coop=1 (local integration testing and the supervised pilot). The server decides who may take part: its
// switch starts off, and once on it admits only the members on its pilot list; everyone else is told it's off.
const COOP_OPT_IN = new URLSearchParams(location.search).get('coop') === '1';
const coop = createCoop({
  enabled: COOP_ENABLED || COOP_OPT_IN,
  call: (fn, args) => presenceUI.call(fn, args),
  syncNow: () => presenceUI.syncNow(),
  room: () => game.state.room,
  print: (text, cls) => { print({ kind: 'text', text, cls }); renderSide(); },
});
// The Workshop: real Innovation Engine projects, opportunities, skills and collaborators (workshop-ui.js).
const workshopUI = createWorkshopUI({
  append,
  identity: () => real.identity(),
  getClient: async () => (await import('/assets/js/supabaseClient.js?v=20261228h')).supabase,
  presence: () => presenceUI,
  social: () => socialUI,
  lastIdea: () => (game.state.flags && game.state.flags.lastIdea) || '',
  needsCount: () => real.needs().items.length,
  onChange: () => renderSide(),
  onEvent: count,
  onSignInIntent: (intent) => saveContinuation(intent),
});
// The Yarn Wall: fictional friendships and accepted Innovation Engine connections (yarnwall-view.js).
const yarnWall = createYarnWall({
  getClient: async () => (await import('/assets/js/supabaseClient.js?v=20261228h')).supabase,
  identity: () => real.identity(),
  game: () => ({ characters: CHARACTERS.map((c) => ({ id: c.id, name: c.name })), yarn: game.state.yarn || {}, room: game.state.room }),
  run: (c) => run(c),
});
// The Guestbook: the BBS's general board, read and signed here (guestbook-view.js). Kept, unlike room talk.
const guestbook = createGuestbook({
  append,
  identity: () => real.identity(),
  getClient: async () => (await import('/assets/js/supabaseClient.js?v=20261228h')).supabase,
  run: (c) => run(c),
  onSignIn: () => showSignIn(true),
  onEvent: count,
});
// The rooms of the home screen's building: the same data, without the adventure around it (rooms.js).
const rooms = createRooms({
  identity: () => real.identity(),
  events: () => real.events(),
  needs: () => real.needs(),
  getClient: async () => (await import('/assets/js/supabaseClient.js?v=20261228h')).supabase,
  onEvent: count,
});
function narrate() {
  const snap = presenceUI.snapshot();
  // Hidden (by choice or after 5 minutes away), refused, signed out or switched account:
  // take other members' names out of this window too. A connection outage is not one of these.
  if (!snap.available || ['off', 'idle', 'refused', 'unavailable'].includes(snap.status)) clearRealLog();
  story.observe(snap, game.state.room).forEach((parts) => print({ kind: 'rich', parts, cls: 'amb real-line' }));
}
function clearRealLog() {
  const shown = out.querySelectorAll('.has-real');
  if (!shown.length) return;
  shown.forEach((p) => p.remove());
  story.reset();
  socialUI.reset();
  note('(Real members\' names were cleared from this window.)');
}
const presenceUI = createPresenceUI({
  getRoom: () => game.state.room,
  roomName: (id) => (game.snapshot().rooms.find((r) => r.id === id) || {}).name || id,
  identity: () => real.identity(),
  onChange: () => { renderSide(); narrate(); },
  social: { args: () => socialUI.args(), onData: (d) => socialUI.onData(d), interval: () => socialUI.interval() },
  coop,
});
/* ---------------- account: sign in, sign out, return (account.js) */
const account = createAccount();
let guestbookSignIn = false;
function authNote(text) { for (const n of document.querySelectorAll('#authNote, #homeAuthNote')) { n.textContent = text || ''; n.hidden = !text; } }
async function startSignIn(provider) {
  if (!PROVIDERS[provider]) return;
  document.querySelectorAll('[data-auth]').forEach((b) => { b.disabled = true; });
  authNote(`Opening ${PROVIDERS[provider]} sign-in… Your adventure is saved and you'll come straight back here.`);
  try { rememberEventHandoff(window.sessionStorage, eventHandoff); rememberGuestbookReturn(window.sessionStorage, guestbookSignIn); } catch (_) {}
  home.rememberForSignIn();
  const r = await account.signIn(provider);
  if (!r.ok) {
    try { rememberEventHandoff(window.sessionStorage, null); rememberGuestbookReturn(window.sessionStorage, false); } catch (_) {}
    document.querySelectorAll('[data-auth]').forEach((b) => { b.disabled = false; });
    authNote('Sign-in could not start. Please try again.');
  }
}
async function signOut() {
  trophies.hide();
  yarnWall.reset();
  const btn = $('#signoutBtn');
  btn.disabled = true; btn.textContent = 'Signing out…';
  const r = await account.signOut(() => presenceUI.beforeSignOut());
  btn.disabled = false; btn.textContent = 'Sign out';
  authNote(r === 'signed-out' ? 'Signed out. Your adventure is still saved in this browser.' : 'Sign-out failed. Please try again.');
  if (r === 'signed-out') note('You\'re signed out. Your adventure is still saved in this browser.');
}
function showSignIn(fromGuestbook = false) {
  guestbookSignIn = fromGuestbook === true;
  if (!home.playing()) { home.go('account'); return; }
  if (window.matchMedia('(max-width: 860px)').matches) togglePanel(true);
  const first = document.querySelector('#signinBox [data-auth]');
  if (first) { first.scrollIntoView({ block: 'center' }); first.focus(); }
}
document.querySelectorAll('[data-auth]').forEach((b) => b.addEventListener('click', () => startSignIn(b.dataset.auth)));
$('#signoutBtn').addEventListener('click', signOut);
$('#signinTop').addEventListener('click', showSignIn);

const bulletinBoard = createBulletinBoardView({ onOpen: () => count('bulletin_board_open') });
const game = createGame({
  io: { print, sound, effect, hostGreeting, eventConversation, trophies: { open: openTrophies }, social: socialUI, workshop: workshopUI, coop, desk, theremin, mural, bulletinboard: bulletinBoard,
    yarnwall: { ...yarnWall, open: (via = 'command') => { const listOnly = via === 'text'; if (listOnly) via = 'command'; count('yarn_wall_open', { via }); return yarnWall.open({ listOnly }); } },
    guestbook, activity: (activity, step) => count('coop_activity', { activity, step }),
    account: (action, provider) => (action === 'signin' ? (provider ? startSignIn(provider) : showSignIn()) : signOut()) },
  store,
  real: { ...real, presence: () => presenceUI.snapshot() },
});
const arrivalUI = createArrivalUI({
  root: $('#arrivalRail'),
  read: () => ({ room: game.state.room, mode: game.mode, eventHandoff: !!eventHandoff, events: real.events(), member: real.identity().state === 'member' }),
  actions: {
    events: () => desk.open('events'),
    guide: (intent) => desk.open('guide', intent),
    newsletters: () => bulletinBoard.open(),
    guestbook: () => guestbook.open({ via: 'panel', compose: true }),
    run,
  },
});
// The desk itself started first (desk-boot.js), so it works even if the adventure doesn't; this connects it.
desk.connect({
  identity: () => real.identity(),
  events: () => real.events(),
  needs: () => real.needs(),
  workspaceHref,
  canWalk: () => game.mode === 'normal',
  run: (c) => { if (c === 'guestbook' && !home.playing()) guestbook.open({ via: 'panel' }); else run(c); },
  onSignOut: () => signOut(),
});
// First visit or returning: whether this browser already had an adventure when the page opened.
returningVisit = !!game.state.name;


let continuationPrompted = false;
function resumeContinuationIfReady() {
  const intent = readContinuation();
  if (!intent) return;
  const state = real.identity().state;
  if (state === 'member') {
    if (game.mode !== 'normal') {
      if (!continuationPrompted) note('Your collaborator search is saved. Finish the Clubhouse introduction first; HOST will continue automatically.');
      continuationPrompted = true;
      return;
    }
    clearContinuation();
    continuationPrompted = false;
    note('HOST kept your collaborator search while you signed in. Here are the visible members who list exact or related skills.');
    const command = continuationCommand(intent);
    if (command) run(command);
  } else if (state === 'no-profile' && !continuationPrompted) {
    continuationPrompted = true;
    note('Your collaborator search is saved for this tab. Finish your active member profile in Innovation Engine, then return here and HOST will continue.');
  }
}
function run(text) {
  home.go('play'); // commands belong to the adventure, wherever they were started
  sound('key');
  // A tab left open (asleep, or it missed an update) catches up first, so the move
  // isn't applied to an old adventure or typed into a new game by mistake.
  if (catchUp()) { note('(That move was not made. Type it again if you still want it.)'); return; }
  game.run(text); renderSide();
  if (game.mode === 'normal') resumeContinuationIfReady();
}
const history = []; let hi = 0;
cmd.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { const v = cmd.value; cmd.value = ''; if (v.trim()) { history.push(v); hi = history.length; } run(v); }
  else if (e.key === 'ArrowUp' && hi > 0) { hi--; cmd.value = history[hi] || ''; e.preventDefault(); }
  else if (e.key === 'ArrowDown' && hi < history.length) { hi++; cmd.value = history[hi] || ''; }
});
document.addEventListener('click', (e) => {
  if (e.target.closest('button[data-say]')) { cmd.value = 'say '; cmd.focus(); cmd.setSelectionRange(4, 4); return; }
  const fill = e.target.closest('button[data-fill]');
  if (fill) { cmd.value = fill.dataset.fill; cmd.focus(); cmd.setSelectionRange(cmd.value.length, cmd.value.length); return; }
  const b = e.target.closest('button[data-c]');
  if (!b) return;
  if (b.closest('#side') && window.matchMedia('(max-width: 860px)').matches) togglePanel(false);
  if (b.closest('#out') || b.closest('#chips')) run(b.dataset.c);
  else { sound('key'); game.meta(b.dataset.c); renderSide(); }
  if (finePointer && !theremin.isOpen() && !mural.isOpen() && !guestbook.isOpen()) cmd.focus();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.body.classList.contains('panel-open')) { togglePanel(false); $('#panelBtn').focus(); return; }
  if (home.playing() && document.activeElement === document.body && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) cmd.focus();
});
$('#snd').addEventListener('click', () => sound(AU.on ? 'off' : 'on'));
document.querySelectorAll('[data-usage="yes"]').forEach((b) => b.addEventListener('click', () => { analytics.set('granted'); renderUsage(); countUsage(); }));
document.querySelectorAll('[data-usage="no"]').forEach((b) => b.addEventListener('click', () => { analytics.set('denied'); renderUsage(); }));
$('#usageTest').addEventListener('click', () => { analytics.setTesting(!analytics.testing()); renderUsage(); countUsage(); });
$('#guestbookOpen').addEventListener('click', () => { if (window.matchMedia('(max-width: 860px)').matches) togglePanel(false); guestbook.open({ via: 'panel' }); });
$('#yarnOpen').addEventListener('click', () => { if (window.matchMedia('(max-width: 860px)').matches) togglePanel(false); count('yarn_wall_open', { via: 'panel' }); yarnWall.open(); });
$('#newGame').addEventListener('click', () => { if (window.matchMedia('(max-width: 860px)').matches) togglePanel(false); game.meta('new game'); renderSide(); if (finePointer) cmd.focus(); });
// Save when the page is hidden or closed (phones often close tabs without warning).
function catchUp() {
  const n = progress.newer();
  if (!n) return false;
  mural.close({ discard: true });
  game.load(n.state, n.state ? 'Your adventure moved on in another tab, so this one caught up.' : 'A new game was started in another tab.');
  renderSide();
  return true;
}
document.addEventListener('visibilitychange', () => { if (document.hidden) game.flush(); else catchUp(); });
window.addEventListener('pagehide', () => game.flush());
window.addEventListener('pageshow', (e) => { if (e.persisted) catchUp(); }); // back/forward cache
// Signed in, out or as someone else in another tab: change save slot here at once, so this
// tab never keeps showing (or saving) one account's adventure while another is signed in.
window.addEventListener('storage', (e) => {
  if (e.key !== 'supabase.auth.token' && e.key !== null) return;
  switchSlot(storedUserId(window.localStorage));
  renderSide();
});
// Another tab saved this adventure: catch up instead of overwriting it later.
progress.watch(window, (saved) => { mural.close({ discard: true }); game.load(saved, saved ? 'Your adventure moved on in another tab, so this one caught up.' : 'A new game was started in another tab.'); renderSide(); });
function togglePanel(open) {
  const on = open === undefined ? !document.body.classList.contains('panel-open') : open;
  document.body.classList.toggle('panel-open', on);
  $('#panelBtn').setAttribute('aria-expanded', String(on));
  if (on) $('#side').focus();
}
$('#panelBtn').addEventListener('click', () => togglePanel());

setInterval(() => { if (!document.hidden && home.playing()) { game.ambient(); renderSide(); } }, 30000);
game.boot();
renderSide();
// Start something in the adventure from the home screen. Anything already going on there is left first,
// except a shared round, which only its player should leave.
function playFromHome(command, room) {
  home.go('play');
  if (!command || game.mode === 'lantern-shared') return;
  if (command === 'lantern hour' && ['name', 'tags', 'lantern'].includes(game.mode)) { if (game.mode !== 'lantern') run(command); return; }
  game.dropQuestion(); // whatever is typed at an open question becomes its answer, 'quit' included
  for (let i = 0; i < 3 && game.mode !== 'normal'; i++) run(game.mode === 'name' ? 'enter' : game.mode === 'tags' ? 'skip' : 'quit');
  if (game.mode !== 'normal') return;
  if (room && game.state.room !== room) run('go to ' + room);
  run(command);
}
home.connect({
  count,
  room: (view) => rooms.enter(view),
  newsletters: () => bulletinBoard.open(),
  yarn: () => { count('yarn_wall_open', { via: 'panel' }); yarnWall.open(); },
  signOut: () => signOut(),
  play: playFromHome,
  entered: () => { renderSide(); out.scrollTop = out.scrollHeight; if (finePointer) cmd.focus(); else $('#homeBtn').focus({ preventScroll: true }); },
});
(async () => {
  // Finish a sign-in that returned here, then start the live parts.
  const result = await account.completeFromUrl();
  let returnToGuestbook = false;
  try { returnToGuestbook = takeGuestbookReturn(window.sessionStorage, result); } catch (_) {}
  if (result === 'signed-in') { authNote('Signed in. Welcome back.'); note('You\'re signed in. Welcome back to the Clubhouse.'); }
  if (result === 'failed') authNote('Sign-in could not be completed. Please try again.');
  if (result === 'cancelled') authNote('Sign-in was cancelled.');
  await real.start();
  presenceUI.start();
  resumeContinuationIfReady();
  if (returnToGuestbook) guestbook.open({ via: 'panel' });
})();
if (finePointer && home.playing()) cmd.focus();
