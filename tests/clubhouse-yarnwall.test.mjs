// The Yarn Wall (clubhouse/yarnwall.js): what is pinned, which yarn is drawn,
// and the remembered presence choice. Run: node --test tests/clubhouse-yarnwall.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildWall, applyFilter, portrait, initials, loadReal, sharedProjects, readConsent, writeConsent, EDGE_KINDS, STORAGE_PREFIX, CONSENT_KEY } from '../clubhouse/yarnwall.js';

const ME = '11111111-1111-4111-8111-111111111111';
const A = '22222222-2222-4222-8222-222222222222';
const B = '33333333-3333-4333-8333-333333333333';
const H = '44444444-4444-4444-8444-444444444444';
const P1 = '66666666-6666-4666-8666-666666666666', P2 = '77777777-7777-4777-8777-777777777777', P3 = '88888888-8888-4888-8888-888888888888';

function fakeClient({ session = true, tables = {} } = {}) {
  const calls = [];
  return {
    calls,
    auth: { getSession: async () => ({ data: { session: session ? { user: { id: 'auth-me' } } : null } }) },
    from(table) {
      const call = { table, ops: [] }; calls.push(call);
      const chain = new Proxy({}, { get(_, k) {
        if (k === 'then') return (res, rej) => Promise.resolve(typeof tables[table] === 'function' ? tables[table](call) : tables[table] || { data: [], error: null }).then(res, rej);
        return (...a) => { call.ops.push([k, ...a]); return chain; };
      } });
      return chain;
    },
  };
}

test('fiction and real yarn: real strands carry no weight, score or rank', () => {
  const wall = buildWall({
    me: { name: 'Ada Lovelace' },
    characters: [{ id: 'maya', name: 'Maya' }, { id: 'dev', name: 'Dev' }],
    fiction: { maya: { w: 5, n: ['waved'] }, dev: { w: 0, n: [] } },
    real: { me: { id: ME }, people: [{ id: A, name: 'Grace', photo: null, since: '2026-01-01' }, { id: B, name: 'Alan', photo: null }] },
  });
  assert.deepEqual(wall.nodes.map((n) => n.id), ['you', 'c:maya', 'm:' + A, 'm:' + B], 'characters you haven\'t met are not pinned');
  const realEdges = wall.edges.filter((e) => e.kind === 'connection');
  assert.equal(realEdges.length, 2);
  for (const e of realEdges) assert.deepEqual(Object.keys(e).sort(), ['kind', 'source', 'target'], 'no weight, strength or score on real yarn');
  assert.equal(wall.edges.find((e) => e.kind === 'fiction').w, undefined, 'character memories are not scored on the wall');
  assert.equal(wall.nodes[0].initials, 'AL');
});

test('only enabled kinds are drawn; future kinds are reserved', () => {
  assert.deepEqual(Object.entries(EDGE_KINDS).filter(([, k]) => k.enabled).map(([id]) => id), ['fiction', 'connection', 'project']);
  for (const id of ['adventure', 'nearify']) assert.equal(EDGE_KINDS[id].enabled, false);
  assert.equal(EDGE_KINDS.fiction.real, false);
  assert.equal(EDGE_KINDS.connection.real, true);
});

test('filters keep you pinned and separate real from fictional', () => {
  const wall = buildWall({ characters: [{ id: 'maya', name: 'Maya' }], fiction: { maya: { w: 2, n: [] } }, real: { people: [{ id: A, name: 'Grace' }] } });
  assert.deepEqual(applyFilter(wall, 'real').nodes.map((n) => n.id), ['you', 'm:' + A]);
  assert.deepEqual(applyFilter(wall, 'fiction').nodes.map((n) => n.id), ['you', 'c:maya']);
  assert.equal(applyFilter(wall, 'all').nodes.length, 3);
});

test('portraits only with photo consent and only from the project\'s public storage', () => {
  const url = STORAGE_PREFIX + 'avatars/x.png';
  assert.equal(portrait({ image_url: url, photo_visible: true }), url);
  assert.equal(portrait({ image_url: url, photo_visible: false }), null);
  assert.equal(portrait({ image_url: url }), null);
  assert.equal(portrait({ image_url: 'https://lh3.googleusercontent.com/a.png', photo_visible: true }), null);
  assert.equal(portrait({ image_url: 'javascript:alert(1)', photo_visible: true }), null);
  assert.equal(initials('  '), '?');
});

