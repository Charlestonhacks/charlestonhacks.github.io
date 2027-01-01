#!/usr/bin/env node
// Clubhouse presence release smoke test against PRODUCTION, read-only.
//
//   node tests/clubhouse_release_smoke.mjs <stage>
//     auto      work out the stage and check the safety properties that apply
//     pre       before anything: no presence functions, the site as it is today
//     migrated  after the database migrations: functions exist, visitors refused
//     released  after deploying the site: the page carries the presence code
//
// Signed out only. It sends the site's public (publishable) key, exactly as any
// visitor's browser does. It never signs in, reads member data or writes
// anything: visitors have no permission to run the presence functions, so the
// calls below are refused before any code runs. Run by
// .github/workflows/clubhouse-release-smoke.yml (manual).
import { readFileSync } from 'node:fs';

const SITE = 'https://charlestonhacks.com';
const API = 'https://mqbsjlgnsirqsmfnreqd.supabase.co';
const stage = process.argv[2];
if (!['auto', 'pre', 'migrated', 'released'].includes(stage)) { console.error('stage: auto | pre | migrated | released'); process.exit(2); }
const KEY = (readFileSync(new URL('../assets/js/supabaseClient.js', import.meta.url), 'utf8').match(/"(sb_publishable_[A-Za-z0-9_-]+)"/) || [])[1];
if (!KEY) { console.error('publishable key not found in assets/js/supabaseClient.js'); process.exit(2); }

let failures = 0;
const check = (ok, label, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : ` :: ${detail}`}`); if (!ok) failures += 1; };
const get = async (url, init) => { const r = await fetch(url, init); return { status: r.status, text: await r.text() }; };
const api = (path, init = {}) => get(`${API}${path}`, { ...init, headers: { apikey: KEY, 'content-type': 'application/json', ...(init.headers || {}) } });

// Website
const home = await get(`${SITE}/`);
const nav = home.text.slice(home.text.indexOf('id="primary-nav"'), home.text.indexOf('</nav>'));
const labels = [...nav.matchAll(/<a href="[^"]+"[^>]*>([^<]+)<\/a>/g)].map((m) => m[1].trim());
check(home.status === 200 && JSON.stringify(labels) === JSON.stringify(['Mission', 'Events', 'Innovation Engine', 'Clubhouse', 'Moments', 'About', 'Board', 'Follow', 'Support']), 'homepage navigation unchanged', JSON.stringify(labels));
const page = await get(`${SITE}/clubhouse/`);
// What the live page must say is what this commit says, so an approved change never needs a second edit here.
const source = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
const tag = (html, pattern) => (html.match(pattern) || [])[0];
const ROBOTS = /<meta name="robots"[^>]*>/; const CSP = /<meta http-equiv="Content-Security-Policy"[^>]*>/;
check(page.status === 200 && !!tag(source, ROBOTS) && tag(page.text, ROBOTS) === tag(source, ROBOTS), 'Clubhouse is up, with the search engine setting in Git', tag(page.text, ROBOTS));
check(!!tag(source, CSP) && tag(page.text, CSP) === tag(source, CSP), 'Content-Security-Policy is the one in Git', tag(page.text, CSP));
const ui = await get(`${SITE}/clubhouse/presence-ui.js`);
const sync = await api('/rest/v1/rpc/clubhouse_presence_sync', { method: 'POST', body: JSON.stringify({ p_session: '00000000-0000-4000-8000-000000000000', p_room: 'lobby', p_known: null }) });
const installed = sync.status !== 404;
const deployed = page.text.includes('id="presenceBtn"');
const found = deployed ? 'released' : installed ? 'migrated' : 'pre';
console.log(`detected stage: ${found}${deployed ? ` (browser switch ${/PRESENCE_ENABLED = true/.test(ui.text) ? 'on' : 'off'})` : ''}`);
if (stage !== 'auto') check(found === stage, `stage is "${stage}"`, `found "${found}"`);
if (deployed) check(installed, 'the site is never deployed ahead of the database functions', 'site deployed but functions missing');
if (found === 'released') {
  check(page.text.includes('id="presenceBtn"') && /\/clubhouse\/app\.js\?v=20\d{6}[0-9a-z]*"/.test(page.text), 'deployed page carries the presence controls');
  check(ui.status === 200 && /export const PRESENCE_ENABLED = true;/.test(ui.text), 'presence switched on in the browser code', ui.status);
} else {
  check(!page.text.includes('id="presenceBtn"') && ui.status === 404, 'site not yet deployed (as expected at this stage)', `${ui.status}`);
}

// Database, as a signed-out visitor
if (!installed) {
  check(sync.status === 404, 'presence functions not installed yet', `${sync.status} ${sync.text.slice(0, 120)}`);
} else {
  check(sync.status === 401 && /42501|permission denied/.test(sync.text), 'presence functions installed and refused to visitors', `${sync.status} ${sync.text.slice(0, 160)}`);
}
const leave = await api('/rest/v1/rpc/clubhouse_presence_leave', { method: 'POST', body: '{}' });
check(installed ? leave.status === 401 : leave.status === 404, 'leave refused to visitors', `${leave.status}`);
for (const t of ['clubhouse_presence', 'clubhouse_presence_switch']) {
  const r = await api(`/rest/v1/${t}?select=*&limit=1`);
  check(r.status >= 400 && !r.text.startsWith('['), `${t} is not exposed through the Data API`, `${r.status}`);
}

console.log(`\n${failures} failure(s) at stage "${found}"`);
process.exit(failures ? 1 : 0);
