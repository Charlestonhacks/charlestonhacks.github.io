// Clubhouse presence registry: the seven integration checks, automated.
// Runs ONLY against a local Supabase stack started with `supabase start` (Docker).
// It refuses to run against anything that is not localhost.
//
//   supabase start                       # in any folder initialised with `supabase init`
//   cd docs/clubhouse/phase0/integration && npm install && npm test
//
// Optional: FULL_WAIT=1 waits the real 90-second lease instead of fast-forwarding it.
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHmac, randomUUID } from 'node:crypto';

/* ---------- environment (local only) ---------- */
function localEnv() {
  const raw = execSync('supabase status -o env', { encoding: 'utf8' });
  const env = Object.fromEntries(raw.split('\n').filter((l) => l.includes('=')).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, '')]; }));
  const api = env.API_URL; const db = env.DB_URL;
  if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(api) || !/@(127\.0\.0\.1|localhost):/.test(db)) throw new Error('Refusing to run: not a local Supabase stack');
  return { api, db, anon: env.ANON_KEY, service: env.SERVICE_ROLE_KEY, jwtSecret: env.JWT_SECRET };
}
const E = localEnv();
const db = new pg.Client({ connectionString: E.db }); await db.connect();
const admin = createClient(E.api, E.service, { auth: { persistSession: false } });
const here = new URL('..', import.meta.url);
const sql = (f) => readFileSync(new URL(f, here), 'utf8');

