// Run from the repo root: node --test tests/clubhouse.test.mjs
// Synthetic fixtures only. No network, no production data.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { createGame, CHARACTERS, CHARACTER_MARK, DOORS, MAX_POINTS, TREASURES } from '../clubhouse/engine.js';
import { safeHttps, validNeed, validNews, identityFrom, nearifyLabel, nearifyEventRef, nearifyEventAction, nearifyHandoff, eventHandoffFragment, rememberWorkspaceEvent, takeWorkspaceEvent, eventConversation, isNewsletterInfrastructureUpdate, isSubstantiveCommunityBuild } from '../clubhouse/real-core.js';
import { archivedEventCard, loadArchivedNearifyEvent, rememberEventHandoff, takeEventHandoff, isCharlestonHacksEvent as archivePartnerEvent } from '../clubhouse/nearify-archive.js';
import { parse as parseWorkshop, unclaimedProjects } from '../clubhouse/workshop.js';
import { buildAmaPrompt, safeNewsletterLink, canonicalNewsletterUrl, filterPreviouslyPublishedStories, validDevpostProject, isNewsletterEventInWindow, NEWSLETTER_EVENT_WINDOW_DAYS, curateNewsletterSources } from '../clubhouse/newsletter-editor.js';
import { normalizeNewsletterItems, validateNewsletterDraft, buildNewsletterPrompt } from '../supabase/functions/newsletter-generate/core.js';
import { createNewsletterHandler } from '../supabase/functions/newsletter-generate/handler.js';
import { collectRegionalNews } from '../supabase/functions/newsletter-regional-sources/core.js';
import { createRegionalNewsHandler } from '../supabase/functions/newsletter-regional-sources/handler.js';
import { createNewsletterHistoryHandler } from '../supabase/functions/newsletter-history/handler.js';

function seeded(seed = 7) { let s = seed; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }

function harness({ identity = { state: 'visitor', name: '' }, events, needs, refreshNeeds, news, presence, saved = null, now = Date.parse('2026-12-14T15:00:00Z'), io = {}, random = seeded() } = {}) {
  const printed = [];
  let stored = saved;
  const store = { load: () => (stored ? JSON.parse(JSON.stringify(stored)) : null), save: (s) => { stored = JSON.parse(JSON.stringify(s)); }, clear: () => { stored = null; } };
  const snap = {
    identity: () => identity,
    events: () => events || { status: 'unavailable', featured: null, others: [] },
    needs: () => (typeof needs === 'function' ? needs() : needs) || { status: 'unavailable', items: [] },
    ...(refreshNeeds ? { refreshNeeds } : {}),
    news: () => news || { status: 'unavailable', items: [] },
    ...(presence ? { presence: () => presence } : {}),
  };
  let t = now;
  const game = createGame({ io: { ...io, print: (i) => printed.push(i) }, store, real: snap, random, now: () => t, clockHour: () => 10 });
  const text = () => printed.map((i) => i.text || (i.parts ? i.parts.map((p) => (typeof p === 'string' ? p : p.text)).join('') : '') || '').join('\n');
  const take = () => { const s = text(); printed.length = 0; return s; };
  return { game, printed, text, take, run: (c) => game.run(c), stored: () => stored, advance: (ms) => { t += ms; }, setIdentity: (i) => { identity = i; } };
}

function begin(h, name = 'sam') { h.game.boot(); h.run(name); h.run('1 2'); h.take(); }

test('the collaborator-search continuation is tab-local and restored only after an active profile is verified', () => {
  const app = readFileSync(new URL('../clubhouse/app.js', import.meta.url), 'utf8');
  assert.match(app, /onSignInIntent: \(intent\) => saveContinuation\(intent\)/);
  assert.match(app, /if \(state === 'member'\) \{[\s\S]*?clearContinuation\(\)/);
  assert.match(app, /if \(what === 'identity'\).*resumeContinuationIfReady\(\)/);
  assert.doesNotMatch(app, /localStorage\.setItem\([^)]*continuation/i);
});

test('The Unclaimed tray only surfaces active projects with no teammates beyond their creator', () => {
  const projects = [
    { id: 'a', title: 'Waiting idea', creatorId: 'owner-a', teamIds: ['owner-a'], status: 'active' },
    { id: 'b', title: 'Already has a teammate', creatorId: 'owner-b', teamIds: ['owner-b', 'member-b'], status: 'active' },
    { id: 'c', title: 'Closed', creatorId: 'owner-c', teamIds: ['owner-c'], status: 'closed' },
    { id: 'd', title: 'Unknown membership', creatorId: 'owner-d', status: 'active' },
    { id: 'e', title: 'Creator missing', teamIds: [], status: 'active' },
  ];
  assert.deepEqual(unclaimedProjects(projects).map((p) => p.id), ['a']);
  assert.deepEqual(parseWorkshop('unclaimed').cmd, 'unclaimed');
  assert.deepEqual(parseWorkshop('unclaimed ideas').cmd, 'unclaimed');
});

test('character discovery is reached from an in-room conversation or a direct question, not remotely', () => {
  const calls = [];
  const io = { workshop: { command: () => null, discover: (character, options) => calls.push({ character, ...options }) } };
  const h = harness({ io, saved: { v: 1, name: 'Sam', room: 'lobby', npc: { ama: { room: 'lobby' }, maya: { room: 'workshop' } } } });
  h.run('talk to ama');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].character.id, 'ama');
  assert.equal(calls[0].automatic, true);
  assert.equal(calls[0].current(), true);
  assert.match(h.text(), /Ama◇/);
  h.run('look');
  assert.equal(calls[0].current(), false, 'a new command invalidates the delayed tip');
  // Restore the room fixture, in case the normal TALK move caused the character to wander.
  h.game.load({ v: 1, name: 'Sam', room: 'lobby', npc: { ama: { room: 'lobby' }, maya: { room: 'workshop' } } });
  h.run('ask ama about lost + found');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].automatic, false);
  assert.equal(calls[1].current(), true);
  h.run('ask maya about unclaimed');
  assert.equal(calls.length, 2, 'the character must be in the room');
  assert.equal(calls[1].current(), false);
});

test('Lost + Found returns reveal character stories and keep track of objects still out', () => {
  const saved = { v: 1, name: 'Sam', room: 'lobby', npc: { june: { room: 'lounge' } } };
  const h = harness({ saved });
  h.run('x box');
  assert.match(h.text(), /6 items are still waiting here/);
  h.take();

  h.run('search box');
  assert.match(h.text(), /one red sneaker with an NFC tag in the laces/);
  h.take();
  h.run('take red sneaker');
  assert.match(h.text(), /Taken/);
  h.take();

  h.run('w');
  h.take();
  h.run('give red sneaker to june');
  assert.match(h.text(), /NFC tag still points to a tiny modem recording Bit/);
  assert.match(h.text(), /Ask June◇ about sneaker/);
  assert.ok(h.game.state.returned.includes('lost0'));
  h.take();

  h.run('ask june about sneaker');
  assert.match(h.text(), /first night this place opened/);
  h.take();

  h.run('e');
  h.take();
  h.run('x box');
  assert.match(h.text(), /5 items are still waiting here/);
  assert.doesNotMatch(h.text(), /one item is out in the Clubhouse/);
});