test('real yarn: accepted connections you are part of, hidden and disabled people never pinned', async () => {
  const c = fakeClient({ tables: {
    community: (call) => (call.ops.some((o) => o[0] === 'maybeSingle')
      ? { data: { id: ME, name: 'Ada', image_url: null, photo_visible: false, is_disabled: false }, error: null }
      : { data: [{ id: B, name: 'Zed', is_hidden: false }, { id: A, name: 'Alan', is_hidden: false, photo_visible: true, image_url: STORAGE_PREFIX + 'a.png' }, { id: H, name: 'Hidden', is_hidden: true }, { id: '55555555-5555-4555-8555-555555555555', name: 'Not Connected', is_hidden: false }], error: null }),
    connections: { data: [{ from_user_id: ME, to_user_id: A, status: 'accepted' }, { from_user_id: B, to_user_id: ME, status: 'accepted' }, { from_user_id: ME, to_user_id: H, status: 'accepted' }], error: null },
  } });
  const r = await loadReal(c);
  assert.deepEqual(r.people.map((p) => p.name), ['Alan', 'Zed'], 'alphabetical, never ranked; hidden or unconnected people excluded even if the server returned them');
  assert.equal(r.people[0].photo, STORAGE_PREFIX + 'a.png');
  const conn = c.calls.find((x) => x.table === 'connections');
  assert.deepEqual(conn.ops.find((o) => o[0] === 'eq'), ['eq', 'status', 'accepted'], 'pending requests are not yarn');
  assert.ok(conn.ops.some((o) => o[0] === 'or' && o[1] === `from_user_id.eq.${ME},to_user_id.eq.${ME}`));
  const people = c.calls.filter((x) => x.table === 'community')[1];
  assert.ok(people.ops.some((o) => o[0] === 'or' && o[1] === 'is_hidden.is.null,is_hidden.eq.false'));
  assert.ok(people.ops.some((o) => o[0] === 'or' && o[1] === 'is_disabled.is.null,is_disabled.eq.false'));
  assert.deepEqual(people.ops.find((o) => o[0] === 'select'), ['select', 'id, name, image_url, photo_visible, is_hidden, is_disabled'], 'no contact details, bios or skills');
  assert.ok(c.calls.every((x) => !x.ops.some((o) => ['insert', 'update', 'delete', 'upsert'].includes(o[0]))), 'the wall never writes');
});

test('real yarn: visitors get none; errors are errors, not "no friends"', async () => {
  assert.equal(await loadReal(fakeClient({ session: false })), null);
  const broken = fakeClient({ tables: { community: { data: { id: ME, name: 'Ada' }, error: null }, connections: { data: null, error: { code: '42501' } } } });
  await assert.rejects(loadReal(broken), (e) => e.code === '42501');
});

test('projects together: both on the team (not pending), still listed', async () => {
  const c = fakeClient({ tables: {
    project_members: { data: [
      { project_id: P1, user_id: ME, role: 'creator' }, { project_id: P1, user_id: A, role: 'member' },
      { project_id: P2, user_id: ME, role: 'member' }, { project_id: P2, user_id: A, role: 'pending' },
      { project_id: P3, user_id: ME, role: 'member', left_at: '2026-01-01' }, { project_id: P3, user_id: A, role: 'member' },
    ], error: null },
    projects: (call) => ({ data: [{ id: P1, title: 'Tide Alarm', status: 'active' }].filter((p) => call.ops.find((o) => o[0] === 'in' && o[1] === 'id')[2].includes(p.id)), error: null }),
  } });
  assert.deepEqual(await sharedProjects(c, ME, A), [{ id: P1, title: 'Tide Alarm', status: 'active' }]);
  assert.deepEqual(c.calls.find((x) => x.table === 'projects').ops.find((o) => o[0] === 'in' && o[1] === 'id')[2], [P1]);
});