/* ---------- reporting ---------- */
const results = [];
let current = '';
const check = (cond, msg) => { results.push({ check: current, ok: !!cond, msg }); console.log(`${cond ? '  ok  ' : '  FAIL'} ${msg}`); };
const section = (s) => { current = s; console.log(`\n${s}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- catalog snapshot (proves nothing else changes) ---------- */
const SNAPSHOT = `SELECT md5(string_agg(x, '|' ORDER BY x)) AS h FROM (
  SELECT 'pol:'||schemaname||'.'||tablename||'.'||policyname||':'||cmd||':'||coalesce(qual,'')||':'||coalesce(with_check,'') x FROM pg_policies
  UNION ALL SELECT 'grant:'||table_schema||'.'||table_name||':'||grantee||':'||privilege_type FROM information_schema.role_table_grants WHERE table_name NOT LIKE 'clubhouse_presence%'
  UNION ALL SELECT 'fn:'||n.nspname||'.'||p.proname||':'||md5(pg_get_functiondef(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('public','private','realtime') AND p.proname NOT LIKE 'clubhouse_presence%' AND p.prokind='f') s`;

/* ---------- setup ---------- */
await db.query(sql('integration/local-fixtures.sql'));
await db.query(sql('20261215_clubhouse_presence_registry_rollback.sql'));
const before = (await db.query(SNAPSHOT)).rows[0].h;
await db.query(sql('20261215_clubhouse_presence_registry.sql'));
await db.query("NOTIFY pgrst, 'reload schema'");
await sleep(1500);

const PASSWORD = 'local-test-' + randomUUID();
async function member(label, { profile = true, disabled = false } = {}) {
  const email = `${label}-${Date.now()}@example.test`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  if (profile) await db.query('INSERT INTO public.community (user_id, name, is_disabled) VALUES ($1, $2, $3)', [data.user.id, label, disabled]);
  return { email, id: data.user.id, label };
}
// One "browser tab": its own client, its own session id.
async function tab(m) {
  const c = createClient(E.api, E.anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: m.email, password: PASSWORD });
  if (error) throw error;
  let bytes = 0; let calls = 0;
  const rpc = async (fn, args) => { calls++; const r = await c.rpc(fn, args); bytes += JSON.stringify(r.data ?? r.error ?? '').length; return r; };
  const session = randomUUID();
  return {
    c, session, stats: () => ({ calls, bytes }),
    beat: (room) => rpc('clubhouse_presence_heartbeat', { p_session: session, p_room: room }),
    list: (known) => rpc('clubhouse_presence_list', known ? { p_known: known } : {}),
    leave: (all = false) => rpc('clubhouse_presence_leave', all ? {} : { p_session: session }),
  };
}
const names = (r) => (r.data?.people || []).map((p) => `${p.name}@${p.room}`).sort().join(',');
const ada = await member('Ada'); const ben = await member('Ben');
const dee = await member('Dee', { disabled: true }); const nop = await member('NoProfile', { profile: false });

/* 1 */ section('1. Authorization over HTTP');
{
  const anon = createClient(E.api, E.anon, { auth: { persistSession: false } });
  const r = await anon.rpc('clubhouse_presence_list');
  check(r.error, `visitor (anon key) is refused (${r.error?.code || r.status})`);
  const tn = await tab(nop); const rn = await tn.beat('lobby');
  check(rn.error?.code === '42501', 'signed in without a profile cannot become visible');
  const td = await tab(dee); const rd = await td.beat('lobby');
  check(rd.error?.code === '42501', 'disabled member cannot become visible');
  const ta = await tab(ada); const ri = await ta.list();
  check(ri.data?.visible === false && ri.data.people.length === 0, 'opt-in is off by default: invisible member sees no one');
  const pub = await ta.c.from('clubhouse_presence').select('*');
  const priv = await ta.c.schema('private').from('clubhouse_presence').select('*');
  check(pub.error && priv.error, `the registry table is unreachable through the Data API (${pub.error?.code}, ${priv.error?.code})`);
}

/* 2 */ section('2. No impersonation over HTTP');
{
  const ta = await tab(ada); await ta.beat('lounge');
  const tb = await tab(ben);
  const hijack = await tb.c.rpc('clubhouse_presence_heartbeat', { p_session: ta.session, p_room: 'roof' });
  check(hijack.error?.code === '22023', 'reusing another member\'s session id is refused');
  const extra = await tb.c.rpc('clubhouse_presence_heartbeat', { p_session: randomUUID(), p_room: 'roof', p_name: 'Ada' });
  check(extra.error, `extra identity parameters are rejected (${extra.error?.code})`);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b64({ alg: 'HS256', typ: 'JWT' }); const body = b64({ sub: ada.id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 600 });
  const forged = `${head}.${body}.${createHmac('sha256', 'not-the-project-secret-but-long-enough-xx').update(`${head}.${body}`).digest('base64url')}`;
  const res = await fetch(`${E.api}/rest/v1/rpc/clubhouse_presence_list`, { method: 'POST', headers: { apikey: E.anon, Authorization: `Bearer ${forged}`, 'Content-Type': 'application/json' }, body: '{}' });
  check(res.status === 401, `a forged token claiming to be Ada is rejected (HTTP ${res.status})`);
  await tb.beat('workshop');
  const seen = await tb.list();
  check(names(seen) === 'Ada@lounge,Ben@workshop', `names come from verified profiles (${names(seen)})`);
  await ta.leave(true); await tb.leave(true);
}

/* 3 */ section('3. Multiple tabs');
{
  const a1 = await tab(ada); const a2 = await tab(ada); const b = await tab(ben);
  await a1.beat('lounge'); await a2.beat('sandbox'); await b.beat('lobby');
  check(names(await b.list()) === 'Ada@sandbox,Ben@lobby', 'a member with two tabs appears once, in the latest room');
  await a2.leave();
  check(names(await b.list()) === 'Ada@lounge,Ben@lobby', 'closing one tab keeps the other visible');
  await a1.leave();
  check(names(await b.list()) === 'Ben@lobby', 'closing the last tab removes the member');
  check((await a1.list()).data.visible === false, 'and they stop seeing others');
  await b.leave(true);
}

/* 4 */ section('4. Prompt revocation');
{
  const a = await tab(ada); const b = await tab(ben);
  await a.beat('lobby'); await b.beat('roof');
  const t0 = Date.now();
  await db.query('UPDATE public.community SET is_disabled = true WHERE user_id = $1', [ben.id]);
  let gone = null; let blind = null;
  while (Date.now() - t0 < 15000 && (gone === null || blind === null)) {
    if (gone === null && !names(await a.list()).includes('Ben')) gone = Date.now() - t0;
    if (blind === null && (await b.list()).data?.visible === false) blind = Date.now() - t0;
    await sleep(250);
  }
  check(gone !== null && gone < 10000, `disabled member disappears for others on their next poll (${gone} ms; poll interval 10 s)`);
  check(blind !== null && blind < 10000, `disabled member loses sight of others on their next poll (${blind} ms)`);
  check((await b.beat('roof')).error?.code === '42501', 'disabled member cannot re-appear');
  await db.query('UPDATE public.community SET is_disabled = false WHERE user_id = $1', [ben.id]);
  await a.leave(true); await b.leave(true);
}

/* 5 */ section('5. Sign-out');
{
  const a = await tab(ada); const b = await tab(ben);
  await a.beat('lobby'); await b.beat('lounge');
  await b.leave(); await b.c.auth.signOut();
  check(names(await a.list()) === 'Ada@lobby', 'signing out from the Clubhouse (leave, then sign out) removes the member at once');
  check((await b.beat('lounge')).error, 'a signed-out client cannot heartbeat');
  const b2 = await tab(ben); await b2.beat('lounge'); await b2.c.auth.signOut();   // signed out elsewhere: no leave call
  check(names(await a.list()).includes('Ben'), 'signed out in another tab: still listed until the lease lapses');
  if (process.env.FULL_WAIT) await sleep(92000);
  else await db.query("UPDATE private.clubhouse_presence SET expires_at = now() - interval '1 second' WHERE session_id = $1", [b2.session]);
  check(!names(await a.list()).includes('Ben'), `then removed when the 90-second lease lapses (${process.env.FULL_WAIT ? 'waited' : 'fast-forwarded'})`);
  await a.leave(true);
}

/* 6 */ section('6. Dropped connection, reconnect and expiry');
{
  const a = await tab(ada); const b = await tab(ben);
  await a.beat('lobby'); await b.beat('workshop');
  // Network drop: Ben's heartbeats stop.
  if (process.env.FULL_WAIT) await sleep(92000);
  else await db.query("UPDATE private.clubhouse_presence SET expires_at = now() - interval '1 second' WHERE session_id = $1", [b.session]);
  check(names(await a.list()) === 'Ada@lobby', 'a tab that stops heartbeating disappears within its 90-second lease');
  await b.beat('workshop');
  check(names(await a.list()) === 'Ada@lobby,Ben@workshop', 'the same tab reappears as soon as its connection returns');
  await a.beat('lobby');
  const { rows } = await db.query("SELECT count(*)::int AS n FROM private.clubhouse_presence WHERE expires_at <= now()");
  check(rows[0].n === 0, 'expired rows are purged by the next heartbeat (no lingering history)');
  const persist = await db.query("SELECT relpersistence FROM pg_class WHERE oid = 'private.clubhouse_presence'::regclass");
  check(persist.rows[0].relpersistence === 'u', 'the registry is UNLOGGED (no WAL or point-in-time copies)');
  await a.leave(true); await b.leave(true);
}

/* 7 */ section('7. Resource use and no disruption');
{
  const V = Number(process.env.VISIBLE || 25); const MINUTES = Number(process.env.MINUTES || 2);
  const members = []; for (let i = 0; i < V; i++) members.push(await member(`Load${i}`));
  const tabs = await Promise.all(members.map(tab));
  const rooms = ['lobby', 'lounge', 'workshop', 'sandbox'];
  await Promise.all(tabs.map((t, i) => t.beat(rooms[i % 4])));
  await db.query('SELECT pg_stat_statements_reset()').catch(() => {});
  const tags = new Map(); const t0 = Date.now(); const lat = [];
  // Production cadence: heartbeat every 30 s, list every 10 s, room change about every 4 minutes.
  while (Date.now() - t0 < MINUTES * 60000) {
    const tick = Date.now();
    await Promise.all(tabs.map(async (t, i) => {
      const s = Date.now(); const r = await t.list(tags.get(i)); lat.push(Date.now() - s);
      if (r.data?.tag) tags.set(i, r.data.tag);
      if (((Date.now() - t0) / 1000) % 30 < 10) await t.beat(Math.random() < 0.04 ? rooms[(i + 1) % 4] : rooms[i % 4]);
    }));
    await sleep(Math.max(0, 10000 - (Date.now() - tick)));
  }
  const calls = tabs.reduce((n, t) => n + t.stats().calls, 0); const bytes = tabs.reduce((n, t) => n + t.stats().bytes, 0);
  lat.sort((x, y) => x - y); const p95 = lat[Math.floor(lat.length * 0.95)];
  const perHour = Math.round(calls / MINUTES * 60);
  console.log(`     ${V} visible tabs, ${MINUTES} min: ${calls} calls (${perHour}/h), ${(bytes / 1024).toFixed(1)} KiB payload, list p95 ${p95} ms`);
  check(perHour <= V * 8 * 60 * 1.1, `requests stay at about 8 per visible tab per minute (${perHour}/h for ${V})`);
  check(p95 < 250, `list p95 latency under 250 ms locally (${p95} ms)`);
  const stmt = await db.query("SELECT coalesce(sum(total_exec_time),0)::numeric(10,1) AS ms FROM pg_stat_statements WHERE query ILIKE '%clubhouse_presence%'").catch(() => null);
  if (stmt) console.log(`     database time in presence functions: ${stmt.rows[0].ms} ms over ${MINUTES} min`);
  const rt = await db.query("SELECT count(*)::int AS n FROM realtime.messages WHERE topic LIKE 'clubhouse%'");
  check(rt.rows[0].n === 0, 'no Realtime messages are produced (zero Realtime quota)');
  const after = (await db.query(SNAPSHOT)).rows[0].h;
  check(before === after, 'existing policies, grants and functions are unchanged by the migration');
  await Promise.all(tabs.map((t) => t.leave(true)));
}

/* ---------- teardown ---------- */
await db.query(sql('20261215_clubhouse_presence_registry_rollback.sql'));
const left = (await db.query("SELECT count(*)::int AS n FROM pg_proc WHERE proname LIKE 'clubhouse_presence%'")).rows[0].n;
check(left === 0, 'rollback leaves nothing behind');
await db.end();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