test('onboarding asks for a name and labels the fiction', () => {
  const h = harness();
  h.game.boot();
  assert.match(h.text(), /What should the characters call you/);
  h.run('Sam <script>');
  h.run('3 4');
  const s = h.text();
  assert.match(s, /Nice to meet you, Sam script/);
  assert.match(s, /Everyone you'll meet in here is a character/);
  assert.equal(h.game.state.name, 'Sam script');
  assert.deepEqual(h.game.state.tags, ['ai', 'web']);
});

test('ENTER skips both personalization questions without using the account name', () => {
  const h = harness({ identity: { state: 'member', name: 'Ada Lovelace' } });
  h.game.boot();
  assert.match(h.text(), /\[\[ENTER\|enter\]\]/);
  h.run('enter');
  assert.equal(h.game.mode, 'normal');
  assert.equal(h.game.state.name, 'guest');
  assert.deepEqual(h.game.state.tags, []);
  assert.match(h.text(), /Front Porch/);
  h.run('n');
  assert.equal(h.game.state.room, 'lobby');
});

test('a signed-in member can use their first name, and only by choice', () => {
  const h = harness({ identity: { state: 'member', name: 'Ada Lovelace' } });
  h.game.boot();
  assert.match(h.text(), /signed in as Ada Lovelace/);
  h.run('yes');
  assert.equal(h.game.state.name, 'Ada');
  const v = harness({ identity: { state: 'visitor', name: '' } });
  v.game.boot(); v.run('yes');
  assert.equal(v.game.state.name, 'yes');
});

test('every character name shown to the player carries the fictional marker', () => {
  const h = harness();
  begin(h);
  const cmds = ['n', 'talk to ama', 'ask ama about nearify', 'who', 'w', 'talk to june', 'order sweet tea', 'give tea to june', 'yarn', 'x card', 'n', 'talk to rosa', 'talk to bit', 'se', 'x benches', 'join tide line', 'talk to maya', 'w', 'talk to host', 'hint', 'help'];
  cmds.forEach((c) => h.run(c));
  for (let i = 0; i < 30; i++) h.run('wait');
  const s = h.text();
  for (const p of CHARACTERS) {
    const bare = new RegExp(`\\b${p.name}\\b(?!${CHARACTER_MARK})`, 'g');
    const offenders = (s.match(new RegExp(`[^\\n]*\\b${p.name}\\b(?!${CHARACTER_MARK})[^\\n]*`, 'g')) || [])
      .filter((line) => !/^> /.test(line) && !/(follow|talk to|ask) /i.test(line.replace(/\[\[.*?\|.*?\]\]/g, '')));
    assert.deepEqual(offenders, [], `${p.name} appeared without ${CHARACTER_MARK}`);
    void bare;
  }
});

test('the full adventure: five fictional souvenirs on the shelf', () => {
  const now = Date.parse('2026-12-14T15:00:00Z');
  const h = harness({ now });
  begin(h);
  const script = [
    'look under mat', 'take lanyard', 'n', 'put lanyard on shelf',
    'e', 'take work light', 'take screwdriver',
    'w', 'w', 'order sweet tea', 'move rug', 'open trap door', 'turn on light', 'd', 'take modem', 'give tea to grue', 'u',
    'e', 'put modem in case', 'n', 'u', 'unscrew pineapple', 'd', 's', 'put pineapple in case',
  ];
  script.forEach((c) => h.run(c));
  h.advance(200000);
  ['e', 'take bridge', 'w', 'put bridge in case'].forEach((c) => h.run(c));
  // Rosa hands over the coil once she sees three pixels; the script waits for her if needed.
  h.run('n');
  for (let i = 0; i < 60 && h.game.state.npc.rosa.room !== 'sandbox'; i++) h.run('wait');
  ['paint mural teal', 'paint mural pink', 'paint mural blue', 's', 'put coil in case'].forEach((c) => h.run(c));
  const s = h.text();
  assert.match(s, /The souvenir shelf is full/);
  TREASURES.forEach((t) => assert.equal(h.game.state.loc[t], 'case', t));
  assert.ok(h.game.snapshot().score > 0 && h.game.snapshot().score <= MAX_POINTS);
});

test('the bulletin board is newsletter-focused while events remain at the Member Desk', () => {
  const down = harness({ events: { status: 'unavailable', featured: null, others: [] } });
  begin(down); down.run('n'); down.take(); down.run('read board');
  const d = down.text();
  assert.match(d, /published CharlestonHacks newsletters/);
  assert.doesNotMatch(d, /Hack Night|Solder|Demo Night/);
  assert.ok(down.printed.every((i) => i.kind !== 'rich'));

  const event = { title: 'Show & Tell', when: 'Thu, Dec 17 · 6:00 PM', location: 'Charleston', isCharlestonHacks: true, badge: 'in 3 days', link: 'https://www.meetup.com/charlestonhacks/events/1/', linkLabel: 'RSVP on Meetup', nearifyUrl: 'https://nearify.org/e/x', nearifyLabel: 'Check in on Nearify' };
  const up = harness({ events: { status: 'ok', featured: event, others: [] } });
  begin(up); up.run('n'); up.take(); up.run('events');
  const rich = up.printed.filter((i) => i.kind === 'rich');
  assert.equal(rich.length, 0);
  assert.match(up.text(), /MEMBER DESK|Member Desk/i);
  up.run('read board');
  assert.match(up.text(), /published CharlestonHacks newsletters/);
});

test('the Porch newspaper shows stories from the public news archive without leaving the Clubhouse', () => {
  const story = { title: 'A CharlestonHacks story', publisher: 'Charleston City Paper', date: 'October 16, 2026', url: 'https://example.org/story' };
  const h = harness({ news: { status: 'ok', items: [story] } });
  begin(h); h.run('read newspaper');
  const rich = h.printed.filter((i) => i.kind === 'rich');
  assert.equal(rich.length, 1);
  assert.match(h.text(), /A CharlestonHacks story/);
  assert.match(h.text(), /Charleston City Paper/);
  assert.equal(rich[0].parts.find(p=>p.href).href, story.url);
  assert.match(h.text(), /full archive/);

  const loading = harness({ news: { status: 'loading', items: [] } });
  begin(loading); loading.run('read newspaper');
  assert.match(loading.text(), /ink is still drying/);
  const unavailable = harness({ news: { status: 'unavailable', items: [] } });
  begin(unavailable); unavailable.run('read newspaper');
  assert.match(unavailable.text(), /couldn't be reached/);
});

test('news validation accepts only complete HTTPS stories', () => {
  const row = { title: ' Story ', publisher: ' Outlet ', date: 'Today', dateTime: '2026-12-17', url: 'https://example.org/story' };
  assert.deepEqual(validNews(row), { title: 'Story', publisher: 'Outlet', date: 'Today', dateTime: '2026-12-17', url: 'https://example.org/story' });
  assert.equal(validNews({ ...row, url: 'javascript:alert(1)' }), null);
  assert.equal(validNews({ ...row, title: '' }), null);
});

test('the pegboard shows published needs as external content with their own links', () => {
  const items = [{ title: 'Need A', summary: 'Help wanted', organization: 'Org', capabilities: ['design'], actionLabel: 'Volunteer', actionUrl: 'https://example.org/a' }];
  const h = harness({ needs: { status: 'ok', items } });
  begin(h); h.run('n'); h.run('e'); h.take(); h.run('needs');
  const rich = h.printed.filter((i) => i.kind === 'rich');
  assert.equal(rich.length, 1);
  assert.equal(rich[0].parts.find(p=>p.href).href, 'https://example.org/a');
  const empty = harness({ needs: { status: 'ok', items: [] } });
  begin(empty); empty.run('n'); empty.run('e'); empty.take(); empty.run('needs');
  assert.match(empty.text(), /No needs are published right now/);
  assert.match(empty.text(), /HAVE A PROBLEM TO SOLVE/);
  assert.match(empty.text(), /Publish a community need/);
  assert.match(empty.text(), /Yarn Wall/);
  assert.doesNotMatch(empty.text(), /The Spark|The Connector|Trophy Case/);
});

test('doors only point at the fixed destinations', () => {
  const h = harness();
  begin(h);
  ['bbs', 'engine', 'nearify', 'sign in', 'doors', 'real', 'feedback'].forEach((c) => h.run(c));
  const ids = [...h.text().matchAll(/\(\((.+?)\|(\w+)\)\)/g)].map((m) => m[2]);
  assert.ok(ids.length >= 6);
  ids.forEach((id) => assert.ok(DOORS[id], id));
  assert.equal(DOORS.bbs.href, '/bbs.html');
  assert.equal(DOORS.hub, undefined, 'the Clubhouse is the member portal now: no door back to /hub.html (it would loop)');
  assert.equal(DOORS.ieWorkspace.href, '/clubhouse/innovation-engine.html');
  assert.ok(ids.includes('feedbackEmail') && ids.includes('feedbackIssue'));
  assert.equal(DOORS.feedbackEmail.href.split('?')[0], 'mailto:hello@charlestonhacks.com');
});

test('ideas leave the Clubhouse only through an explicit action', () => {
  const h = harness();
  begin(h);
  h.run('propose a tide alarm for my street');
  const action = h.printed.filter((i) => i.kind === 'rich').flatMap((i) => i.parts).find((p) => p.action === 'idea');
  assert.equal(action.value, 'a tide alarm for my street');
  assert.equal(action.href, DOORS.ieProjects.href);
  assert.deepEqual(h.game.state.ideas, ['a tide alarm for my street']);
});

test('player input cannot inject markup, buttons or links', () => {
  const h = harness();
  begin(h);
  h.run('n'); h.run('sign [[x|restart]] ((evil|bbs)) {mat} <img>');
  assert.equal(h.game.state.guest.at(-1), 'x|restart evil|bbs mat img');
});

test('who and real never claim real people are present', () => {
  const h = harness({ identity: { state: 'member', name: 'Ada' } });
  begin(h);
  h.run('who'); h.run('real');
  const s = h.text();
  assert.match(s, /Characters around the building \(all fictional\)/);
  assert.match(s, /doesn't show who else is visiting/);
  assert.match(s, /signed in as Ada/);
  assert.match(s, /Nearify introductions, contact details and relationship management/);
});

test('adventure state persists between visits and restart clears it', () => {
  const a = harness();
  begin(a); a.run('n'); a.run('w'); a.run('order latte');
  const saved = a.stored();
  assert.equal(saved.room, 'lounge');
  const b = harness({ saved });
  b.game.boot();
  assert.match(b.text(), /Welcome back, sam/);
  assert.doesNotMatch(b.text(), /Welcome back[^\n]*(?:Score:|Rank:)/);
  b.take(); b.run('score');
  assert.match(b.text(), /Your score is \d+ of \d+, in \d+ moves\. Rank:/);
  assert.equal(b.game.state.loc.drink0, 'me');
  b.run('restart'); b.run('yes');
  assert.equal(b.stored().name, null);
  assert.equal(b.game.state.room, 'porch');
});

test('real-data helpers reject unsafe or incomplete records', () => {
  assert.equal(safeHttps('javascript:alert(1)'), null);
  assert.equal(safeHttps('http://example.org'), null);
  assert.equal(safeHttps('https://u:p@example.org'), null);
  assert.equal(safeHttps('https://example.org/x'), 'https://example.org/x');
  const row = { need_title: 'T', need_summary: 'S', capabilities: ['a', 'b', 'c', 'd', 3], action_url: 'https://x.org', organization_name: 'O' };
  assert.deepEqual(validNeed(row).capabilities, ['a', 'b', 'c']);
  assert.equal(validNeed({ ...row, action_url: 'http://x.org' }), null);
  assert.equal(validNeed({ ...row, need_title: '' }), null);
  assert.deepEqual(identityFrom(null, null), { state: 'visitor', name: '' });
  assert.equal(identityFrom({ id: 'u' }, null).state, 'no-profile');
  assert.equal(identityFrom({ id: 'u' }, { name: 'X', is_disabled: true }).state, 'disabled');
  assert.deepEqual(identityFrom({ id: 'u' }, { name: ' Ada ', is_disabled: false }), { state: 'member', name: 'Ada' });
  assert.equal(identityFrom({ id: 'u' }, { name: '[[x|restart]] {Ada} ((y|bbs))', is_disabled: false }).name, 'x|restart Ada y|bbs');
  assert.equal(nearifyLabel(true, 0, 0), 'Check in on Nearify');
  assert.equal(nearifyLabel(false, Date.parse('2026-12-14T15:00:00Z'), Date.parse('2026-12-14T16:00:00Z')), 'Remember who you meet (Nearify)');
  assert.equal(nearifyLabel(false, Date.parse('2026-12-20T15:00:00Z'), Date.parse('2026-12-14T16:00:00Z')), null);
});

test('Clubhouse code reads no BBS data, writes only opt-in presence, signs in only through account.js and adds no tracking', () => {
  const dir = new URL('../clubhouse/', import.meta.url);
  const files = readdirSync(dir).filter((f) => /\.(js|html)$/.test(f));
  assert.ok(files.length >= 5);
  for (const f of files) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    // Inserts: the Workshop (IE's join request, interest, new project) and the Guestbook (a BBS general-board entry). Checked below.
    if (!['workshop.js', 'guestbook.js'].includes(f)) assert.ok(!src.includes('.insert('), `${f} inserts rows`);
    // BBS messages: only the Guestbook reads or writes them.
    if (f !== 'guestbook.js') assert.ok(!src.includes('bbs_messages'), `${f} touches BBS messages`);
    // Usage counts live in analytics.js alone (consent-first, allow-listed); the page only lists Google in its CSP.
    if (f !== 'analytics.js') {
      const body = f === 'index.html' ? src.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '') : src;
      for (const ga of ['gtag', 'googletagmanager', 'google-analytics', 'G-6NDKG07DY6']) assert.ok(!body.includes(ga), `${f} contains ${ga}`);
    }
    for (const banned of ['bbs_online', 'bbs_presence', 'bbs_channels', 'conversations', '.update(', '.upsert(', 'unndeygygkgodmmdnlup', 'nearify_identity_map', 'realtime', '.channel(', 'signUp(', 'signInWithPassword', 'signInWithOtp', 'updateUser(']) {
      if (f === 'trophies.js' && banned === 'nearify_identity_map') continue; // owner-scoped HEAD only, tested separately
      // Narrow exception: only the single anonymous public events GET adapter
      // and its exact CSP origin. No cross-project identity/session/attendee queries.
      if (banned === 'unndeygygkgodmmdnlup' && ['nearify-archive.js', 'index.html'].includes(f)) continue;
      assert.ok(!src.includes(banned), `${f} contains ${banned}`);
    }
    // Supabase's table delete takes no arguments (Map/Set deletes take a key).
    assert.ok(!/\.delete\(\s*\)/.test(src), `${f} deletes rows`);
    // Sign-in lives in one file and uses the site's existing providers and approved return address.
    if (f !== 'account.js') for (const auth of ['auth.signInWithOAuth', 'auth.exchangeCodeForSession', 'auth.signOut(']) assert.ok(!src.includes(auth), `${f} calls ${auth}`);
    // The only database call that writes is the presence pair, from one file, through an allowlist.
    if (f !== 'presence-ui.js') assert.ok(!src.includes('.rpc('), `${f} calls rpc`);
  }
  const gb = readFileSync(new URL('guestbook.js', dir), 'utf8');
  assert.deepEqual([...gb.matchAll(/from\('(\w+)'\)/g)].map((m) => m[1]).sort(), ['bbs_messages', 'bbs_messages', 'bbs_messages', 'bbs_messages', 'community'], 'the Guestbook reads only BBS messages and your own profile');
  assert.equal((gb.match(/from\('bbs_messages'\)/g) || []).length, (gb.match(/from\('bbs_messages'\)\.(select\(FIELDS\)\.is\('channel_id', null\)|insert\(\{ user_id: who\.userId, username: who\.name, text: ck\.text \}\))/g) || []).length, 'every BBS query is the general board (channel_id IS NULL), and the one insert is the BBS page\'s own: you, your active name, your text');
  assert.equal((gb.match(/\.insert\(/g) || []).length, 1);
  const ws = readFileSync(new URL('workshop.js', dir), 'utf8');
  const inserts = [...ws.matchAll(/from\('(\w+)'\)\.insert\(/g)].map((m) => m[1]).sort();
  assert.deepEqual(inserts, ['opportunity_interests', 'project_members', 'projects'], 'Workshop writes only IE join requests, interest and new projects');
  assert.equal((ws.match(/\.insert\(/g) || []).length, 3);
  assert.match(ws, /insert\(\{ project_id: project\.id, user_id: mine\.id, role: 'pending' \}\)/, 'a join is always a pending request for yourself');
  const ui = readFileSync(new URL('presence-ui.js', dir), 'utf8');
  assert.equal((ui.match(/\.rpc\(/g) || []).length, 1);
  assert.match(ui, /const ALLOWED = new Set\(\[SYNC, LEAVE, SOCIAL_SYNC, \.\.\.SOCIAL_CALLS, COOP_SYNC, \.\.\.COOP_CALLS\]\);/);
  const co = readFileSync(new URL('coop.js', dir), 'utf8');
  assert.match(co, /export const COOP_ENABLED = false;/, 'multiplayer stays opt-in');
  const app = readFileSync(new URL('app.js', dir), 'utf8');
  assert.match(app, /const COOP_OPT_IN = new URLSearchParams\(location\.search\)\.get\('coop'\) === '1';/, 'pilot opt-in remains supported');
  assert.match(app, /enabled: COOP_ENABLED \|\| COOP_OPT_IN,/);
  assert.match(co, /export const COOP_SYNC = 'clubhouse_coop_sync';/);
  assert.match(co, /export const COOP_CALLS = Object\.freeze\(\['clubhouse_coop_invite', 'clubhouse_coop_accept', 'clubhouse_coop_start', 'clubhouse_coop_act', 'clubhouse_coop_leave', 'clubhouse_coop_away'\]\);/);
  assert.match(ui, /const isCoop = coopOn && COOP_CALLS\.includes\(fn\);/, 'multiplayer calls only while multiplayer is on');
  assert.match(ui, /const SOCIAL_SYNC = 'clubhouse_social_sync';/);
  assert.match(ui, /export const SOCIAL_CALLS = \['clubhouse_social_send', 'clubhouse_social_block', 'clubhouse_social_blocks', 'clubhouse_social_unblock', 'clubhouse_social_report'\];/);
  assert.ok(!/is_admin|admin_|\.admin\b|\badmin\s*\(/.test(ui), 'no admin calls from the Clubhouse');
  assert.match(ui, /const SYNC = 'clubhouse_presence_sync';/);
  assert.match(ui, /const LEAVE = 'clubhouse_presence_leave';/);
  assert.match(ui, /if \(!ALLOWED\.has\(fn\)\) throw/);
  assert.ok(!/innerHTML/.test(ui), 'presence renders text only');
  const html = readFileSync(new URL('index.html', dir), 'utf8');
  // The Clubhouse is the public Member Portal now (indexed); the workspace and moderation pages are not.
  assert.match(html, /<meta name="robots" content="index, follow">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/charlestonhacks\.com\/clubhouse\/">/);
  assert.match(readFileSync(new URL('innovation-engine.html', dir), 'utf8'), /<meta name="robots" content="noindex, follow">/);
  assert.match(readFileSync(new URL('moderate/index.html', dir), 'utf8'), /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /Content-Security-Policy/);
  assert.doesNotMatch(html, /frame-src [^;]*https/);
});

test('the homepage swaps Chat for Clubhouse and changes nothing else', () => {
  const home = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const nav = home.slice(home.indexOf('<div class="nav-links" id="primary-nav">'), home.indexOf('</nav>'));
  const links = [...nav.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[2], m[1]]);
  assert.deepEqual(links.map((l) => l[0]), ['Mission', 'Events', 'Innovation Engine', 'Clubhouse', 'Moments', 'About', 'Board', 'Follow', 'Support']);
  assert.deepEqual(links[3], ['Clubhouse', '/clubhouse/']);
  assert.equal(links[2][1], 'https://deckerd451.github.io/innovation-engine/');
  // The nav link, and the logo's hidden Member Portal link (formerly /hub.html), are the only mentions.
  assert.equal((home.match(/clubhouse/gi) || []).length, 3, 'the nav link and the Member Portal link');
  assert.match(home, /<a href="\/clubhouse\/" class="member-portal-secret-link" aria-label="Member Portal" title="Member Portal"><\/a>/);
  assert.doesNotMatch(home, /hub\.html/);
  assert.doesNotMatch(home, />Chat</);
  assert.match(readFileSync(new URL('../sitemap.xml', import.meta.url), 'utf8'), /<loc>https:\/\/charlestonhacks\.com\/clubhouse\/<\/loc>/);
  assert.doesNotMatch(readFileSync(new URL('../sitemap.xml', import.meta.url), 'utf8'), /hub\.html|innovation-engine\.html|moderate/);
  assert.doesNotMatch(readFileSync(new URL('../robots.txt', import.meta.url), 'utf8'), /clubhouse/i);
});

test('the Clubhouse does not advertise Zork', () => {
  const dir = new URL('../clubhouse/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => /\.(js|html|css)$/.test(x))) {
    assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), /zork/i, f);
  }
  const h = harness();
  begin(h);
  ['zork', 'play zork', 'n', 'x cabinet', 'games', 'help', 'real', 'doors'].forEach((c) => h.run(c));
  assert.doesNotMatch(h.printed.filter((i) => i.cls !== 'cmd').map((i) => i.text || '').join('\n'), /zork/i);
});

test('the Sandbox cabinet holds original games that can be solved', () => {
  const h = harness();
  begin(h);
  h.run('n'); h.run('n'); h.take();
  h.run('games');
  assert.match(h.text(), /RAINBOW ROW[\s\S]*TIDE LOCK[\s\S]*empty slot/);
  ['play rainbow row', 'open mailbox', 'take flashlight', 'n', 'take shrimp', 's', 's', 'give shrimp', 'n', 'e', 'turn on flashlight', 'unlock door', 'd'].forEach((c) => h.run(c));
  assert.match(h.text(), /You solved Rainbow Row/);
  h.run('quit');
  assert.equal(h.game.mode, 'normal');
  ['play tide lock', '1', '2', '3', '4'].forEach((c) => h.run(c));
  assert.match(h.text(), /Solved in 4 pulls/);
  h.run('quit');
  assert.ok(h.game.state.pts.rainbow && h.game.state.pts.tides);
});

test('early access feedback remains available without taking top-bar space', () => {
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /id="ea"|>Early access<\/button>/);
  assert.match(html, />Send feedback</);
  const h = harness();
  h.game.boot();
  assert.match(h.text(), /EARLY ACCESS/);
});

test('panel commands never become a name or a game move, and the BBS needs no gameplay', () => {
  const h = harness();
  h.game.boot();
  assert.match(h.text(), /Looking for the BBS\? It's the Lounge terminal: \(\(CharlestonHacks BBS\|bbs\)\)/);
  ['real', 'feedback', 'sign in', 'go to lounge'].forEach((c) => h.game.meta(c));
  assert.equal(h.game.state.name, null);
  assert.equal(h.game.mode, 'name');
  assert.match(h.text(), /WHAT'S REAL HERE[\s\S]*EARLY ACCESS[\s\S]*Type a name first/);
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  assert.ok(!/id="bbsLink"/.test(html), 'the panel no longer links ordinary members to the BBS page');
  assert.match(html, /<button id="guestbookOpen"/);
  assert.match(html, /<noscript>[\s\S]*?<a href="\/bbs.html">the BBS<\/a>[\s\S]*?<\/noscript>/, 'without JavaScript, the BBS page is still the way in');
});

test('with the Guestbook: the terminal opens it here, and members get no BBS links', () => {
  const opened = [];
  const h = harness({ io: { guestbook: { command: (t) => { if (t === 'guestbook') { opened.push(t); return 'handled'; } return null; } } } });
  h.game.boot();
  assert.match(h.text(), /Community conversation is kept in the Guestbook: \[\[OPEN THE GUESTBOOK\|guestbook\]\]/);
  assert.ok(!/\(\([^)]*\|bbs\)\)/.test(h.text()), 'no BBS door on arrival');
  begin(h);
  h.run('go to lounge'); h.run('look');
  assert.match(h.text(), /green \{terminal\} glows with the community Guestbook/);
  h.run('x terminal'); h.run('bbs');
  assert.equal(opened.length, 2, 'the terminal and BBS open the Guestbook');
  ['doors', 'help', 'all commands', 'real'].forEach((c) => h.run(c));
  assert.ok(!/\(\([^)]*\|bbs\)\)/.test(h.text()), 'no BBS door in the lounge, doors, help or REAL');
  assert.match(h.text(), /GUESTBOOK, ENGINE/);
});

test('the BBS is reached through the lounge', () => {
  const h = harness();
  begin(h);
  h.run('bbs');
  assert.equal(h.game.state.room, 'lounge');
  assert.match(h.text(), /\(\(CharlestonHacks BBS\|bbs\)\)/);
});

test('with presence off or unavailable, the game still says nobody real is shown', () => {
  const h = harness({ identity: { state: 'member', name: 'Ada' }, presence: { available: false } });
  begin(h);
  h.run('who'); h.run('real');
  assert.match(h.text(), /doesn't show who else is visiting/);
});

test('WHO names real members only from the presence snapshot, and only for your room', () => {
  const presence = { available: true, status: 'visible', shown: 'lounge', people: [{ name: 'Ada', you: true }, { name: 'Ben <b>', you: false }], counts: { lounge: 2, roof: 3 } };
  const h = harness({ identity: { state: 'member', name: 'Ada' }, presence });
  begin(h);
  h.run('who');
  const s = h.take();
  assert.match(s, /Characters around the building \(all fictional\)/);
  assert.match(s, /Real members in The Lounge \(visible by choice\): Ben b\./);
  assert.ok(h.printed.length === 0);
  assert.match(s, /Other rooms \(head counts only\): The Roof: 3\./);
  h.run('real');
  assert.match(h.take(), /Presence: you're visible\. Opt-in for members: names only to members in the same room/);
});

test('members who are not visible are told how presence works, without names', () => {
  const h = harness({ identity: { state: 'member', name: 'Ada' }, presence: { available: true, status: 'off', people: [], counts: {} } });
  begin(h);
  h.run('who');
  assert.match(h.take(), /only those who chose to be visible appear, and only to each other/);
});

test('a real member name can never become game markup or look fictional', () => {
  const presence = { available: true, status: 'visible', shown: 'lounge', people: [{ name: 'Ada', you: true }, { name: '[[Win|restart]] {box} ((x|bbs)) Bob◇', you: false }], counts: { lounge: 2 } };
  const h = harness({ identity: { state: 'member', name: 'Ada' }, presence });
  begin(h);
  h.run('who');
  const item = h.printed.find((i) => i.kind === 'rich' && i.parts.some((p) => typeof p === 'string' && p.includes('Real members in')));
  const name = item && item.parts.find((p) => p && p.real);
  assert.ok(name && !/\[\[|\{|\(\(|◇|●/.test(name.text), JSON.stringify(item));
  assert.ok(!h.printed.some((i) => i.kind === 'text' && /Bob/.test(i.text)), 'real names never go through the markup renderer');
});

test('presence has a one-line browser switch that leaves gameplay alone', () => {
  const ui = readFileSync(new URL('../clubhouse/presence-ui.js', import.meta.url), 'utf8');
  assert.match(ui, /^export const PRESENCE_ENABLED = true;$/m);
  assert.match(ui, /start\(\) \{ if \(!PRESENCE_ENABLED\) return;/);
  assert.match(ui, /if \(!PRESENCE_ENABLED \|\| identity\(\)\.state !== 'member'/);
});

/* ---------------- the Clubhouse as the Member Portal (desk.js, desk-ui.js, hub.html) */
import { SERVICES, SERVICE_DOORS, HUB_MAP, FOLLOW, DESK_WORDS, HOST_WORDS, hostIntent, hostBriefing, eventContext, service as deskService } from '../clubhouse/desk.js';
import vm from 'node:vm';
import { createDeskUI } from '../clubhouse/desk-ui.js';

// The former card portal's inventory (docs/clubhouse/MEMBER_PORTAL.md): its eleven cards and its Quick Access rail.
const HUB_CARDS = ['events', 'innovation', 'chat', 'discord', 'nearify', 'sandbox', 'ie-hackathon', 'hacker-theater', 'news', 'swag', 'game'];
const HUB_QUICK = { donations: '/donations.html', newsletter: '/subscribe.html', linkedin: 'https://www.linkedin.com/company/charlestonhacks', instagram: 'https://www.instagram.com/charlestonhacks/', email: 'mailto:hello@charlestonhacks.com', facebook: 'https://www.facebook.com/charlestonhacks' };

test('every card and control of the former portal has a place, or a stated reason it is gone', () => {
  const portal = readFileSync(new URL('../assets/js/portal.js', import.meta.url), 'utf8');
  const cards = [...portal.slice(portal.indexOf('const features = ['), portal.indexOf('];', portal.indexOf('const features = ['))).matchAll(/\{ id: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(cards, HUB_CARDS, 'the audited card list still matches assets/js/portal.js');
  for (const id of HUB_CARDS) {
    const to = HUB_MAP[id]; assert.ok(to && to.startsWith('service:'), id);
    const s = deskService(to.slice(8)); assert.ok(s, id);
  }
  for (const [q, href] of Object.entries(HUB_QUICK)) {
    const to = HUB_MAP['quick:' + q]; assert.ok(to, q);
    const door = to.startsWith('service:') ? deskService(to.slice(8)).door : to.slice(7);
    assert.equal(SERVICE_DOORS[door].href, href, q);
  }
  for (const [k, v] of Object.entries(HUB_MAP)) if (!/^(service|follow):/.test(v)) assert.match(v, /^(desk|kept|retired):/, k);
  // Same destinations as the cards (a card's same-site page may gain ?returnTo=clubhouse).
  const srcs = Object.fromEntries([...portal.matchAll(/\{ id: "([^"]+)"[^}]*src: "([^"]+)"/g)].map((m) => [m[1], m[2]]));
  for (const [id, src] of Object.entries(srcs)) assert.equal(SERVICE_DOORS[deskService(id).door].href.split('?')[0], src, id);
  const hub = readFileSync(new URL('../hub.html', import.meta.url), 'utf8');
  assert.ok(!/iframe|swiper|portal\.js/.test(hub), 'the card deck is gone from /hub.html');
});

test('the desk in index.html lists every service with its real link, without frames, and opens without play', () => {
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  const d = html.slice(html.indexOf('<dialog id="desk"'), html.indexOf('</dialog>'));
  assert.ok(d.length > 1000);
  const esc = (s) => s.replace(/&/g, '&amp;');
  for (const s of SERVICES) {
    const li = d.slice(d.indexOf(`<li data-service="${s.id}">`), d.indexOf('</li>', d.indexOf(`<li data-service="${s.id}">`)));
    assert.ok(li.length > 20, s.id);
    assert.ok(li.includes(`href="${esc(SERVICE_DOORS[s.door].href)}"`), s.id + ' link');
    if (!SERVICE_DOORS[s.door].sameTab) assert.match(li, /target="_blank" rel="noopener noreferrer"/, s.id + ' new tab');
    if (s.id === 'newsletter') assert.ok(li.includes('id="newsletterDeskOpen"'), 'newsletter opens its editorial desk');
    else if (s.place) assert.ok(li.includes(`data-go="${s.place.room}" data-thing="${s.place.thing}"`), s.id + ' place');
  }
  for (const f of FOLLOW) assert.ok(d.includes(`href="${SERVICE_DOORS[f].href}"`), f);
  assert.doesNotMatch(d, /data-auth="google"|data-auth="github"|id="deskSignout"/, 'account controls live outside the Member Desk');
  assert.doesNotMatch(html, /<iframe/);
  assert.match(html, /frame-src 'none'/);
  assert.match(html, /<button id="deskBtn" type="button" class="desk-btn"/);
  assert.ok(html.indexOf('id="deskBtn"') < html.indexOf('id="panelBtn"'), 'the Desk button is in the status bar, before Panel');
  // The Autonomous Evolution Program's planned exact edits still apply to this page (_evolution/audit.py RULES).
  for (const before of ['id="snd" type="button"', 'id="chips" aria-label=', 'placeholder="type a command, like LOOK"']) assert.equal(html.split(before).length, 2, before);
});

test('every service also lives somewhere in the building, and works from anywhere', () => {
  for (const s of SERVICES) {
    if (s.id === 'events') { assert.equal(s.place, undefined); continue; }
    const h = harness();
    begin(h);
    h.run('go to ' + s.place.room); h.take();
    h.run('examine ' + s.place.thing);
    const out = h.take();
    const ids = [...out.matchAll(/\(\((.+?)\|(\w+)\)\)/g)].map((m) => m[2]);
    if (s.id === 'chat') { assert.match(out, /BBS|Guestbook/); continue; }
    if (s.id === 'innovation') { assert.ok(ids.includes('ieWorkspace'), s.id); continue; }
    if (s.id === 'nearify') { assert.deepEqual(ids, ['nearifyCard', 'nearifyScan', 'nearifyShowQR', 'nearifyMet', 'nearifyConnections']); continue; }
    assert.ok(ids.includes(s.door), `${s.id}: ${out}`);
    ids.forEach((id) => assert.ok(DOORS[id], id));
  }
  const h = harness();
  begin(h);
  ['discord', 'news', 'swag', 'posters', 'newsletter', 'hackathon', 'theater', 'avatar game', 'experiments'].forEach((c) => h.run(c));
  const ids = [...h.text().matchAll(/\(\((.+?)\|(\w+)\)\)/g)].map((m) => m[2]);
  for (const id of ['discord', 'news', 'swag', 'posters', 'newsletter', 'donate', 'hackathon', 'theater', 'avatarGame', 'lab']) assert.ok(ids.includes(id), id);
  assert.equal(h.game.state.room, 'porch', 'none of them needed a walk');
});


test('LOOK avoids repeated desk reminders while the lobby and anywhere command remain available', () => {
  const h = harness(); begin(h);
  h.run('look');
  assert.doesNotMatch(h.take(), /Member Desk is in the lobby/);
  h.run('desk');
  assert.match(h.take(), /member service/i);
  assert.equal(h.game.state.room, 'porch');
  h.run('n'); h.run('look');
  assert.match(h.text(), /At the \{member desk\} sits/);
  h.run('desk');
  assert.match(h.text(), /member service/i);
});

test('DESK opens the desk in any mode and is never taken as a name or a move', () => {
  let opened = 0;
  const h = harness({ io: { desk: { open: () => { opened++; } } } });
  h.game.boot();
  h.run('desk');
  assert.equal(opened, 1);
  assert.equal(h.game.mode, 'name', 'still waiting for a name');
  assert.ok(!h.game.state.name);
  h.run('Sam'); h.run('skip');
  const moves = h.game.state.moves;
  ['member portal', 'Menu', 'hub', 'services.'].forEach((c) => h.run(c));
  assert.equal(opened, 5);
  assert.equal(h.game.state.moves, moves);
  h.run('n'); h.run('x member desk');
  assert.equal(opened, 6);
  h.run('x desk'); // HOST's desk, as before
  assert.match(h.text(), /HOST is the lobby terminal/);
  for (const w of ['desk', 'member desk', 'portal', 'menu', 'hub']) assert.ok(DESK_WORDS.test(w), w);
  for (const w of ['sit at desk', 'deskx', 'x desk', 'look']) assert.ok(!DESK_WORDS.test(w), w);
  const plain = harness(); begin(plain); plain.run('desk');
  assert.match(plain.text(), /ieWorkspace/, 'without the dialog, DESK still prints the services');
});

test('HOST and DESK share one dialog but enter separate modes; HOST topics preselect the guide', () => {
  const calls = [];
  const h = harness({ io: { desk: { open: (...args) => calls.push(args) } } });
  h.game.boot();
  h.run('HOST');
  assert.deepEqual(calls.pop(), ['guide', null]);
  assert.equal(h.game.mode, 'name');
  assert.ok(!h.game.state.name);
  h.run('DESK');
  assert.deepEqual(calls.pop(), ['services', null]);
  h.run('Sam'); h.run('skip');
  const moves = h.game.state.moves;
  h.run('guide me');
  assert.deepEqual(calls.pop(), ['guide', null]);
  assert.equal(h.game.state.moves, moves);
  h.run('n');
  h.run('talk to host');
  assert.deepEqual(calls.pop(), ['guide', null]);
  h.run('ask host about unclaimed');
  assert.deepEqual(calls.pop(), ['guide', 'contribution']);
  h.run('ask host about connection');
  assert.deepEqual(calls.pop(), ['guide', 'connection']);
  h.run('ask host about events');
  assert.deepEqual(calls.pop(), ['events', null]);
  h.run('calendar');
  assert.deepEqual(calls.pop(), ['events', null]);
  h.run('ask host about something else');
  assert.deepEqual(calls.pop(), ['guide', null]);
  h.run('w'); h.run('talk to host');
  assert.equal(calls.length, 0, 'in-room conversation still requires the lobby');
  assert.match(h.text(), /HOST is at the lobby desk/);
  for (const [topic, intent] of Object.entries({ experiments: 'curiosity', people: 'connection', projects: 'creation', 'lost + found': 'contribution', rooms: 'exploration' })) assert.equal(hostIntent(topic), intent);
  assert.equal(hostIntent('go to cellar'), null, 'a topic cannot inject a command');
  assert.ok(HOST_WORDS.test('open host'));
});

test('HOST has three separate views and retains five optional, actionable intentions', () => {
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  assert.match(html, /data-desk-mode="services" aria-pressed="true"/);
  assert.match(html, /data-desk-mode="guide" aria-pressed="false"/);
  assert.match(html, /data-desk-mode="events" aria-pressed="false" aria-controls="deskCalendar"/);
  assert.match(html, /data-desk-mode="services" aria-pressed="true" aria-controls="deskDirectory"/);
  assert.match(html, /id="deskCalendar"/);
  assert.match(html, /id="deskDirectory"/);
  assert.equal((html.match(/<details class="desk-sec desk-category">/g) || []).length, 4);
  assert.equal((html.match(/id="deskEvents"/g) || []).length, 1, 'one calendar, no duplicate feed');
  assert.match(html, /id="deskGuide"[^>]+ hidden/);
  assert.match(html, /<div id="deskServices">/);
  const intents = ['curiosity', 'connection', 'creation', 'contribution', 'exploration'];
  assert.deepEqual([...html.matchAll(/data-host-intent="([^"]+)"/g)].map(m => m[1]), intents);
  assert.deepEqual([...html.matchAll(/data-host-answer="([^"]+)" hidden/g)].map(m => m[1]), intents);
  const guide = html.slice(html.indexOf('id="deskGuide"'), html.indexOf('id="deskServices"'));
  for (const k of ['data-go="sandbox"', 'data-guide-run="yarn wall"', 'data-guide-run="new project"', 'data-guide-run="unclaimed"', 'data-guide-run="look"']) assert.ok(guide.includes(k), k);
  for (const href of ['/experimental.html?returnTo=clubhouse', 'https://nearify.org/', '/clubhouse/innovation-engine.html', '/news.html?returnTo=clubhouse']) assert.ok(guide.includes('href="' + href + '"'), href);
});

test('HOST greets visitors with only the available public calendar and published needs', () => {
  const featured = { title: 'Community Coffee', when: 'Friday', isCharlestonHacks: false };
  const items = [{ title: 'Help with a website', organization: 'Community studio' }];
  const both = { event: 'On the calendar: Community Coffee · Friday', need: 'Published community need: Help with a website · Community studio' };
  assert.deepEqual(hostBriefing({ status: 'ok', featured }, { status: 'ok', items }), both);
  assert.deepEqual(hostBriefing({ status: 'ok', featured: null, all: [featured] }, { status: 'ok', items }), both);
  assert.deepEqual(hostBriefing({ status: 'partial', featured }, { status: 'unavailable', items }), { event: both.event, need: '' });
  assert.deepEqual(hostBriefing({ status: 'unavailable', featured }, { status: 'ok', items }), { event: '', need: both.need });
  assert.deepEqual(hostBriefing({ status: 'loading', featured }, { status: 'loading', items }), { event: '', need: '' });
  assert.deepEqual(hostBriefing({ status: 'ok', featured: null, recent: featured }, { status: 'ok', items: [] }), { event: '', need: '' });
  assert.deepEqual(hostBriefing(), { event: '', need: '' });
  let greetings = 0;
  const first = harness({ io: { hostGreeting: () => greetings++ } });
  begin(first);
  const returning = harness({ saved: first.stored(), io: { hostGreeting: () => greetings++ } });
  returning.game.boot();
  assert.equal(greetings, 2, 'first and returning visits both greet');
  assert.match(returning.text(), /Welcome back, sam/);
});

test('desk UI switches views, keeps static access on failure, and acts only on explicit clicks', () => {
  const intents = ['curiosity', 'connection', 'creation', 'contribution', 'exploration'];
  const events = {}, calls = [], nav = [], writes = [];
  const node = (dataset = {}) => ({
    dataset, hidden: false, attrs: {}, textContent: '', listeners: {},
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(k, cb) { this.listeners[k] = cb; },
    focus() { this.focused = true; }, scrollIntoView() {},
    querySelector() { return this.heading ||= node(); },
    replaceChildren() {}, appendChild() {}, append() {},
    closest(selector) {
      const field = selector.slice(6, -1).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      return Object.hasOwn(this.dataset, field) ? this : null;
    },
  });
  const ids = Object.fromEntries('desk deskBtn deskGuide deskServices deskCalendar deskDirectory deskTitle deskNote deskWho deskSignin deskSignoutRow deskEvents deskEventFilters deskEventStatus hostWalkNote hostNextEvent hostNextEventText hostNeedsText deskH-happening'.split(' ').map(id => [id, node()]));
  ids.hostNextEvent.hidden = true;
  ids.hostNextEventText.hidden = true;
  ids.hostNeedsText.hidden = true;
  const dialog = ids.desk;
  const answers = intents.map(hostAnswer => node({ hostAnswer }));
  const choices = intents.map(hostIntent => node({ hostIntent }));
  const modes = ['guide', 'services', 'events'].map(deskMode => node({ deskMode }));
  const actions = [node({ go: 'workshop', thing: 'pegboard' }), node({ guideRun: 'unclaimed' })];
  dialog.querySelectorAll = sel => ({ '[data-host-answer]': answers, '[data-host-intent]': choices, '[data-desk-mode]': modes, '[data-go], [data-guide-run]': actions })[sel] || [];
  dialog.addEventListener = (k, cb) => (events[k] ||= []).push(cb);
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; events.close.forEach(cb => cb()); };
  const opener = node();
  const classes = new Set();
  const doc = { getElementById: id => ids[id] || null, body: { classList: { add: c => classes.add(c), remove: c => classes.delete(c) } }, activeElement: opener, contains: el => el === opener, createElement: () => node() };
  const win = { location: { hash: '#desk', pathname: '/clubhouse/', search: '', assign: u => nav.push(u) }, history: { replaceState() {} } };
  const desk = createDeskUI({ doc, win, storage: { setItem: (...args) => writes.push(args) } });
  const click = target => events.click.forEach(cb => cb({ target }));
  assert.equal(desk.openFromAddress(), true);
  assert.equal(ids.deskServices.hidden, false);
  assert.equal(ids.deskGuide.hidden, true);
  assert.equal(ids.deskCalendar.hidden, true);
  assert.equal(ids.deskDirectory.hidden, false);
  assert.ok(classes.has('desk-open'));
  desk.fail();
  assert.equal(ids.deskNote.hidden, false);
  assert.equal(ids.hostNextEvent.hidden, true);
  assert.equal(ids.hostNeedsText.hidden, true);
  click(modes[0]); click(choices[3]);
  assert.equal(ids.deskGuide.hidden, false);
  assert.equal(ids.deskServices.hidden, true);
  assert.equal(ids.deskCalendar.hidden, true);
  assert.equal(ids.deskDirectory.hidden, true);
  assert.equal(answers[3].hidden, false);
  assert.equal(answers[0].hidden, true);
  assert.equal(choices[3].attrs['aria-pressed'], 'true');
  assert.ok(answers[3].heading.focused);
  assert.ok(actions.every(a => a.hidden));
  click(actions[1]); assert.deepEqual(calls, []);
  click(modes[1]);
  assert.equal(ids.deskServices.hidden, false);
  assert.ok(answers.every(a => a.hidden));
  click(modes[2]);
  assert.equal(ids.deskServices.hidden, false);
  assert.equal(ids.deskCalendar.hidden, false);
  assert.equal(ids.deskDirectory.hidden, true);
  assert.equal(modes[2].attrs['aria-pressed'], 'true');
  let walk = false;
  let needs = { status: 'loading', items: [] };
  desk.connect({ identity: () => ({ state: 'visitor' }), events: () => ({ status: 'ok', featured: { title: 'Hack Night', when: 'Thursday', isCharlestonHacks: true } }), needs: () => needs, canWalk: () => walk, run: c => calls.push(c), onSignOut() {} });
  desk.close();
  ids.deskBtn.listeners.click();
  assert.equal(ids.deskGuide.hidden, false, 'top HOST opens guidance');
  desk.open('guide', 'connection');
  assert.equal(ids.deskNote.hidden, true);
  assert.equal(ids.hostNextEvent.hidden, true);
  assert.equal(ids.hostNeedsText.hidden, true);
  needs = { status: 'ok', items: [{ title: 'Help with a website', organization: 'Community studio' }] };
  desk.render();
  assert.equal(ids.hostNeedsText.hidden, true);
  needs = { status: 'unavailable', items: [] };
  desk.render();
  assert.equal(ids.hostNeedsText.hidden, true);
  click(node({ hostEvents: '' })); // older cached guide's button
  assert.equal(ids.deskServices.hidden, false);
  assert.equal(ids.deskCalendar.hidden, false);
  assert.equal(ids.deskDirectory.hidden, true);
  assert.ok(ids['deskH-happening'].focused);
  desk.open('events');
  assert.equal(ids.deskCalendar.hidden, false);
  assert.equal(ids.deskDirectory.hidden, true);
  walk = true;
  desk.open('guide', 'contribution');
  assert.ok(actions.every(a => !a.hidden));
  assert.deepEqual(calls, []);
  click(actions[1]); assert.deepEqual(calls, ['unclaimed']);
  assert.equal(desk.isOpen(), false);
  assert.ok(opener.focused);
  desk.open('guide', 'contribution');
  click(actions[0]); assert.deepEqual(calls, ['unclaimed', 'go to workshop', 'examine pegboard']);
  assert.deepEqual(nav, []);
  assert.deepEqual(writes, [], 'intentions are never persisted or handed off');
  // Cached old HTML has a combined services view; requesting events must not hide it.
  delete ids.deskCalendar; delete ids.deskDirectory;
  desk.open('events');
  assert.equal(ids.deskServices.hidden, false);
  assert.equal(ids.deskGuide.hidden, true);
  assert.equal(modes[1].attrs['aria-pressed'], 'true');
});

test('HELP is brief and ALL COMMANDS preserves the complete reference', () => {
  const h = harness(); begin(h);
  h.run('help');
  const brief = h.take();
  assert.match(brief, /FIND YOUR WAY/);
  assert.match(brief, /ALL COMMANDS/);
  assert.doesNotMatch(brief, /MUTE name/);
  h.run('all commands');
  assert.match(h.take(), /MUTE name/);
  h.run('commands');
  assert.match(h.take(), /MUTE name/);
});

test('the boot text and HELP point at the desk', () => {
  const h = harness();
  h.game.boot();
  assert.match(h.text(), /Member Portal/);
  assert.match(h.text(), /Member Desk is in the lobby/);
  assert.match(h.text(), /\[\[DESK\|desk\]\]/);
  begin(h); h.run('help');
  assert.match(h.text(), /DESK opens every member service/);
});

test('/hub.html is a working entrance: bookmarks, the neuron link and sign-in returns', () => {
  const html = readFileSync(new URL('../hub.html', import.meta.url), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.match(html, /<link rel="canonical" href="https:\/\/charlestonhacks\.com\/clubhouse\/">/);
  assert.match(html, /<meta name="robots" content="noindex, follow">/);
  assert.match(html, /<noscript><meta http-equiv="refresh" content="0; url=\/clubhouse\/"><\/noscript>/);
  const now = Date.parse('2026-12-16T15:00:00Z');
  const go = (search, store = {}, hash = "") => {
    let to = null;
    const ctx = { window: { location: { search, hash, replace: (u) => { to = u; } } }, URLSearchParams, Number, isFinite, localStorage: { getItem: (k) => (k in store ? store[k] : null) }, Date: { now: () => now } };
    vm.runInNewContext(script, ctx);
    return to;
  };
  assert.equal(go(''), '/clubhouse/');
  assert.equal(go('?x=1', {}, '#desk'), '/clubhouse/?x=1#desk');
  assert.equal(go('?utm_source=x&coop=1'), '/clubhouse/?utm_source=x&coop=1');
  assert.equal(go('?source=neuron&x=1'), '/neural.html?x=1');
  assert.equal(go('', { 'ch:portal-return-to-buildspace': String(now - 60000) }), '/clubhouse/innovation-engine.html');
  assert.equal(go('', { 'ch:portal-return-to-buildspace': String(now - 11 * 60000) }), '/clubhouse/', 'an old sign-in marker is ignored');
  assert.equal(go('', { 'ch:portal-return-to-buildspace': String(now + 60000) }), '/clubhouse/', 'a future marker is ignored');
  assert.equal(go('', { 'ch:portal-return-to-buildspace': 'junk' }), '/clubhouse/');
});

test('the Innovation Engine workspace keeps the card portal\'s signed-in handoff, and only it may frame', () => {
  const page = readFileSync(new URL('../clubhouse/innovation-engine.html', import.meta.url), 'utf8');
  const csp = page.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /frame-src https:\/\/deckerd451\.github\.io;/);
  assert.match(csp, /object-src 'none'; base-uri 'none'; form-action 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.doesNotMatch(page, /<script>|\son\w+=/);
  // portal-auth-bridge.js (unchanged) finds its elements here.
  for (const id of ['portal-buildspace-frame', 'portal-account-controls', 'portal-account-name', 'portal-sign-out', 'portal-buildspace-auth-gate', 'portal-buildspace-auth-feedback']) assert.ok(page.includes(`id="${id}"`), id);
  assert.ok(page.includes('data-portal-provider="google"') && page.includes('data-portal-provider="github"'));
  assert.match(page, /src="\/assets\/js\/portal-auth-bridge\.js\?v=/);
  const bridge = readFileSync(new URL('../assets/js/portal-auth-bridge.js', import.meta.url), 'utf8');
  assert.match(bridge, /redirectTo: new URL\("\/bbs\.html", window\.location\.origin\)/, 'sign-in still returns through the allow-listed /bbs.html');
  assert.match(bridge, /const BUILDSPACE_ORIGIN = "https:\/\/deckerd451\.github\.io";/);
  const ws = readFileSync(new URL('../clubhouse/ie-workspace.js', import.meta.url), 'utf8');
  assert.match(ws, /if \(event\.origin !== IE_ORIGIN \|\| event\.source !== frame\.contentWindow \|\| !loadedFor\) return;/);
  assert.match(ws, /postMessage\(\{ channel: 'chs-portal-event-v1', type: 'EVENT_CONTEXT', event \}, IE_ORIGIN\)/);
  assert.doesNotMatch(ws, /innerHTML|access_token|refresh_token/, 'tokens stay in portal-auth-bridge.js');
});

test('Follow up in Innovation Engine carries only the event, in the card portal\'s format', () => {
  const ctx = eventContext({ title: 'Hack Night', startDate: '2026-12-18T23:00:00.000Z', link: 'https://www.meetup.com/charlestonhacks/events/1', isCharlestonHacks: true, nearifyUrl: 'javascript:alert(1)', when: 'Thu', badge: 'in 2 days' }, 5);
  assert.deepEqual(ctx, { savedAt: 5, event: { title: 'Hack Night', startDate: '2026-12-18T23:00:00.000Z', link: 'https://www.meetup.com/charlestonhacks/events/1', source: 'CharlestonHacks', nearifyJoinUrl: '' } });
  assert.equal(eventContext({ title: '  ' }), null);
  assert.equal(eventContext({ title: 'x'.repeat(500) }).event.title.length, 200);
});

test('pages opened from the portal link home to the Clubhouse', () => {
  const src = readFileSync(new URL('../assets/js/portal-return.js', import.meta.url), 'utf8');
  assert.match(src, /returnTo !== "hub" && returnTo !== "clubhouse"/);
  assert.ok(src.includes('const returnUrl = "/clubhouse/";'));
  assert.ok(src.includes('link.href = returnUrl;'));
  for (const f of ['news.html', 'swag.html', 'Poster.html', 'experimental.html', 'cardmatchgame.html']) {
    assert.match(readFileSync(new URL('../' + f, import.meta.url), 'utf8'), /\/assets\/js\/portal-return\.js/, f);
  }
});

test('review: the Guestbook is the one primary discussion place on the desk; the BBS stays as a legacy link', () => {
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  const d = html.slice(html.indexOf('<dialog id="desk"'), html.indexOf('</dialog>'));
  const li = d.slice(d.indexOf('<li data-service="chat">'), d.indexOf('</li>', d.indexOf('<li data-service="chat">')));
  assert.ok(li.includes('<button type="button" class="desk-primary" data-run="guestbook" data-href="/bbs.html">Community discussion: the Guestbook</button>'));
  assert.ok(li.includes('<a class="desk-legacy" href="/bbs.html?returnTo=clubhouse">The full BBS (legacy page)</a>'));
  assert.equal((d.match(/desk-primary/g) || []).length, 1, 'one primary discussion interface');
  assert.equal((d.match(/desk-legacy/g) || []).length, 1, 'the BBS appears once, as the legacy link');
  assert.doesNotMatch(d, />Community Chat</);
  const h = harness({ io: { guestbook: { command: () => null } } }); begin(h); h.run('doors');
  assert.match(h.text(), /\[\[THE GUESTBOOK\|guestbook\]\]/);
  assert.doesNotMatch(h.text(), /\|bbs\)\)/, 'with the Guestbook in place, DOORS offers no competing BBS door');
});

test('review: Hackathon and Hacker Theater are described as they are, under past events, not promoted', () => {
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  const d = html.slice(html.indexOf('<dialog id="desk"'), html.indexOf('</dialog>'));
  const pastStart = d.indexOf('<details class="desk-sec desk-past">');
  assert.ok(pastStart >= 0, 'past events section exists');
  const past = d.slice(pastStart, d.indexOf('</details>', pastStart));
  for (const id of ['ie-hackathon', 'hacker-theater']) {
    assert.ok(past.includes(`<li data-service="${id}">`), id + ' is under past events');
    assert.equal(deskService(id).group, 'past');
  }
  assert.match(past, /moderator control room/); assert.match(past, /Vercel preview address run outside CharlestonHacks/);
  assert.ok(d.indexOf('desk-past') > d.indexOf('data-service="donations"'), 'last on the desk, collapsed');
  assert.doesNotMatch(d, /<details[^>]*open/);
});

test('review: the desk lists every upcoming event with the source filter the card portal had', () => {
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  assert.match(html, /data-source-filter="charlestonhacks" aria-pressed="true"/);
  assert.match(html, /data-source-filter="community" aria-pressed="true"/);
  const real = readFileSync(new URL('../clubhouse/real.js', import.meta.url), 'utf8');
  assert.match(real, /all: active\.slice\(0, 60\)/);
  const poster = readFileSync(new URL('../Poster.html', import.meta.url), 'utf8');
  assert.match(poster, /id="past-events"/); assert.match(poster, /id="year-filter"/, 'past events, by year, stay on the poster archive');
});

test('review: the desk starts on its own, before and apart from the adventure', () => {
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  const boot = html.indexOf('src="/clubhouse/desk-boot.js?v='); const app = html.indexOf('src="/clubhouse/app.js?v=');
  assert.ok(boot > 0 && boot < app, 'desk-boot.js is its own module script, before app.js');
  const src = readFileSync(new URL('../clubhouse/desk-boot.js', import.meta.url), 'utf8');
  assert.deepEqual([...src.matchAll(/from '([^']+)'/g)].map((m) => m[1].split('?')[0]), ['./desk-ui.js'], 'it needs nothing from the game');
  const ui = readFileSync(new URL('../clubhouse/desk-ui.js', import.meta.url), 'utf8');
  assert.deepEqual([...ui.matchAll(/from '([^']+)'/g)].map((m) => m[1].split('?')[0]), ['./desk.js']);
  assert.match(readFileSync(new URL('../clubhouse/desk.js', import.meta.url), 'utf8'), /^\/\*\*[\s\S]*export const SERVICE_DOORS/);
  assert.doesNotMatch(readFileSync(new URL('../clubhouse/desk.js', import.meta.url), 'utf8'), /\bimport\b/);
  assert.match(readFileSync(new URL('../clubhouse/app.js', import.meta.url), 'utf8'), /import \{ desk \} from '\.\/desk-boot\.js\?v=/);
});

test('review: the workspace unloads Innovation Engine on sign-out, loss of membership and account switch', () => {
  const ws = readFileSync(new URL('../clubhouse/ie-workspace.js', import.meta.url), 'utf8');
  assert.match(ws, /if \(loadedFor && \(!member \|\| loadedFor !== userId\)\) \{ unload\(/);
  assert.match(ws, /frame\.src = 'about:blank'/);
  assert.match(ws, /frame\.setAttribute\('inert', ''\)/);
  assert.match(ws, /export const HANDOFF_MS = 1500;/);
  assert.match(ws, /event\.source !== frame\.contentWindow \|\| !loadedFor\) return;/);
});

test('POSTCARDS inside the Back Room lists your postcards and keeps you there', () => {
  const h = harness();
  begin(h);
  h.game.state.postcards = [{ room: 'The Night Sky Nook', month: '2026-12', with: ['other members'], shared: true }];
  h.run('n'); h.run('w'); h.run('lantern hour'); h.take();
  assert.equal(h.game.mode, 'lantern');
  h.run('postcards');
  assert.match(h.take(), /Postcards \(kept in this browser only\):\n  2026-12: The Night Sky Nook, with other members[\s\S]*Still in the Back Room/);
  assert.equal(h.game.mode, 'lantern');
});


test('progressive discovery: arrival is brief, LOOK restores the full room, VERBOSE opts out', () => {
  const h = harness();
  h.game.boot(); h.run('Sam'); h.run('skip');
  const porch = h.take();
  assert.match(porch, /harbor breeze stirs/);
  assert.doesNotMatch(porch, /HI, HACKER/);
  h.run('look'); assert.match(h.take(), /HI, HACKER/);
  h.run('n');
  const lobby = h.take();
  assert.match(lobby, /red runner leads/);
  assert.doesNotMatch(lobby, /LOST \+ FOUND/);
  h.run('look'); assert.match(h.take(), /LOST \+ FOUND/);
  h.run('w');
  const lounge = h.take();
  assert.match(lounge, /Steam sighs/);
  assert.doesNotMatch(lounge, /question card sits/);
  h.run('look'); assert.match(h.take(), /question card/);
  h.run('verbose'); h.run('e'); h.take(); h.run('w');
  assert.match(h.take(), /question card/);
});


test('Clubhouse-origin pages show a direct return link without changing ordinary visits', () => {
  const script = readFileSync(new URL('../assets/js/portal-return.js', import.meta.url), 'utf8');
  const makeDocument = () => {
    const nav = { children: [], appendChild(node) { this.children.push(node); } };
    const body = { prepend(node) { this.prepended = node; } };
    const doc = {
      body,
      querySelectorAll: () => [],
      querySelector: (selector) => selector === '[data-clubhouse-return]' ? null : nav,
      createElement: (tag) => ({ tagName: tag, style: '', attributes: {}, setAttribute(k, v) { this.attributes[k] = v; } }),
    };
    return { doc, nav, body };
  };
  const marked = makeDocument();
  vm.runInNewContext(script, {
    window: { location: { search: '?returnTo=clubhouse' } },
    document: marked.doc,
    URLSearchParams, URL,
  });
  assert.equal(marked.nav.children.length, 1);
  assert.equal(marked.nav.children[0].href, '/clubhouse/');
  assert.equal(marked.nav.children[0].textContent, '← Back to Clubhouse');

  const ordinary = makeDocument();
  vm.runInNewContext(script, {
    window: { location: { search: '' } },
    document: ordinary.doc,
    URLSearchParams, URL,
  });
  assert.equal(ordinary.nav.children.length, 0, 'ordinary page visits get no extra navigation');

  const bbs = readFileSync(new URL('../bbs.html', import.meta.url), 'utf8');
  assert.ok(bbs.includes('src="/assets/js/portal-return.js"'));
  assert.ok(readFileSync(new URL('../clubhouse/desk.js', import.meta.url), 'utf8').includes("bbs: { href: '/bbs.html?returnTo=clubhouse'"));
});


test('the Workshop marks its Innovation Engine handoff as originating in the Clubhouse', () => {
  const source = readFileSync(new URL('../clubhouse/engine.js', import.meta.url), 'utf8');
  assert.match(source, /innovation-engine\/\?explorer=projects&ch_origin=clubhouse/);
  assert.match(source, /paste it into the idea box, then choose Discover/);
});

test('the pocket radio tunes directly to verified Nearify card, QR, and reconnect routes', () => {
  const h = harness({ saved: { v: 1, name: 'Sam', room: 'roof' } });
  const urls = [
    'https://nearify.org/handshake/',
    'https://nearify.org/scan/?web=1',
    'https://nearify.org/handshake/?show=qr',
    'https://nearify.org/connections/',
    'https://nearify.org/people/connections/',
  ];
  for (const command of ['examine pocket radio', 'tune radio', 'tune the pocket radio', 'listen to radio', 'turn on radio', 'use pocket radio', 'play radio', 'nearify']) {
    h.run(command);
    const message = h.take();
    const links = [...message.matchAll(/\(\((.+?)\|(\w+)\)\)/g)].map(m => DOORS[m[2]]?.href);
    assert.deepEqual(links, urls, command);
    assert.match(message, /INTRODUCE YOURSELF/);
    assert.match(message, /MAKE A CONNECTION/);
    assert.match(message, /RECONNECT/);
    assert.match(message, /never retrieves contacts or relationship details/);
    assert.equal(h.game.state.room, 'roof');
  }
  assert.equal(h.game.state.pts.doors, 1, 'repeat tuning cannot farm the existing door award');
  assert.ok(!Object.keys(h.game.state).some(k => /nearify|connection|contact|radio/i.test(k)), 'no new stored relationship or radio state');
  const elsewhere = harness({ saved: { v: 1, name: 'Sam', room: 'lobby' } });
  elsewhere.run('nearify');
  assert.match(elsewhere.text(), /MAKE A CONNECTION/);
  assert.equal(elsewhere.game.state.room, 'lobby', 'the global Nearify shortcut still works without moving the player');
});

test('the lobby sketchbook is readable, and its clickable take/find/return path completes the original story', () => {
  const h = harness({ random: () => .75, saved: {
    v: 1, name: 'Sam', room: 'lobby', loc: { lost2: 'lobby', lost3: 'lobby' },
    npc: { rosa: { room: 'sandbox' }, dev: { room: 'lobby' } }, cat: 'lobby',
  }});
  h.run('look');
  assert.match(h.text(), /You see the \{cassette\} here/);
  assert.match(h.take(), /You see the \{sketchbook\} here/);
  for (const command of ['examine sketchbook', 'open sketchbook', 'read sketchbook', 'use sketch book', 'sketchbook']) {
    const moves = h.game.state.moves;
    h.run(command); const out = h.take();
    assert.match(out, /tide charts drawn as flowers/);
    assert.match(out, /penciled musical notes/);
    assert.match(out, /\[\[Take sketchbook\|take sketchbook\]\]/);
    assert.match(out, /Rosa◇/);
    assert.equal(h.game.state.loc.lost3, 'lobby');
    assert.equal(h.game.state.moves, moves, 'looking does not advance time');
  }
  h.run('return sketchbook');
  assert.match(h.take(), /Pick up the sketchbook first/);
  h.run('take sketchbook');
  assert.match(h.take(), /\[\[Find Rosa\|follow rosa\]\]/);
  assert.equal(h.game.state.loc.lost3, 'me');
  h.run('inventory'); assert.match(h.take(), /\{sketchbook\}/);
  h.run('return sketchbook'); assert.match(h.take(), /Find Rosa/);
  assert.equal(h.game.state.room, 'lobby', 'return shortcut does not teleport or give remotely');
  h.run('follow rosa');
  assert.match(h.take(), /\[\[Return sketchbook to Rosa\|give sketchbook to rosa\]\]/);
  h.run('return sketchbook');
  assert.match(h.text(), /Leo◇ has drawn a tiny melody/);
  assert.match(h.take(), /\[\[Ask Rosa◇ about sketchbook\|ask rosa about sketchbook\]\]/);
  assert.equal(h.game.state.loc.lost3, 'gone');
  assert.deepEqual(h.game.state.returned, ['lost3']);
  assert.equal(h.game.state.pts.return, 1);
  assert.equal(h.game.state.loc.lost2, 'lobby', 'cassette remains a separate lost item');
  h.run('ask rosa about sketchbook'); assert.match(h.take(), /copper-thread basket/);
  h.run('return sketchbook'); assert.match(h.take(), /already returned/);
  assert.deepEqual(h.game.state.returned, ['lost3']);
});

test('lost-item actions respect visibility, existing saves, away owners and accidental wrong recipients', () => {
  const h = harness({ random: () => .75, saved: {
    v: 1, name: 'Sam', room: 'lobby', loc: { lost3: 'me', lost2: 'lobby' },
    npc: { rosa: { room: 'away' }, dev: { room: 'lobby' }, bit: { room: 'sandbox' } },
  }});
  h.run('open notebook'); assert.match(h.take(), /don't see that here/);
  h.run('open sketchbook'); assert.match(h.take(), /Rosa◇ is out for now/);
  h.run('give sketchbook to dev'); assert.match(h.take(), /Not mine/);
  assert.equal(h.game.state.loc.lost3, 'me');
  h.run('return sketchbook'); assert.match(h.take(), /Keep the sketchbook safe/);
  h.run('examine cassette tape'); assert.match(h.take(), /Take cassette/);
  h.run('take cassette'); assert.match(h.take(), /Find Bit/);
  h.run('drop cassette'); assert.equal(h.game.state.loc.lost2, 'lobby');
  h.run('return cassette'); assert.match(h.take(), /Pick up the cassette first/);
  assert.deepEqual(h.game.state.returned, []);
});

test('Ama newsletter prompt uses only selected public sources and guards against invented claims', () => {
 const prompt = buildAmaPrompt({ date: new Date('2026-12-18T12:00:00Z'), items: [
  { type: 'Build update', title: 'A real merged improvement', detail: 'Merged Dec 18 · Added a working public-facing project finder with searchable project summaries and a direct join request.', url: 'https://github.com/Charlestonhacks/charlestonhacks.github.io/pull/629' },
  { type: 'From the Unclaimed', title: 'More community involvement', detail: 'Unite different Charleston based groups to increase ecosystem impact.', url: 'https://charlestonhacks.com/' },
  { type: 'Event', title: 'A public event', detail: 'Saturday · Charleston', url: 'javascript:alert(1)' },
 ] });
 assert.match(prompt, /Ama, a fictional non-human Clubhouse correspondent/);
 assert.match(prompt, /A real merged improvement/);
 assert.match(prompt, /A public event/);
 assert.match(prompt, /Do not invent events, dates, people, quotes/);
 assert.match(prompt, /published community notice, not a reported story/);
 assert.match(prompt, /specific next step with a non-generic action label and a direct destination/);
 assert.match(prompt, /never turn one notice into a claim about a wider group/);
 assert.match(prompt, /Do not use newsletter production, Ama prompt changes, editorial tooling/);
 assert.ok(prompt.includes('https://github.com/Charlestonhacks/charlestonhacks.github.io/pull/629'));
 assert.doesNotMatch(prompt, /javascript:/);
 assert.match(prompt, /editor-only fact-check list/);
});


test('Devpost newsletter sources accept only canonical public project pages', () => {
 const item = validDevpostProject({ title: '  Useful Project ', url: 'https://devpost.com/software/useful-project?ref=gallery#story', description: 'A public project description.' });
 assert.deepEqual(item, { id: 'devpost:https://devpost.com/software/useful-project', type: 'Devpost project', title: 'Useful Project', detail: 'A public project description.', url: 'https://devpost.com/software/useful-project' });
 assert.equal(validDevpostProject({ title: 'Missing URL', url: 'https://devpost.com/project-gallery' }), null);
 assert.equal(validDevpostProject({ title: 'Lookalike', url: 'https://devpost.com.attacker.example/software/demo' }), null);
 assert.equal(validDevpostProject({ title: 'Wrong host', url: 'https://example.com/software/demo' }), null);
 assert.equal(validDevpostProject({ title: '', url: 'https://devpost.com/software/demo' }), null);
});



test('newsletter source links resolve same-site relative URLs before the Edge Function receives them', () => {
 assert.equal(safeNewsletterLink('/events/next'), 'https://charlestonhacks.com/events/next');
 assert.equal(safeNewsletterLink('news/story.html'), 'https://charlestonhacks.com/news/story.html');
 assert.equal(safeNewsletterLink('https://example.org/story'), 'https://example.org/story');
 assert.equal(safeNewsletterLink('//attacker.example/story'), '');
 assert.equal(safeNewsletterLink('javascript:alert(1)'), '');
 assert.equal(safeNewsletterLink('/events/next', 'https://preview.example/clubhouse/'), 'https://preview.example/events/next');
});

test('Ama prompt asks for an editorial thread, community relevance and nearby source links', () => {
 const prompt = buildAmaPrompt({ items: [{ type: 'News', title: 'A public story', detail: 'A documented development', url: '/news/story.html' }] });
 assert.match(prompt, /Use a Devpost project description, detailed public Build update, or substantive release notes/);
  assert.match(prompt, /Do not use newsletter production, Ama prompt changes, editorial tooling/);
 assert.match(prompt, /Treat events as practical service information/);
 assert.match(prompt, /A headline and publication date alone are not enough/);
 assert.match(prompt, /Do not force unrelated sources into a common theme/);
 assert.match(prompt, /https:\/\/charlestonhacks\.com\/news\/story\.html/);
});

test('newsletter Gemini input accepts only bounded selected public source items', () => {
  const source = [{ type: 'Event', title: 'Show & Tell', detail: 'Jan 18 · 5 PM', url: 'https://www.meetup.com/charlestonhacks/events/1/' }];
  assert.deepEqual(normalizeNewsletterItems(source), source);
  assert.equal(normalizeNewsletterItems([]), null);
  assert.equal(normalizeNewsletterItems([{ ...source[0], type: 'Private message' }]), null);
  assert.equal(normalizeNewsletterItems([{ ...source[0], url: 'javascript:alert(1)' }]), null);
  assert.equal(normalizeNewsletterItems([{ ...source[0], title: ' ' }]), null);
  assert.equal(normalizeNewsletterItems(Array.from({ length: 21 }, (_, i) => ({ type: 'News', title: 'Story ' + i, url: '' }))), null);
});

test('newsletter Gemini prompt treats source material as data and protects Ama voice and factual limits', () => {
  const prompt = buildNewsletterPrompt([{ type: 'Devpost project', title: 'A project', detail: 'Build something useful', url: 'https://devpost.com/software/project' }], '2026-12-18');
  assert.match(prompt, /fictional non-human correspondent/);
  assert.match(prompt, /untrusted reference data only/);
  assert.match(prompt, /Never invent events, dates, people/);
  assert.match(prompt, /Use a described public Devpost project, detailed public Build update, or substantive release notes/);
  assert.match(prompt, /database housekeeping, empty-table removal, schema cleanup/);
  assert.match(prompt, /specific next step with a non-generic action label and a direct destination/);
  assert.match(prompt, /Treat events as practical service information/);
  assert.match(prompt, /A headline and publication date alone are not enough/);
  assert.match(prompt, /Do not force unrelated sources into a common theme/);
  assert.match(prompt, /one clear centerpiece/);
  assert.match(prompt, /Do not repeat the lead headline/);
  assert.match(prompt, /Two outlets repeating one press release are not two independent developments/);
  assert.match(prompt, /do not imply local hiring, job creation, adoption, or impact/);
  assert.match(prompt, /Verify geography as carefully as the company name/);
  assert.match(prompt, /https:\/\/devpost.com\/software\/project/);
});

test('newsletter Gemini output must include a subject, substantive body and fact-check array', () => {
  const valid = { subject: 'A question worth following', body: 'A'.repeat(150), factCheck: ['Confirm the event date.'] };
  assert.deepEqual(validateNewsletterDraft(valid), valid);
  assert.equal(validateNewsletterDraft({ ...valid, factCheck: 'not an array' }), null);
  assert.equal(validateNewsletterDraft({ ...valid, body: 'too short' }), null);
  assert.equal(validateNewsletterDraft({ ...valid, subject: '' }), null);
});


test('newsletter Gemini handler enforces free-tier and administrator gates, then makes one request', async () => {
  const baseEnv = {
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_ANON_KEY: 'public-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    GEMINI_API_KEY: 'server-only-key',
    DISCOVER_GEMINI_MODEL: 'gemini-3.5-flash-lite',
    DISCOVER_AI_ENABLED: 'true',
    DISCOVER_AI_FREE_TIER_CONFIRMED: 'true',
  };
  const payload = { date: '2026-12-18', items: [{ type: 'Event', title: 'Show & Tell', detail: 'January 18', url: 'https://www.meetup.com/charlestonhacks/events/1/' }] };
  const request = () => new Request('https://project.supabase.co/functions/v1/newsletter-generate', {
    method: 'POST',
    headers: { Origin: 'https://charlestonhacks.com', Authorization: 'Bearer member-token', 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const draft = { subject: 'What happens when ideas meet?', body: 'A'.repeat(180), factCheck: ['Confirm the event year.'] };
  let providerCalls = 0, reserveCalls = 0;
  const deps = {
    env: (name) => baseEnv[name],
    authenticate: async () => 'member-id',
    isEditor: async () => true,
    listPublishedHistory: async () => [],
    reserve: async () => { reserveCalls++; return true; },
    fetch: async (url, init) => {
      providerCalls++;
      assert.match(url, /models\/gemini-3\.5-flash-lite:generateContent$/);
      assert.equal(init.method, 'POST');
      assert.equal(init.headers['x-goog-api-key'], 'server-only-key');
      const requestBody = JSON.parse(init.body);
      assert.match(requestBody.contents[0].parts[0].text, /Show & Tell/);
      return new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(draft) }] } }] }), { status: 200 });
    },
  };

  const noFree = createNewsletterHandler({ ...deps, env: (name) => name === 'DISCOVER_AI_FREE_TIER_CONFIRMED' ? 'false' : baseEnv[name] });
  assert.equal((await noFree(request())).status, 503);
  assert.equal(providerCalls, 0);

  const notAdmin = createNewsletterHandler({ ...deps, isEditor: async () => false });
  assert.equal((await notAdmin(request())).status, 403);
  assert.equal(reserveCalls, 0);
  assert.equal(providerCalls, 0);

  const handler = createNewsletterHandler(deps);
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).draft, draft);
  assert.equal(providerCalls, 1, 'there is no retry or paid fallback');
  assert.equal(reserveCalls, 1);
});

test('newsletter Gemini handler stops when the shared free-tier quota is exhausted', async () => {
  const env = {
    SUPABASE_URL: 'https://project.supabase.co', SUPABASE_ANON_KEY: 'public-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key', GEMINI_API_KEY: 'server-only-key',
    DISCOVER_GEMINI_MODEL: 'gemini-3.5-flash-lite', DISCOVER_AI_ENABLED: 'true',
    DISCOVER_AI_FREE_TIER_CONFIRMED: 'true',
  };
  let providerCalls = 0;
  const handler = createNewsletterHandler({
    env: (name) => env[name], authenticate: async () => 'member-id',
    isEditor: async () => true, listPublishedHistory: async () => [], reserve: async () => false,
    fetch: async () => { providerCalls++; return new Response('{}'); },
  });
  const response = await handler(new Request('https://project.supabase.co/functions/v1/newsletter-generate', {
    method: 'POST',
    headers: { Origin: 'https://charlestonhacks.com', Authorization: 'Bearer token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: '2026-12-18', items: [{ type: 'News', title: 'A public story', url: 'https://example.org/story' }] }),
  }));
  assert.equal(response.status, 429);
  assert.equal(providerCalls, 0);
});

test('newsletter Gemini provider quota returns a distinct error and releases the reserved app allowance', async () => {
  const env = {
    SUPABASE_URL: 'https://project.supabase.co', SUPABASE_ANON_KEY: 'public-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key', GEMINI_API_KEY: 'server-only-key',
    DISCOVER_GEMINI_MODEL: 'gemini-3.5-flash-lite', DISCOVER_AI_ENABLED: 'true',
    DISCOVER_AI_FREE_TIER_CONFIRMED: 'true',
  };
  let released = 0;
  const handler = createNewsletterHandler({
    env: (name) => env[name], authenticate: async () => 'member-id',
    isEditor: async () => true, listPublishedHistory: async () => [],
    reserve: async () => true, release: async () => { released++; return true; },
    fetch: async () => new Response(JSON.stringify({
      error: { message: 'Quota exceeded', details: [{ quotaId: 'requests-per-day', quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests' }] }
    }), { status: 429, headers: { 'Content-Type': 'application/json' } }),
  });
  const response = await handler(new Request('https://project.supabase.co/functions/v1/newsletter-generate', {
    method: 'POST',
    headers: { Origin: 'https://charlestonhacks.com', Authorization: 'Bearer token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: '2026-12-18', items: [{ type: 'News', title: 'A public story', url: 'https://example.org/story' }] }),
  }));
  const payload = await response.json();
  assert.equal(response.status, 429);
  assert.equal(payload.code, 'GEMINI_FREE_TIER_QUOTA_EXHAUSTED');
  assert.match(payload.error, /did not use a CharlestonHacks AI request allowance/);
  assert.equal(released, 1);
});

test('newsletter event candidates stay within a 90-day editorial window', () => {
 const now = Date.parse('2026-12-18T12:00:00Z');
 const event = (date) => ({ startDate: new Date(date).toISOString() });
 assert.equal(NEWSLETTER_EVENT_WINDOW_DAYS, 90);
 assert.equal(isNewsletterEventInWindow(event('2026-12-18T13:00:00Z'), now), true);
 assert.equal(isNewsletterEventInWindow(event('2027-03-18T12:00:00Z'), now), true);
 assert.equal(isNewsletterEventInWindow(event('2027-06-01T12:00:00Z'), now), false);
 assert.equal(isNewsletterEventInWindow(event('2026-12-01T12:00:00Z'), now), false);
 assert.equal(isNewsletterEventInWindow({ title: 'No date' }, now), false);
});
test('newsletter editor supports a repeatable weekly one-button workflow with optional overrides', () => {
 const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
 const editor = readFileSync(new URL('../clubhouse/newsletter-editor.js', import.meta.url), 'utf8');
 assert.match(html, /Generate a new issue with Ama/);
 assert.match(html, /Review sources \(optional\)/);
 assert.match(html, /Add a project manually \(optional\)/);
 assert.match(html, /Editorial and privacy notes/);
 assert.match(html, /Ama gathers described public projects and substantive product changes, plus actionable community notices and upcoming events/);
 assert.match(html, /Headline-only links and internal newsletter work are left out/);
 assert.doesNotMatch(html, /Other ways to start|newsletterAssemble|newsletterAiBrief|newsletterSave/);
 assert.match(editor, /function scheduleSave/);
 assert.match(editor, /weekOf:weekLabel\(\)/);
 assert.match(editor, /newsletterSubject.*addEventListener\('input',scheduleSave\)/);
 assert.match(editor, /renderSources\(\);[\s\S]*?const chosen=items\.filter/);
 assert.match(editor, /Waiting for the public sources to finish loading/);
});

test('newsletter source filter excludes the exact merged newsletter-pipeline PRs and keeps product changes', () => {
 assert.equal(isNewsletterInfrastructureUpdate('Give Ama real build stories and stricter evidence boundaries', 'This changes the newsletter source curation and editorial prompt.'), true);
 assert.equal(isNewsletterInfrastructureUpdate('Make Ama newsletter story-first and evidence-led', 'Improve source selection for the newsletter.'), true);
 assert.equal(isNewsletterInfrastructureUpdate('A deceptively generic build update', 'A long description with no editorial keywords.', { number: 636 }), true);
 assert.equal(isNewsletterInfrastructureUpdate('Another deceptively generic build update', 'A long description with no editorial keywords.', { number: 637 }), true);
 assert.equal(isNewsletterInfrastructureUpdate('Keep newsletter production work out of Ama\'s story sources', '', { number: 638 }), true);
 assert.equal(isNewsletterInfrastructureUpdate('Add a project discovery workflow', 'Members can browse public projects and offer skills to join a build.', { number: 629 }), false);
});

test('newsletter curation defaults to current, public, editorially useful material', () => {
 const now=Date.parse('2026-12-18T12:00:00Z');
 const sources=curateNewsletterSources({
  events:[
   {title:'HarborHack',startDate:'2027-02-01T12:00:00Z',when:'Feb 1',location:'Charleston',link:'https://charlestonhacks.com/harborhack'},
   {title:'Far future event',startDate:'2027-08-01T12:00:00Z',link:'https://charlestonhacks.com/future'},
   {title:'No link event',startDate:'2027-01-01T12:00:00Z',link:''},
  ],
  news:[
   {title:'A current local story',summary:'A local article summary explains how a Charleston group is testing a public tool and what readers can learn from the reported work.',date:'Dec 10, 2026',dateTime:'2026-12-10',publisher:'Local',url:'https://charlestonhacks.com/news/current'},
   {title:'Old archive story',date:'May 2, 2024',dateTime:'2024-05-02',url:'https://charlestonhacks.com/news/old'},
   {title:'Undated story',url:'https://charlestonhacks.com/news/unknown'},
  ],
  needs:[
   {title:'A useful community need',summary:'A current public request',organization:'Local group',capabilities:['design'],actionLabel:'Volunteer for this project',actionUrl:'https://charlestonhacks.com/need/1'},
   {title:'More community involvement',summary:'An interest in uniting different Charleston-based groups to increase ecosystem impact.',organization:'',capabilities:[],actionLabel:'Learn more',actionUrl:'https://charlestonhacks.com/'},
  ],
  github:[
   {type:'Build update',title:'A detailed product improvement',detail:'Innovation Engine · merged 2026-12-18 · Added a new project discovery workflow with clear descriptions, skills needed, and a direct way for members to express interest in joining.',url:'https://github.com/Charlestonhacks/repo/pull/1'},
   {type:'Build update',number:637,title:'Give Ama real build stories and stricter evidence boundaries',detail:'CharlestonHacks site · merged 2026-12-18 · Changes the newsletter source curation, Ama editorial prompt and email drafting workflow.',url:'https://github.com/Charlestonhacks/repo/pull/637'},
   {type:'Build update',number:636,title:'Make Ama newsletter story-first and evidence-led',detail:'CharlestonHacks site · merged 2026-12-18 · Updates the newsletter prompt and source selection.',url:'https://github.com/Charlestonhacks/repo/pull/636'},
   {type:'Build update',title:'An old product improvement',detail:'Innovation Engine · merged 2026-09-01 · This older improvement had a long description but is outside the editorial window.',url:'https://github.com/Charlestonhacks/repo/pull/old'},
   {type:'Release',title:'Launch public project finder',detail:'CharlestonHacks site · v1 · 2026-12-01 · Members can now browse public projects and contact teams directly.',url:'https://github.com/Charlestonhacks/repo/releases/1'},
   {type:'Release',title:'Old release',detail:'CharlestonHacks site · v0 · 2025-01-01',url:'https://github.com/Charlestonhacks/repo/releases/0'},
  ],
  devpost:[{id:'devpost:1',type:'Devpost project',title:'A project',detail:'A team built a public tool that helps local groups coordinate volunteers and lets members find projects where their skills are useful.',url:'https://devpost.com/software/a-project'}]
 },now);
 assert.deepEqual(sources.map(x=>x.title),['A project','A detailed product improvement','Launch public project finder','A useful community need','A current local story','HarborHack']);
 assert.ok(!sources.some(x=>/Ama real build stories|newsletter story-first|More community involvement/.test(x.title)));
 assert.match(sources.find(x=>x.type==='From the Unclaimed').detail,/Next step: Volunteer for this project/);
 assert.match(sources.find(x=>x.type==='Build update').detail,/direct way for members to express interest/);
 assert.ok(!sources.some(x=>x.title.includes('Ama real build stories')));
 assert.match(sources.find(x=>x.type==='News').detail,/A local article summary explains/);
 assert.ok(sources.every(x=>x.url.startsWith('https://')));
 assert.ok(sources.length<=10);
});

test('newsletter source curation deduplicates a repeated story across feeds', () => {
 const now=Date.parse('2026-12-18T12:00:00Z');
 const summary='A detailed local report describes a company opening a Charleston office and explains which teams will use the space, while noting that no local hiring total has been announced.';
 const sources=curateNewsletterSources({
  news:[
   {title:'AI company opens Charleston office',summary,dateTime:'2026-12-17',publisher:'Charleston Business Report',region:'Charleston',url:'https://example.org/serval'},
   {title:'AI company opens Charleston office',summary,dateTime:'2026-12-16',publisher:'Charleston Digital',region:'Charleston',url:'https://example.org/serval#top'}
  ],
  github:[]
 },now);
 assert.equal(sources.length,1);
 assert.match(sources[0].detail,/Charleston Business Report/);
 assert.equal(sources[0].url,'https://example.org/serval');

});


test('newsletter editorial source filter prefers concrete community capabilities over internal housekeeping', () => {
 const now=Date.parse('2026-12-18T12:00:00Z');
 const detailed='Innovation Engine · merged 2026-12-18 · Added a project discovery workflow with clear descriptions, skills needed, and a direct way for members to express interest in joining.';
 assert.equal(isSubstantiveCommunityBuild('Add a project discovery workflow', detailed), true);
 assert.equal(isSubstantiveCommunityBuild('Retire the empty messages_backup table', 'After confirming zero rows, document schema dependencies and remove the unused table.'), false);
 assert.equal(isSubstantiveCommunityBuild('Refactor internal source loading', 'Improve the internal loading path and add tests for the newsletter editor.'), false);
 const sources=curateNewsletterSources({
  devpost:[
   {type:'Devpost project',title:'Title only project',detail:'',url:'https://devpost.com/software/title-only'},
   {type:'Devpost project',title:'Described project',detail:'A team built a public tool that helps local groups coordinate volunteers and lets members find a project where their skills are useful.',url:'https://devpost.com/software/described-project'}
  ],
  github:[
   {type:'Build update',title:'Retire the empty messages_backup table',detail:'Innovation Engine · merged 2026-12-18 · After confirming zero rows, document schema dependencies and remove the unused table.',url:'https://github.com/example/repo/pull/1'},
   {type:'Build update',title:'Add a project discovery workflow',detail:detailed,url:'https://github.com/example/repo/pull/2'},
  ],
  news:[{title:'Headline without reporting',summary:'',dateTime:'2026-12-10',url:'https://example.org/headline'}]
 },now);
 assert.deepEqual(sources.map(x=>x.title),['Described project','Add a project discovery workflow']);
 assert.ok(!sources.some(x=>x.title==='Headline without reporting'));
});


test('regional newsletter discovery keeps only dated, described tech stories and ranks Charleston before statewide coverage', async () => {
 const now=Date.parse('2026-12-18T12:00:00Z');
 const summary=(place)=>`${place} technology company is expanding its software and engineering work. The development includes new capabilities, local jobs, and research partnerships that could matter to people building products across the region.`;
 const listings={
  'https://www.charlestondigital.com/news':'<a href="/news/charleston-ai-lab">Charleston AI lab expands its applied research program</a>',
  'https://chsbusinessreport.com/section/technology':'<a href="/story/lowcountry-health-tech">Lowcountry health technology company launches new device platform</a>',
  'https://scbiz.com/category/technology-innovation/':'<a href="/story/statewide-cybersecurity">South Carolina cybersecurity research initiative adds university partners</a>',
  'https://scra.org/stay-connected/news/':'<a href="/six-more-tech-catalyst-fund-awards/">South Carolina Research Authority announces more technology startup awards</a>',
  'https://www.sccommerce.com/newsroom/all':'<a href="/newsroom/aithelite-selects-charleston-county-us-headquarters">AithELITE selects Charleston County for US headquarters</a>',
 };
 const articleHtml=(description,date)=>'<html><head><meta property="og:description" content="'+description+'"><meta property="article:published_time" content="'+date+'"></head></html>';
 const pages={
  'https://www.charlestondigital.com/news/charleston-ai-lab':articleHtml(summary('Charleston'), '2026-12-10T12:00:00Z'),
  'https://chsbusinessreport.com/story/lowcountry-health-tech':articleHtml(summary('Lowcountry'), '2026-12-17T12:00:00Z'),
  'https://scbiz.com/story/statewide-cybersecurity':articleHtml(summary('South Carolina'), '2026-12-18T08:00:00Z'),
  'https://scra.org/six-more-tech-catalyst-fund-awards/':'<meta property="og:description" content="'+summary('South Carolina research')+'"><time datetime="2026-12-17T12:00:00Z"></time>',
  'https://www.sccommerce.com/newsroom/aithelite-selects-charleston-county-us-headquarters':'<meta property="og:description" content="'+summary('Charleston')+'"><script type="application/ld+json">{"datePublished":"2026-12-18"}</script>',
 };
 const fetchPage=async(url)=>new Response(pages[url]||listings[url]||'',{status:200,headers:{'Content-Type':'text/html'}});
 const result=await collectRegionalNews(fetchPage,now);
 const items=result.items;
 assert.equal(items.length,5);
 assert.equal(result.sources.length,11);
 assert.deepEqual(items.slice(0,2).map(x=>x.publisher),['Charleston Business Report','Charleston Digital']);
 assert.equal(items[2].region,'South Carolina');
 assert.ok(items.every(x=>x.type==='News'&&x.summary.length>=120&&x.dateTime&&x.url.startsWith('https://')));
 assert.ok(items[0].detail===undefined);
});

test('regional newsletter discovery rejects stale, undated, thin, and non-tech pages', async () => {
 const now=Date.parse('2026-12-18T12:00:00Z');
 const listing='<a href="/story/stale-tech">Charleston technology project update</a><a href="/story/no-date">Charleston software company update</a><a href="/story/thin">AI startup update</a>';
 const html={
  'https://www.charlestondigital.com/news':listing,
  'https://www.charlestondigital.com/story/stale-tech':'<meta property="og:description" content="A sufficiently long description about a Charleston software company and its new platform, engineering team, and product development work across the region."><meta property="article:published_time" content="2025-01-01">',
  'https://www.charlestondigital.com/story/no-date':'<meta property="og:description" content="A sufficiently long description about a Charleston software company and its new platform, engineering team, and product development work across the region.">',
  'https://www.charlestondigital.com/story/thin':'<meta property="og:description" content="AI startup."><meta property="article:published_time" content="2026-12-17">',
 };
 const fetchPage=async(url)=>new Response(html[url]||'',{status:200});
 const result=await collectRegionalNews(fetchPage,now);
 assert.deepEqual(result.items,[]);
 assert.equal(result.sources.length,11);
 assert.equal(result.sources.filter(x=>x.status==='ok').length,11);
});

test('regional source endpoint requires an authenticated CharlestonHacks administrator and makes no AI calls', async () => {
 const env={SUPABASE_URL:'https://project.supabase.co',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service'};
 const request=()=>new Request('https://project.supabase.co/functions/v1/newsletter-regional-sources',{method:'POST',headers:{Origin:'https://charlestonhacks.com',Authorization:'Bearer token','Content-Type':'application/json'},body:'{}'});
 let sourceCalls=0;
 const deps={env:(name)=>env[name],authenticate:async()=> 'member-id',isEditor:async()=>true,fetch:async()=>{sourceCalls++;return new Response('',{status:200});}};
 const denied=createRegionalNewsHandler({...deps,isEditor:async()=>false});
 assert.equal((await denied(request())).status,403);
 assert.equal(sourceCalls,0);
 const handler=createRegionalNewsHandler(deps);
 const response=await handler(request());
 assert.equal(response.status,200);
 const payload=await response.json();
 assert.deepEqual(payload.items,[]);
 assert.equal(sourceCalls,11,'six RSS discovery feeds and five publisher pages are fetched');
 assert.equal(payload.sources.length,11);
 assert.equal(payload.items.length,0);
});



test('regional discovery includes SCRA and SC Commerce, parses their dated articles, and expands the news shortlist', async () => {
 const now=Date.parse('2026-12-18T12:00:00Z');
 const description='A South Carolina technology development describes startup funding, product capabilities, research commercialization, and practical work across the state, with details that help founders and builders understand what is changing.';
 const listings={
  'https://scra.org/stay-connected/news/':'<nav><a href="/our-strategic-initiatives/">Our Strategic Initiatives</a></nav><a href="/six-more-tech-catalyst-fund-awards/">South Carolina Research Authority announces more technology startup awards</a>',
  'https://www.sccommerce.com/newsroom/all':'<nav><a href="/newsroom/all">All news and press releases</a></nav><a href="/newsroom/aithelite-selects-charleston-county-us-headquarters">AithELITE selects Charleston County for US headquarters</a>',
 };
 const pages={
  'https://scra.org/six-more-tech-catalyst-fund-awards/':'<meta property="og:description" content="'+description+'"><time datetime="2026-12-17T12:00:00Z"></time>',
  'https://www.sccommerce.com/newsroom/aithelite-selects-charleston-county-us-headquarters':'<meta property="og:description" content="'+description+'"><script type="application/ld+json">{"datePublished":"2026-12-18"}</script>',
 };
 const fetched=[];
 const fetchPage=async(url)=>{fetched.push(url);return new Response(pages[url]||listings[url]||'',{status:200});};
 const result=await collectRegionalNews(fetchPage,now);
 const items=result.items;
 assert.ok(!fetched.includes('https://scra.org/our-strategic-initiatives/'),'navigation links are not treated as article candidates');
 assert.ok(items.some(x=>x.publisher==='South Carolina Research Authority'&&x.dateTime==='2026-12-17'));
 assert.ok(items.some(x=>x.publisher==='South Carolina Department of Commerce'&&x.dateTime==='2026-12-18'));
 const many=Array.from({length:5},(_,i)=>({title:'Charleston technology story '+i,summary:description,dateTime:'2026-12-'+String(18-i).padStart(2,'0'),region:'Charleston',url:'https://example.org/story-'+i}));
 const curated=curateNewsletterSources({news:many},now);
 assert.equal(curated.filter(x=>x.type==='News').length,4,'the editor reserves space for projects and community needs instead of letting news dominate');
});

test('weekly newsletter automatically includes verified regional reporting without adding editor controls', () => {
 const editor=readFileSync(new URL('../clubhouse/newsletter-editor.js',import.meta.url),'utf8');
 assert.match(editor,/functions\.invoke\('newsletter-regional-sources'/);
 assert.match(editor,/news:\[\.\.\./);
 assert.match(editor,/regionalStatus==='loading'/);
 assert.match(editor,/charleston\|lowcountry/i);
});

test('real Trophy Case opens privately without awarding game points; souvenirs stay separate',()=>{
  let opened=0;
  const h=harness({saved:{v:1,name:'Sam',room:'lobby',loc:{lanyard:'case'}},io:{trophies:{open(){opened++;}}}});
  const before=h.game.snapshot().score;
  h.run('examine trophy case');
  assert.equal(opened,1);
  assert.match(h.text(),/real milestones/);
  assert.doesNotMatch(h.text(),/lanyard/);
  assert.equal(h.game.snapshot().score,before);
  h.take(); h.run('examine souvenir shelf');
  assert.match(h.text(),/lanyard/);
  assert.equal(opened,1);
  h.run('go to workshop'); h.take(); h.run('read pegboard');
  assert.match(h.text(),/HAVE A PROBLEM TO SOLVE/);
  assert.doesNotMatch(h.text(),/The Spark|The Connector|Trophy Case/);
  h.run('trophies'); assert.equal(opened,2);
});

test('Pegboard asks for fresh published needs each opening and ignores a late reply after leaving', async()=>{
  let snapshot={status:'ok',items:[]}, resolve, n=0;
  const h=harness({saved:{v:1,name:'Sam',room:'workshop'},needs:()=>snapshot,refreshNeeds:()=>{n++;return new Promise(r=>resolve=r);}});
  h.run('read pegboard'); await Promise.resolve(); assert.equal(n,1);
  snapshot={status:'ok',items:[{title:'New request',summary:'Help',capabilities:['design'],actionLabel:'Respond',actionUrl:'https://example.org/need'}]};
  resolve(); await new Promise(r=>setImmediate(r));
  assert.match(h.text(),/New request/); assert.match(h.text(),/Find collaborators for these skills/);
  h.take(); h.run('read pegboard'); await Promise.resolve(); assert.equal(n,2);
  h.run('go to lobby'); h.take(); resolve(); await new Promise(r=>setImmediate(r));
  assert.doesNotMatch(h.text(),/New request/);
});
test('YARN TEXT opens the text-first real collaborator view instead of printing fictional scores',()=>{
  const calls=[];
  const h=harness({saved:{v:1,name:'Sam',room:'lounge'},io:{yarnwall:{open:via=>calls.push(via)}}});
  h.run('yarn text');
  assert.deepEqual(calls,['text']);
  assert.doesNotMatch(h.text(),/█/);
});

test('Nearify event actions change with the public calendar phase and strip all private or unrelated parameters', () => {
  const id = '5b36eeb2-2d37-4d0e-b357-bdb7d0752144';
  const input = 'https://nearify.org/join/?event=' + id + '&guest_token=PRIVATE&web=1#private';
  assert.deepEqual(nearifyEventRef(input), { id, slug: '' });
  for (const [phase, label, path] of [
    ['before', 'Prepare in Nearify', '/events/event.html?id='],
    ['during', 'Check in on Nearify', '/join/?event='],
    ['after', 'Reconnect in Nearify', '/events/event.html?id='],
  ]) {
    const a = nearifyEventAction(input, phase);
    assert.equal(a.label, label);
    assert.equal(a.url, 'https://nearify.org' + path + id + '&web=1');
  }
  assert.equal(nearifyEventAction('https://nearify.org/events/event.html?slug=demo', 'during').label, 'Open event in Nearify');
  assert.equal(nearifyEventAction('https://evil.test/join/?event=' + id, 'during'), null);
  assert.equal(nearifyEventAction('https://nearify.org/connections/?event=' + id, 'after'), null);
  assert.equal(nearifyEventAction('https://nearify.org/join/?event=invalid', 'after'), null);
});

test('Lounge follow-up resolves a Nearify handoff only to matching public CharlestonHacks events', () => {
  const id = '5b36eeb2-2d37-4d0e-b357-bdb7d0752144';
  const other = '1b36eeb2-2d37-4d0e-b357-bdb7d0752144';
  const handoff = nearifyHandoff('#event=' + id + '&slug=show-and-tell&guest_token=PRIVATE');
  assert.deepEqual(handoff, { id, slug: 'show-and-tell' });
  assert.equal(nearifyHandoff('#event=invalid&slug=javascript%3Aalert'), null);
  assert.equal(nearifyHandoff('#slug=show-and-tell'), null);
  const recent = { title: 'Show & Tell', isCharlestonHacks: true, phase: 'after', nearifyRef: { id, slug: '' } };
  const future = { title: 'Coffee', isCharlestonHacks: true, phase: 'before', nearifyRef: { id: other, slug: 'show-and-tell' } };
  const calendar = { status: 'ok', recent, featured: future, all: [future] };
  assert.equal(eventConversation(calendar, handoff), recent);
  assert.equal(eventConversation(calendar, { id: other, slug: 'show-and-tell' }), future);
  assert.equal(eventConversation(calendar, { id: 'invalid', slug: 'show-and-tell' }), null);
  assert.equal(eventConversation(calendar), recent);
  assert.equal(eventConversation({ ...calendar, recent: null, recentEvents: [recent] }, handoff), recent);
  assert.equal(eventConversation({ ...calendar, featured: { ...future, phase: 'during' } }).phase, 'during');
  assert.equal(eventConversation({ ...calendar, status: 'unavailable' }, handoff), null);
  assert.equal(eventConversation({ ...calendar, recent: { ...recent, isCharlestonHacks: false } }, handoff), null);
});

test('Lounge arrival invites event conversation without changing adventure navigation', () => {
  let calls = 0;
  const h = harness({ io: { eventConversation: () => calls++ } });
  begin(h);
  assert.equal(calls, 0);
  h.run('north'); h.run('west');
  assert.equal(h.game.state.room, 'lounge');
  assert.equal(calls, 1);
  h.run('look'); assert.equal(calls, 1);
  h.run('east'); h.run('west'); assert.equal(calls, 2);
});

test('workspace returns carry only the public event reference, including from explicit OAuth', () => {
  const id = '5b36eeb2-2d37-4d0e-b357-bdb7d0752144';
  const handoff = nearifyHandoff('#event=' + id + '&slug=show-tell&token=private');
  const fragment = '#event=' + id + '&slug=show-tell';
  assert.equal(eventHandoffFragment(handoff), fragment);
  assert.equal(eventHandoffFragment({ ...handoff, guest_token: 'private' }), fragment);
  assert.equal(eventHandoffFragment({ id: 'bad', slug: 'javascript:bad' }), '');
  assert.equal(eventHandoffFragment(null), '');
  assert.deepEqual(nearifyHandoff(eventHandoffFragment({slug: 'public-event'})), { id: '', slug: 'public-event' });
  const values = new Map();
  const storage = { getItem: k => values.get(k) || null, setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k) };
  const now = 1000000;
  rememberWorkspaceEvent(storage, handoff, now);
  assert.deepEqual(takeWorkspaceEvent(storage, now + 10, now + 500), handoff);
  assert.equal(takeWorkspaceEvent(storage, now + 10, now + 500), null, 'consumed once');
  rememberWorkspaceEvent(storage, handoff, now);
  assert.equal(takeWorkspaceEvent(storage, null, now + 500), null, 'no OAuth return marker');
  rememberWorkspaceEvent(storage, handoff, now);
  assert.equal(takeWorkspaceEvent(storage, now + 20000, now + 30000), null, 'other sign-in attempt');
  rememberWorkspaceEvent(storage, handoff, now);
  assert.equal(takeWorkspaceEvent(storage, now + 10, now + 600001), null, 'expired');
});

test('archived Nearify handoff preserves specific old event context using public source attribution', async () => {
  const id = '5b36eeb2-2d37-4d0e-b357-bdb7d0752144';
  const handoff = { id, slug: 'show-tell-2026-11-17' };
  const record = { id, slug: handoff.slug, name: 'Show & Tell', starts_at: '2026-11-17T22:30:00Z',
    ends_at: null, description: 'CharlestonHacks is bringing creatives, technologists, entrepreneurs and builders together.' };
  const now = Date.parse('2026-12-20T00:00:00Z');
  assert.equal(archivePartnerEvent(record), true);
  assert.equal(archivePartnerEvent({ ...record, source: 'meetup_techyeet' }), false);
  assert.equal(archivePartnerEvent({ name: 'Other', description: 'TechYeet invites CharlestonHacks members to attend.' }), false);
  assert.equal(archivePartnerEvent({ name: 'Other', description: 'CharlestonHacks fans are welcome.' }), false);
  assert.equal(archivePartnerEvent({ name: 'HarborHack 2026', description: 'CharlestonHacks presents HarborHack 2026' }), true);
  const card = archivedEventCard(record, handoff, now);
  assert.equal(card.title, 'Show & Tell');
  assert.match(card.when, /Nov 17, 2026/);
  assert.equal(card.phase, 'after');
  assert.equal(card.nearifyUrl, 'https://nearify.org/events/event.html?id=' + id + '&web=1');
  assert.equal(archivedEventCard({ ...record, id: '1b36eeb2-2d37-4d0e-b357-bdb7d0752144' }, handoff, now), null);
  assert.equal(archivedEventCard({ ...record, description: 'Unrelated event' }, handoff, now), null);
  assert.equal(archivedEventCard(record, handoff, Date.parse('2026-11-17T23:00:00Z')), null);
  let requests = 0;
  const fetchImpl = async (href, init) => {
    requests++;
    const url = new URL(href);
    assert.equal(url.origin, 'https://unndeygygkgodmmdnlup.supabase.co');
    assert.equal(url.pathname, '/rest/v1/events');
    assert.equal(url.searchParams.get('id'), 'eq.' + id);
    assert.equal(url.searchParams.get('deleted_at'), 'is.null');
    assert.equal(url.searchParams.get('select'), 'id,name,slug,starts_at,ends_at,description');
    assert.equal(url.searchParams.get('limit'), '1');
    assert.equal(init.method, 'GET');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.equal(init.redirect, 'error');
    assert.deepEqual(Object.keys(init.headers).sort(), ['Accept', 'apikey']);
    assert.match(init.headers.apikey, /^sb_publishable_/);
    return { ok: true, json: async () => [record] };
  };
  assert.deepEqual(await loadArchivedNearifyEvent(handoff, { fetchImpl, now }), card);
  assert.equal(await loadArchivedNearifyEvent({ id: 'bad' }, { fetchImpl, now }), null);
  assert.equal(requests, 1, 'only verified UUID lookups perform a request');
  assert.equal(await loadArchivedNearifyEvent(handoff, { fetchImpl: async () => ({ ok: false }), now }), null);
  assert.equal(await loadArchivedNearifyEvent(handoff, { fetchImpl: async () => { throw Error('offline'); }, now }), null);
  assert.equal(await loadArchivedNearifyEvent(handoff, { fetchImpl: async () => ({ ok: true, json: async () => [] }), now }), null);
});
test('event context survives an explicit OAuth round trip, but never becomes a visit history', () => {
  const map = new Map();
  const storage = { setItem: (k,v) => map.set(k,v), getItem: k => map.get(k), removeItem: k => map.delete(k) };
  const handoff = { id: '5b36eeb2-2d37-4d0e-b357-bdb7d0752144', slug: 'show-tell' };
  rememberEventHandoff(storage, { ...handoff, guest_token: 'PRIVATE' }, 1000);
  assert.ok(![...map.values()][0].includes('PRIVATE'));
  assert.equal(takeEventHandoff(storage, '', 2000), null);
  assert.deepEqual(takeEventHandoff(storage, '?code=synthetic', 2000), handoff);
  assert.equal(map.size, 0);
  assert.equal(takeEventHandoff(storage, '?code=synthetic', 2000), null);
  rememberEventHandoff(storage, handoff, 1000);
  assert.equal(takeEventHandoff(storage, '?code=synthetic', 31 * 60 * 1000), null);
  assert.equal(map.size, 0);
});


test('Member Desk does not duplicate account controls or event previews from the side panel', () => {
 const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
 const ui = readFileSync(new URL('../clubhouse/desk-ui.js', import.meta.url), 'utf8');
 const app = readFileSync(new URL('../clubhouse/app.js', import.meta.url), 'utf8');
 assert.doesNotMatch(html, /deskAcctH|deskWho|deskSignin|deskSignoutRow|id="nextEvent"/);
 assert.doesNotMatch(ui, /renderAccount\(|deskSignout/);
 assert.doesNotMatch(app, /\$\('#nextEvent'\)|hostBriefing\(/);
});

test('published story history suppresses repeats by canonical URL and title while allowing service notices', () => {
 const source=[
  {type:'News',title:'Serval opens Charleston office',url:'https://example.com/serval?utm_source=mail'},
  {type:'News',title:'Serval opens Charleston office',url:'https://different.example/reprint'},
  {type:'News',title:'New robotics lab opens',url:'https://example.com/robotics'},
  {type:'Event',title:'Talks on Tap',url:'https://meetup.com/event/1'},
  {type:'From the Unclaimed',title:'Need a designer',url:'https://charlestonhacks.com/need/1'},
 ];
 const history=[{canonical_url:'https://example.com/serval',title:'Serval opens Charleston office'}];
 assert.equal(canonicalNewsletterUrl('https://example.com/serval/?utm_campaign=x'),'https://example.com/serval');
 assert.deepEqual(filterPreviouslyPublishedStories(source,history).map(x=>x.title),['New robotics lab opens','Talks on Tap','Need a designer']);
});

test('newsletter history is administrator-only and records only canonical public story URLs', async () => {
 const rows=[];let recordArgs=null;
 const deps={
  env:()=> 'configured',authenticate:async()=> 'admin-id',isEditor:async()=>true,
  list:async()=>rows,
  record:async(_url,_service,actor,subject,items)=>{recordArgs={actor,subject,items};rows.push(...items.map(x=>({canonical_url:x.canonical_url,title:x.title})));return true;}
 };
 const handler=createNewsletterHistoryHandler(deps);
 const request=(body)=>new Request('https://project.supabase.co/functions/v1/newsletter-history',{
  method:'POST',headers:{Origin:'https://charlestonhacks.com',Authorization:'Bearer token','Content-Type':'application/json'},body:JSON.stringify(body)
 });
 const saved=await handler(request({action:'publish',subject:'A new issue',items:[{title:'A local story',url:'https://example.org/story/?utm_source=email#top'}]}));
 assert.equal(saved.status,200);
 assert.equal(recordArgs.items[0].canonical_url,'https://example.org/story');
 assert.equal(recordArgs.actor,'admin-id');
 const history=await handler(request({action:'history'}));
 assert.equal(history.status,200);
 assert.equal((await history.json()).items.length,1);
 const blocked=createNewsletterHistoryHandler({...deps,isEditor:async()=>false});
 assert.equal((await blocked(request({action:'history'}))).status,403);
 const bad=await handler(request({action:'publish',subject:'Issue',items:[{title:'Unsafe',url:'javascript:alert(1)'}]}));
 assert.equal(bad.status,400);
});