test('presence consent: remembered only when chosen, per account, on this device', () => {
  const mem = new Map();
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v) };
  assert.equal(readConsent(storage, 'u1'), null, 'no choice until the member makes one');
  writeConsent(storage, 'u1', 'appear');
  writeConsent(storage, 'u2', 'private');
  assert.equal(readConsent(storage, 'u1'), 'appear');
  assert.equal(readConsent(storage, 'u2'), 'private');
  assert.equal(readConsent(storage, null), null);
  writeConsent(storage, 'u1', 'whatever');
  assert.equal(readConsent(storage, 'u1'), 'appear', 'only appear / private are ever stored');
  writeConsent(storage, 'u1', null);
  assert.equal(readConsent(storage, 'u1'), null, 'forgotten');
  mem.set(CONSENT_KEY, '{broken');
  assert.equal(readConsent(storage, 'u2'), null, 'a damaged record means "ask again", never "appear"');
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(readConsent(blocked, 'u1'), null);
  writeConsent(blocked, 'u1', 'appear');
});

test('the wall draws text safely, reads only, and remembers presence only by explicit choice', () => {
  const view = readFileSync(new URL('../clubhouse/yarnwall-view.js', import.meta.url), 'utf8');
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(view));
  assert.ok(!/\.insert\(|\.update\(|\.upsert\(|\.rpc\(/.test(view));
  const ui = readFileSync(new URL('../clubhouse/presence-ui.js', import.meta.url), 'utf8');
  assert.match(ui, /if \(choice === 'appear'\) presence\.optIn\(getRoom\(\)\); \/\/ their own remembered choice/);
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  assert.match(html, /img-src 'self' data: https:\/\/mqbsjlgnsirqsmfnreqd\.supabase\.co\/storage\/v1\/object\/public\/[ ;]/, 'portraits only from public storage');
  assert.match(html, /<input id="presenceRemember" type="checkbox">/);
  assert.doesNotMatch(html, /id="presenceRemember" type="checkbox" checked/, 'remembering is never pre-ticked');
});

test('active teammates are distinct from accepted connections, with no pending or departed seats', async () => {
  const C='99999999-9999-4999-8999-999999999999';
  const c = fakeClient({tables:{
    community: call => call.ops.some(o=>o[0]==='maybeSingle')
      ? {data:{id:ME,name:'Ada'}}
      : {data:[{id:A,name:'Both'},{id:B,name:'Teammate'},{id:H,name:'Hidden',is_hidden:true},{id:C,name:'Pending'}]},
    connections:{data:[{from_user_id:ME,to_user_id:A,status:'accepted'},{from_user_id:ME,to_user_id:C,status:'pending'}]},
    project_members:{data:[
      {project_id:P1,user_id:ME,role:'creator'}, {project_id:P1,user_id:A,role:'member'},
      {project_id:P1,user_id:B,role:'member'}, {project_id:P1,user_id:H,role:'member'},
      {project_id:P1,user_id:C,role:'pending'}, {project_id:P2,user_id:ME,role:'member',left_at:'yesterday'},
      {project_id:P2,user_id:C,role:'member'}, {project_id:P3,user_id:ME,role:'member'}, {project_id:P3,user_id:C,role:'member'},
    ]},
    projects:{data:[{id:P1,title:'Active',status:'active'},{id:P2,title:'Left',status:'open'},{id:P3,title:'Done',status:'completed'}]},
  }});
  const real=await loadReal(c);
  assert.deepEqual(real.people.map(p=>[p.name,p.connected,p.teammate]), [['Both',true,true],['Teammate',false,true]]);
  const wall=buildWall({real});
  assert.deepEqual(wall.edges.map(e=>e.kind), ['connection','project']);
  assert.ok(wall.edges.every(e=>!('w' in e)));
  const team=c.calls.filter(x=>x.table==='project_members')[1];
  assert.deepEqual(team.ops.find(o=>o[0]==='in'&&o[1]==='project_id'),['in','project_id',[P1]]);
  assert.ok(!c.calls.some(x=>x.table.startsWith('nearify')));
});
test('failed project membership reads preserve accepted connections, not false empty team results',async()=>{
  const c=fakeClient({tables:{
    community: call=>call.ops.some(o=>o[0]==='maybeSingle')?{data:{id:ME,name:'Ada'}}:{data:[{id:A,name:'Alan'}]},
    connections:{data:[{from_user_id:ME,to_user_id:A,status:'accepted'}]},
    project_members:{error:new Error('offline')},
  }});
  const real=await loadReal(c);
  assert.equal(real.projectsOk,false);
  assert.deepEqual(real.people.map(p=>[p.name,p.connected]),[['Alan',true]]);
});
