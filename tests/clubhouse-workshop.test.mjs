// The Workshop (clubhouse/workshop.js): commands, matching rules and the exact
// Innovation Engine calls it makes. Run: node --test tests/clubhouse-workshop.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorkshopUI } from '../clubhouse/workshop-ui.js';
import { parse, skillList, skillKey, overlap, rankProjects, skillDemand, findCollaborators, checkDraft, shapeProject, shapeOpportunity, unclaimedSuggestions, foundTeammate, createWorkshopData, definite, Stale } from '../clubhouse/workshop.js';
import { saveContinuation, readContinuation, clearContinuation, continuationCommand, CONTINUATION_KEY } from '../clubhouse/continuation.js';

const ME = { id: '11111111-1111-4111-8111-111111111111', user: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
const P1 = '22222222-2222-4222-8222-222222222222';
const P2 = '33333333-3333-4333-8333-333333333333';
const O1 = '44444444-4444-4444-8444-444444444444';
const OTHER = '55555555-5555-4555-8555-555555555555';

/** A recording stand-in for the Supabase client: every chain is logged; results come from `tables`. */
function fakeClient({ session = true, tables = {}, insert = {}, delay = {} } = {}) {
  const calls = [];
  const client = {
    calls,
    user: ME.user,
    auth: { getSession: async () => ({ data: { session: session ? { user: { id: client.user } } : null } }) },
    from(table) {
      const call = { table, ops: [] }; calls.push(call);
      const result = () => {
        const ins = call.ops.find((o) => o[0] === 'insert');
        if (ins) { const v = insert[table]; return typeof v === 'function' ? v(ins[1]) : v || { data: { id: P2, title: ins[1].title }, error: null }; }
        const t = tables[table];
        const r = typeof t === 'function' ? t(call) : t;
        return r || { data: [], error: null };
      };
      const chain = new Proxy({}, {
        get(_, k) {
          if (k === 'then') return (res, rej) => new Promise((ok) => setTimeout(ok, delay[table] || 0)).then(() => { const r = result(); return r instanceof Error ? Promise.reject(r) : r; }).then(res, rej);
          return (...args) => { call.ops.push([k, ...args]); return chain; };
        },
      });
      return chain;
    },
  };
  return client;
}
const profileRow = { data: { id: ME.id, name: 'Ada', skills: 'React, Design, node js', is_disabled: false }, error: null };
const OWNER = { communityId: ME.id, userId: ME.user };

test('continuation is tab-local, short-lived and contains only public capability labels', () => {
  const values = new Map();
  const win = { sessionStorage: {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  } };
  assert.equal(saveContinuation({ kind: 'collaborate', skills: ['community engagement', 'Mapping'] }, win, 1000), true);
  assert.deepEqual(readContinuation(win, 2000), { kind: 'collaborate', skills: ['community engagement', 'Mapping'] });
  assert.equal(continuationCommand(readContinuation(win, 2000)), 'collaborate community engagement, Mapping');
  assert.ok(values.get(CONTINUATION_KEY).includes('community engagement'));
  assert.ok(!values.get(CONTINUATION_KEY).includes('userId'));
  assert.equal(readContinuation(win, 1000 + 15 * 60 * 1000 + 1), null);
  assert.equal(values.has(CONTINUATION_KEY), false);
  assert.equal(saveContinuation({ kind: 'join', projectId: 'secret' }, win, 1000), false);
  assert.equal(saveContinuation({ kind: 'collaborate', skills: ['<script>'] }, win, 1000), false);
  assert.equal(readContinuation(win, 1000), null);
  clearContinuation(win);
});

test('continuation fails safely when browser session storage is unavailable', () => {
  assert.equal(saveContinuation({ kind: 'collaborate', skills: ['Design'] }, {}), false);
  assert.equal(readContinuation({}), null);
  clearContinuation({});
});

test('parse: everyday Workshop commands', () => {
  assert.deepEqual(parse('projects'), { cmd: 'projects' });
  assert.deepEqual(parse('projects react', 'PROJECTS React'), { cmd: 'projects', skill: 'React' });
  assert.deepEqual(parse('project 2'), { cmd: 'project', n: 2 });
  assert.deepEqual(parse('needs help'), { cmd: 'helpwanted' });
  assert.deepEqual(parse('opportunities'), { cmd: 'opportunities' });
  assert.deepEqual(parse('skills'), { cmd: 'skills' });
  assert.deepEqual(parse('skills node.js', 'SKILLS Node.js'), { cmd: 'skills', skill: 'Node.js' });
  assert.deepEqual(parse('collaborate'), { cmd: 'collaborate', skill: '' });
  assert.deepEqual(parse('collaborate 3'), { cmd: 'collaborate', n: 3 });
  assert.deepEqual(parse('collaborate on react', 'COLLABORATE on React'), { cmd: 'collaborate', skill: 'React' });
  assert.deepEqual(parse('join 1'), { cmd: 'join', n: 1 });
  assert.deepEqual(parse('ask to join 4'), { cmd: 'join', n: 4 });
  assert.deepEqual(parse('interested 1'), { cmd: 'interest', n: 1 });
  assert.deepEqual(parse('new project'), { cmd: 'new', title: '' });
  assert.deepEqual(parse('new project tide alarm', 'NEW PROJECT Tide Alarm'), { cmd: 'new', title: 'Tide Alarm' });
  assert.deepEqual(parse('create project'), { cmd: 'create' });
  assert.deepEqual(parse('share idea'), { cmd: 'share' });
});

test('parse: draft and confirm words only apply when there is something to apply them to', () => {
  assert.equal(parse('confirm'), null);
  assert.equal(parse('yes'), null, 'YES still belongs to the game unless a Workshop request is waiting');
  assert.deepEqual(parse('yes', 'yes', { pending: true }), { cmd: 'confirm' });
  assert.deepEqual(parse('cancel', 'cancel', { pending: true }), { cmd: 'cancel' });
  assert.equal(parse('describe', 'describe a thing'), null);
  assert.deepEqual(parse('describe app that maps king tides', 'Describe: An app that maps king tides', { draft: true }), { cmd: 'describe', text: 'An app that maps king tides' });
  assert.deepEqual(parse('skills needed react, design', 'skills needed React, design', { draft: true }), { cmd: 'draftskills', text: 'React, design' });
  assert.equal(parse('discard draft'), null);
  assert.equal(parse('look'), null);
  assert.equal(parse('wave'), null);
  assert.equal(parse('needs'), null, 'NEEDS still reads the public pegboard');
});

test('skills: normalized, deduped, safe', () => {
  assert.deepEqual(skillList('React, react , Node.js,  ,Design'), ['React', 'Node.js', 'Design']);
  assert.deepEqual(skillList(['a[b]', '{x}', 7, 'ok']), ['ab', 'x', 'ok']);
  assert.equal(skillList(Array.from({ length: 30 }, (_, i) => 's' + i)).length, 10);
  assert.equal(skillKey('Node.js'), skillKey('node js'));
  assert.deepEqual(overlap(['React', 'Rust'], ['react', 'Go']), ['React']);
});

test('ranking: your matches first, then projects asking for help, then newest', () => {
  const ps = [
    { id: 'a', skills: [], createdAt: '2026-12-10' },
    { id: 'b', skills: ['Rust'], createdAt: '2026-12-01' },
    { id: 'c', skills: ['React'], createdAt: '2026-11-01' },
  ];
  assert.deepEqual(rankProjects(ps, ['react']).map((p) => p.id), ['c', 'b', 'a']);
  assert.deepEqual(rankProjects(ps, ['react'])[0].matches, ['React']);
  assert.deepEqual(skillDemand([{ skills: ['React'] }, { skills: ['react', 'Go'] }], [{ skills: ['Go'] }]).map((d) => [d.name, d.count]), [['Go', 2], ['React', 2]]);
});

test('collaborators: matching skills, never the existing team', () => {
  const people = [{ id: 'x', name: 'Bo', skills: ['React'] }, { id: 'y', name: 'Cy', skills: ['React', 'Design'] }, { id: 'z', name: 'Di', skills: ['Go'] }];
  assert.deepEqual(findCollaborators(people, ['React', 'Design']).map((p) => p.name), ['Cy', 'Bo']);
  assert.deepEqual(findCollaborators(people, ['React'], { exclude: new Set(['y']) }).map((p) => p.name), ['Bo']);
  assert.deepEqual(findCollaborators(people, []), []);
});

test('collaborators: curated related skills are shown separately from exact matches', () => {
  const people = [
    { id: 'a', name: 'Ari', skills: ['community engagement'] },
    { id: 'b', name: 'Bo', skills: ['community organization'] },
    { id: 'c', name: 'Cy', skills: ['graphic design'] },
    { id: 'd', name: 'Dee', skills: ['unrelated'] },
  ];
  const found = findCollaborators(people, ['community organization']);
  assert.deepEqual(found.map((p) => p.name), ['Bo', 'Ari']);
  assert.deepEqual(found[0].matches, ['community organization']);
  assert.deepEqual(found[0].relatedMatches, []);
  assert.deepEqual(found[1].matches, []);
  assert.deepEqual(found[1].relatedMatches, [{ needed: 'community organization', listed: 'community engagement' }]);
  assert.deepEqual(findCollaborators(people, ['community organization'], { exclude: new Set(['a']) }).map((p) => p.name), ['Bo']);
});

test('a visitor who asks to find collaborators preserves only the public capability search', () => {
  const calls = [];
  const makeNode = () => {
    const node = { children: [], dataset: {}, appendChild(child) { this.children.push(child); }, setAttribute() {} };
    Object.defineProperty(node, 'textContent', { get() { return this.children.map((child) => child.textContent || '').join(''); }, set(value) { this.children = []; this._text = String(value); } });
    return node;
  };
  const ui = createWorkshopUI({
    doc: { createElement: makeNode, createTextNode: (text) => ({ textContent: text }) },
    append() {},
    identity: () => ({ state: 'visitor' }),
    getClient: async () => null,
    onSignInIntent: (intent) => calls.push(intent),
  });
  ui.command('collaborate on community organization', 'COLLABORATE on community organization');
  assert.deepEqual(calls, [{ kind: 'collaborate', skills: ['community organization'] }]);
});

test('drafts: a title and a real description are required', () => {
  assert.equal(checkDraft({ title: '', description: 'long enough here' }).why, 'title');
  assert.equal(checkDraft({ title: 'X', description: 'short' }).why, 'description');
  const ok = checkDraft({ title: '  Tide   Alarm ', description: 'An alarm for king tides downtown.', skills: ['React', 'react'] });
  assert.deepEqual(ok.payload, { title: 'Tide Alarm', description: 'An alarm for king tides downtown.', required_skills: ['React'], status: 'active' });
});

test('shaping: malformed rows are dropped; closed or expired opportunities never show', () => {
  assert.equal(shapeProject({ id: 'nope', title: 'x' }), null);
  assert.equal(shapeProject({ id: P1, title: '   ' }), null);
  assert.deepEqual(shapeProject({ id: P1, title: 'T', required_skills: [], skills_needed: 'A, B' }).skills, ['A', 'B']);
  assert.equal(shapeOpportunity({ id: O1, title: 'x', status: 'closed' }), null);
  assert.equal(shapeOpportunity({ id: O1, title: 'x', status: 'open', application_deadline: '2020-01-01' }), null);
  assert.ok(shapeOpportunity({ id: O1, title: 'x', status: 'open', skills: ['Go'] }));
});

test('data: visitors get nothing and nothing is queried beyond the session', async () => {
  const c = fakeClient({ session: false });
  const d = createWorkshopData({ getClient: async () => c });
  assert.equal(await d.loadBoard(), null);
  assert.equal(await d.loadPeople(), null);
  assert.equal((await d.askToJoin({ id: P1 }, OWNER)).why, 'signin');
  assert.equal((await d.createProject({ title: 'T', description: 'long enough description' }, OWNER)).why, 'signin');
  assert.equal(c.calls.length, 0);
});

test('data: the board reads the same tables and filters as Innovation Engine', async () => {
  const c = fakeClient({ tables: {
    community: (call) => (call.ops.some((o) => o[0] === 'maybeSingle') ? profileRow : { data: [{ id: OTHER, name: 'Grace' }], error: null }),
    projects: { data: [
      { id: P1, title: 'Tide map', description: 'Maps', required_skills: ['React'], status: 'active', creator_id: OTHER, created_at: '2026-12-01' },
      { id: P2, title: 'Mine', description: 'Mine', required_skills: [], status: 'open', creator_id: ME.id, created_at: '2026-12-02' },
    ], error: null },
    project_members: { data: [
      { project_id: P1, user_id: OTHER, role: 'creator', left_at: null },
      { project_id: P1, user_id: ME.id, role: 'pending', left_at: null },
      { project_id: P2, user_id: ME.id, role: 'creator', left_at: null },
    ], error: null },
    opportunities: { data: [{ id: O1, title: 'Mentor', status: 'open', is_public: true, skills: ['Design'] }], error: null },
    opportunity_interests: { data: [{ opportunity_id: O1 }], error: null },
  } });
  const d = createWorkshopData({ getClient: async () => c, now: () => Date.parse('2026-12-15T12:00:00Z') });
  const b = await d.loadBoard();
  const proj = c.calls.find((x) => x.table === 'projects');
  assert.deepEqual(proj.ops.find((o) => o[0] === 'in'), ['in', 'status', ['open', 'active']]);
  const opp = c.calls.find((x) => x.table === 'opportunities');
  assert.deepEqual(opp.ops.filter((o) => o[0] === 'eq'), [['eq', 'status', 'open'], ['eq', 'is_public', true]]);
  const creators = c.calls.filter((x) => x.table === 'community')[1];
  assert.ok(creators.ops.some((o) => o[0] === 'or' && o[1] === 'is_hidden.is.null,is_hidden.eq.false'), 'hidden profiles are never named');
  assert.equal(b.projects[0].title, 'Tide map', 'your skill match comes first');
  assert.equal(b.projects[0].creator, 'Grace');
  assert.equal(b.projects[0].team, 1, 'pending requests are not team members');
  assert.equal(b.projects[0].requested, true);
  assert.equal(b.projects[1].yours, true);
  assert.equal(b.opportunities[0].interested, true);
  assert.ok(c.calls.every((x) => !x.ops.some((o) => ['insert', 'update', 'delete', 'upsert'].includes(o[0]))), 'browsing writes nothing');
});

test('data: ask to join is exactly Innovation Engine\'s pending request', async () => {
  const c = fakeClient({ tables: { community: profileRow } });
  const d = createWorkshopData({ getClient: async () => c });
  assert.deepEqual(await d.askToJoin({ id: P1 }, OWNER), { ok: true, data: { id: P2, title: undefined } });
  const ins = c.calls.find((x) => x.table === 'project_members').ops.find((o) => o[0] === 'insert');
  assert.deepEqual(ins[1], { project_id: P1, user_id: ME.id, role: 'pending' });
});

test('data: a duplicate request is fine; a refusal is reported, not hidden', async () => {
  let c = fakeClient({ tables: { community: profileRow }, insert: { project_members: { error: { code: '23505' } } } });
  assert.equal((await createWorkshopData({ getClient: async () => c }).askToJoin({ id: P1 }, OWNER)).ok, true);
  c = fakeClient({ tables: { community: profileRow }, insert: { project_members: { error: { code: '42501', message: 'nope' } } } });
  assert.deepEqual(await createWorkshopData({ getClient: async () => c }).askToJoin({ id: P1 }, OWNER), { ok: false, why: 'refused', message: 'nope' });
});

test('data: interest uses opportunity_interests for your own profile', async () => {
  const c = fakeClient({ tables: { community: profileRow } });
  await createWorkshopData({ getClient: async () => c }).expressInterest({ id: O1 }, OWNER);
  const ins = c.calls.find((x) => x.table === 'opportunity_interests').ops.find((o) => o[0] === 'insert');
  assert.deepEqual(ins[1], { opportunity_id: O1, community_id: ME.id });
});

test('data: creating a project sends the same fields as Innovation Engine, with you as creator', async () => {
  const c = fakeClient({ tables: { community: profileRow } });
  const r = await createWorkshopData({ getClient: async () => c }).createProject({ title: 'Tide Alarm', description: 'An alarm for king tides downtown.', required_skills: ['React'] }, OWNER);
  assert.equal(r.ok, true);
  const dupCheck = c.calls.find((x) => x.table === 'projects');
  assert.ok(dupCheck.ops.some((o) => o[0] === 'eq' && o[1] === 'creator_id' && o[2] === ME.id), 'checks your own projects for the same title first');
  const ins = c.calls.filter((x) => x.table === 'projects').flatMap((x) => x.ops).find((o) => o[0] === 'insert');
  assert.deepEqual(ins[1], { title: 'Tide Alarm', description: 'An alarm for king tides downtown.', required_skills: ['React'], status: 'active', creator_id: ME.id });
  assert.equal(c.calls.filter((x) => x.table === 'project_members').length, 0, 'the database adds the creator to the team');
  const bad = await createWorkshopData({ getClient: async () => fakeClient({ tables: { community: profileRow } }) }).createProject({ title: 'T', description: '' }, OWNER);
  assert.equal(bad.ok, false);
});

test('data: collaborators come from visible, active profiles, never you', async () => {
  const c = fakeClient({ tables: { community: (call) => (call.ops.some((o) => o[0] === 'maybeSingle') ? profileRow : { data: [
    { id: ME.id, name: 'Ada', skills: 'React', is_disabled: false },
    { id: OTHER, name: 'Grace', skills: 'React, Rust', is_disabled: false },
    { id: P1, name: 'Off', skills: 'React', is_disabled: true },
    { id: P2, name: 'Hidden', skills: 'React', is_disabled: false, is_hidden: true },
  ], error: null }) } });
  const people = await createWorkshopData({ getClient: async () => c }).loadPeople();
  assert.deepEqual(people.map((p) => p.name), ['Grace']);
  const q = c.calls.filter((x) => x.table === 'community')[1];
  assert.ok(q.ops.some((o) => o[0] === 'or' && o[1] === 'is_hidden.is.null,is_hidden.eq.false'));
  assert.deepEqual(q.ops.find((o) => o[0] === 'select'), ['select', 'id, name, skills, is_disabled, is_hidden'], 'no contact details or bios');
  assert.ok(q.ops.some((o) => o[0] === 'or' && o[1] === 'is_disabled.is.null,is_disabled.eq.false'), 'disabled accounts are filtered by the server too');
});

test('page layer never renders Innovation Engine data as markup', () => {
  const src = readFileSync(new URL('../clubhouse/workshop-ui.js', import.meta.url), 'utf8');
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(src));
  const engine = readFileSync(new URL('../clubhouse/engine.js', import.meta.url), 'utf8');
  assert.ok(engine.includes("io.workshop.command(t, src) === 'handled'"));
});

test('parse: buttons carry ids, typed commands carry numbers', () => {
  assert.deepEqual(parse(`join ${P1}`), { cmd: 'join', id: P1 });
  assert.deepEqual(parse(`project ${P1}`), { cmd: 'project', id: P1 });
  assert.deepEqual(parse(`collaborate ${P1}`), { cmd: 'collaborate', id: P1 });
  assert.deepEqual(parse(`interested ${O1}`), { cmd: 'interest', id: O1 });
  assert.deepEqual(parse('join #2'), { cmd: 'join', n: 2 });
});

test('writes: definite answers vs ambiguous ones', () => {
  assert.equal(definite({ code: '42501', message: 'x' }), true);
  assert.equal(definite({ code: 'PGRST116' }), true);
  assert.equal(definite({ code: '23505' }), true);
  assert.equal(definite({ message: 'Failed to fetch' }), false);
  assert.equal(definite(new TypeError('NetworkError')), false);
  assert.equal(definite({ code: '' }), false);
});

test('writes: never for a different account than the one that confirmed', async () => {
  const c = fakeClient({ tables: { community: profileRow } });
  const d = createWorkshopData({ getClient: async () => c });
  assert.deepEqual(await d.askToJoin({ id: P1 }, { communityId: OTHER, userId: ME.user }), { ok: false, why: 'account' });
  assert.deepEqual(await d.createProject({ title: 'T', description: 'long enough description' }, { communityId: ME.id, userId: 'someone-else' }), { ok: false, why: 'account' });
  assert.equal(c.calls.filter((x) => x.ops.some((o) => o[0] === 'insert')).length, 0);
});

test('account switch mid-request: the old result is thrown away, never shown or cached', async () => {
  const c = fakeClient({ tables: { community: profileRow, projects: { data: [{ id: P1, title: 'Old', status: 'active', creator_id: OTHER, required_skills: [] }], error: null } }, delay: { projects: 40 } });
  const d = createWorkshopData({ getClient: async () => c });
  const loading = d.loadBoard();
  await new Promise((r) => setTimeout(r, 10));
  d.reset(); // sign-out / switch while the board is on its way
  await assert.rejects(loading, Stale);
  const people = d.loadPeople();
  d.reset();
  await assert.rejects(people, Stale);
});

test('a partial failure is a failure, not an empty team or "not interested"', async () => {
  for (const broken of ['project_members', 'opportunity_interests']) {
    const tables = {
      community: (call) => (call.ops.some((o) => o[0] === 'maybeSingle') ? profileRow : { data: [], error: null }),
      projects: { data: [{ id: P1, title: 'T', status: 'active', creator_id: OTHER, required_skills: [] }], error: null },
      opportunities: { data: [], error: null },
      [broken]: { data: null, error: { code: '42501', message: 'denied' } },
    };
    const d = createWorkshopData({ getClient: async () => fakeClient({ tables }) });
    await assert.rejects(d.loadBoard(), (e) => e.code === '42501', broken);
  }
});

test('ambiguous write: reconciled before anything is claimed', async () => {
  const lost = () => ({ data: null, error: { message: 'Failed to fetch' } });
  // It did land: success, reported as reconciled.
  let c = fakeClient({ tables: { community: profileRow, project_members: { data: [{ id: 'm1' }], error: null } }, insert: { project_members: lost } });
  assert.deepEqual(await createWorkshopData({ getClient: async () => c }).askToJoin({ id: P1 }, OWNER), { ok: true, reconciled: true, data: null });
  // It did not land: safe to retry, and said so.
  c = fakeClient({ tables: { community: profileRow, project_members: { data: [], error: null } }, insert: { project_members: lost } });
  assert.deepEqual(await createWorkshopData({ getClient: async () => c }).askToJoin({ id: P1 }, OWNER), { ok: false, why: 'not_sent' });
  // Can't tell: never "nothing was sent".
  c = fakeClient({ tables: { community: profileRow, opportunity_interests: { data: null, error: { message: 'Failed to fetch' } } }, insert: { opportunity_interests: lost } });
  assert.deepEqual(await createWorkshopData({ getClient: async () => c }).expressInterest({ id: O1 }, OWNER), { ok: false, why: 'unknown' });
  // A thrown network error is ambiguous too.
  c = fakeClient({ tables: { community: profileRow, project_members: { data: [], error: null } }, insert: { project_members: () => new TypeError('NetworkError') } });
  assert.equal((await createWorkshopData({ getClient: async () => c }).askToJoin({ id: P1 }, OWNER)).why, 'not_sent');
});

test('creating a project: no duplicates, even after a lost answer', async () => {
  const payload = { title: 'Tide Alarm', description: 'An alarm for king tides downtown.', required_skills: [], status: 'active' };
  // Already yours (same title, any case): refused before writing.
  let c = fakeClient({ tables: { community: profileRow, projects: { data: [{ id: P2, title: 'tide  ALARM', status: 'active', created_at: '2026-01-01' }], error: null } } });
  let r = await createWorkshopData({ getClient: async () => c }).createProject(payload, OWNER);
  assert.deepEqual(r, { ok: false, why: 'duplicate', project: { id: P2, title: 'tide  ALARM' } });
  assert.equal(c.calls.filter((x) => x.ops.some((o) => o[0] === 'insert')).length, 0);
  // Answer lost, but it landed: found by the reconcile, not created twice.
  let landed = false;
  const now = Date.parse('2026-12-15T17:00:00Z');
  c = fakeClient({ tables: { community: profileRow, projects: () => ({ data: landed ? [{ id: P3(), title: 'Tide Alarm', status: 'active', created_at: '2026-12-15T17:00:01Z' }] : [], error: null }) },
    insert: { projects: () => { landed = true; return { data: null, error: { message: 'Failed to fetch' } }; } } });
  r = await createWorkshopData({ getClient: async () => c, now: () => now }).createProject(payload, OWNER);
  assert.equal(r.ok, true); assert.equal(r.reconciled, true);
  assert.equal(c.calls.filter((x) => x.ops.some((o) => o[0] === 'insert')).length, 1);
  // Duplicate check unreachable: nothing is written.
  c = fakeClient({ tables: { community: profileRow, projects: { data: null, error: { message: 'Failed to fetch' } } } });
  r = await createWorkshopData({ getClient: async () => c }).createProject(payload, OWNER);
  assert.deepEqual(r, { ok: false, why: 'unreachable' });
  assert.equal(c.calls.filter((x) => x.ops.some((o) => o[0] === 'insert')).length, 0);
});

test('one write at a time', async () => {
  const c = fakeClient({ tables: { community: profileRow }, delay: { project_members: 30 } });
  const d = createWorkshopData({ getClient: async () => c });
  const [a, b] = await Promise.all([d.askToJoin({ id: P1 }, OWNER), d.askToJoin({ id: P1 }, OWNER)]);
  assert.deepEqual([a.ok, b.why], [true, 'busy']);
});
function P3() { return '99999999-9999-4999-8999-999999999999'; }


const waiting = (id, title, extra = {}) => ({
  id, title, status: 'active', creatorId: OTHER, teamIds: [OTHER], skills: [], matches: [],
  ...extra,
});
const AMA = { id: 'ama', name: 'Ama' };
const MAYA = { id: 'maya', name: 'Maya' };

test('character discovery ranks unseen actionable tray projects, preserving their physical tokens', () => {
  const list = [
    waiting('a', 'Design', { skills: ['design'] }),
    waiting('b', 'Electronics', { skills: ['electronics'] }),
    waiting('c', 'React', { skills: ['React'], matches: ['React'] }),
    waiting('d', 'Pending', { requested: true }),
    waiting('e', 'Yours', { yours: true }),
    waiting('f', 'Already has a teammate', { teamIds: [OTHER, ME.id] }),
    waiting('g', 'Unknown membership', { teamIds: undefined }),
    waiting('h', 'Closed', { status: 'closed' }),
  ];
  assert.deepEqual(unclaimedSuggestions(list, ['electronics']).map(({ project, token }) => [project.id, token]), [
    ['c', 'UNFINISHED PIECE'], ['b', 'BRASS KEY'], ['a', 'FOLDED NOTE'],
  ]);
  assert.deepEqual(unclaimedSuggestions(list, ['electronics'], new Set(['c'])).map(({ project }) => project.id), ['b', 'a', 'c']);
  assert.equal(foundTeammate(list[5]), true);
  assert.equal(foundTeammate(list[0]), false);
  assert.equal(foundTeammate(undefined), false);
  assert.equal(foundTeammate(list[6]), false);
});

function discoveryHarness({ projects = [], state = 'member', load } = {}) {
  let id = { state, userId: state === 'member' ? ME.user : null };
  let time = 1_000_000;
  let rows = projects;
  const lines = [];
  const reads = [];
  const node = (tag, content = '') => ({
    tag, children: [], dataset: {}, className: '', content,
    appendChild(child) { this.children.push(child); },
    setAttribute() {},
    get textContent() { return this.content + this.children.map((child) => child.textContent).join(''); },
    set textContent(text) { this.content = text; this.children = []; },
  });
  const data = {
    async loadBoard(force) { reads.push(force); return load ? load() : { projects: rows, me: { userId: ME.user } }; },
    reset() {},
  };
  const ui = createWorkshopUI({
    doc: { createElement: node, createTextNode: (text) => node('#text', text) },
    append: (p) => lines.push(p), identity: () => id, data, now: () => time,
  });
  return {
    ui, reads, lines, text: () => lines.map((p) => p.textContent).join('\n'),
    commands: () => lines.flatMap((p) => p.children.map((c) => c.dataset.c).filter(Boolean)),
    clear: () => { lines.length = 0; },
    setProjects: (p) => { rows = p; },
    advance: (ms) => { time += ms; },
    switchAccount: () => { id = { state: 'member', userId: 'other-account' }; ui.reset(); },
  };
}

test('a fictional character points to a real project without a write or automatic join', async () => {
  const h = discoveryHarness({ projects: [waiting(P1, '<literal title>', { skills: ['design'], matches: ['design'] })] });
  await h.ui.discover(AMA, { automatic: true });
  assert.deepEqual(h.reads, [true]);
  assert.match(h.text(), /Ama◇: .*FOLDED NOTE.*<literal title>.*Your profile lists: design/s);
  assert.match(h.text(), /Real Innovation Engine project · fictional character tip/);
  assert.deepEqual(h.commands(), [`project ${P1}`, 'unclaimed', 'ask ama about unclaimed']);
  assert.equal(h.ui.isPending(), false);
  h.clear();
  await h.ui.discover(MAYA, { automatic: true });
  assert.deepEqual(h.reads, [true], 'ordinary conversations are paced');
  assert.equal(h.text(), '');
  await h.ui.discover(MAYA);
  assert.deepEqual(h.reads, [true, true], 'a direct question always refreshes');
  assert.match(h.text(), /Maya◇/);
});

test('character discovery never fetches member data for a visitor or makes up projects', async () => {
  const h = discoveryHarness({ state: 'visitor', projects: [waiting(P1, 'Member secret')] });
  await h.ui.discover(AMA, { automatic: true });
  assert.match(h.text(), /Lost \+ Found/);
  assert.deepEqual(h.commands(), ['ask ama about unclaimed']);
  await h.ui.discover(AMA);
  assert.match(h.text(), /signed-in members/);
  assert.ok(h.commands().includes('sign in'));
  assert.deepEqual(h.reads, []);
  assert.doesNotMatch(h.text(), /Member secret/);
  const empty = discoveryHarness();
  await empty.ui.discover(MAYA);
  assert.match(empty.text(), /Nothing new for you to take on/);
  assert.deepEqual(empty.commands(), ['unclaimed']);
});

test('character acknowledges a verified new teammate, not a missing project or a pending request', async () => {
  const h = discoveryHarness({ projects: [waiting(P1, 'Harbor sensors')] });
  await h.ui.discover(MAYA);
  h.clear();
  h.setProjects([]);
  await h.ui.discover(MAYA);
  assert.doesNotMatch(h.text(), /has a teammate now/);
  h.clear();
  h.setProjects([waiting(P1, 'Harbor sensors', { requested: true })]);
  await h.ui.discover(MAYA);
  assert.doesNotMatch(h.text(), /has a teammate now/);
  assert.ok(!h.commands().includes(`project ${P1}`), 'no repeated invitation for a pending join');
  h.clear();
  h.setProjects([waiting(P1, 'Harbor sensors', { teamIds: [OTHER, ME.id] })]);
  await h.ui.discover(MAYA);
  assert.match(h.text(), /Remember Harbor sensors\? It has a teammate now/);
  h.clear();
  await h.ui.discover(MAYA);
  assert.doesNotMatch(h.text(), /has a teammate now/, 'transition is acknowledged once');
});

test('discovery repeats neither a surfaced project automatically nor an old account or conversation result', async () => {
  const h = discoveryHarness({ projects: [waiting(P1, 'Only project')] });
  await h.ui.discover(AMA, { automatic: true });
  h.clear(); h.advance(4 * 60 * 1000);
  await h.ui.discover(MAYA, { automatic: true });
  assert.equal(h.text(), '');
  h.setProjects([waiting(P1, 'Only project'), waiting(P2, 'New arrival')]);
  h.advance(4 * 60 * 1000);
  await h.ui.discover(MAYA, { automatic: true });
  assert.match(h.text(), /New arrival/);
  assert.doesNotMatch(h.text(), /Only project/);
  let resolve;
  const pending = discoveryHarness({ load: () => new Promise((r) => { resolve = r; }) });
  let current = true;
  const first = pending.ui.discover(AMA, { current: () => current });
  current = false;
  resolve({ projects: [waiting(P1, 'Old conversation')], me: { userId: ME.user } });
  await first;
  assert.equal(pending.text(), '');
  const second = pending.ui.discover(AMA);
  pending.switchAccount();
  resolve({ projects: [waiting(P1, 'Old account')], me: { userId: ME.user } });
  await second;
  assert.equal(pending.text(), '');
});


test('a passing read cannot replace the cached board or block an explicit question', async () => {
  let title = 'Original board';
  const client = fakeClient({ tables: {
    community: (call) => call.ops.some((o) => o[0] === 'maybeSingle') ? profileRow : { data: [], error: null },
    projects: () => ({ data: [{ id: P1, title, status: 'active', creator_id: OTHER }], error: null }),
  } });
  const data = createWorkshopData({ getClient: async () => client });
  assert.equal((await data.loadBoard()).projects[0].title, 'Original board');
  title = 'Tip snapshot';
  assert.equal((await data.loadBoard(true, { remember: false })).projects[0].title, 'Tip snapshot');
  assert.equal((await data.loadBoard()).projects[0].title, 'Original board');

  const replies = [];
  const h = discoveryHarness({ load: () => new Promise((resolve) => replies.push(resolve)) });
  let current = true;
  const passing = h.ui.discover(AMA, { automatic: true, current: () => current });
  current = false;
  const explicit = h.ui.discover(MAYA);
  assert.equal(replies.length, 2, 'a slow unsolicited tip never blocks an explicit question');
  replies[1]({ projects: [waiting(P2, 'Explicit result')], me: { userId: ME.user } });
  await explicit;
  replies[0]({ projects: [waiting(P1, 'Late result')], me: { userId: ME.user } });
  await passing;
  assert.match(h.text(), /Explicit result/);
  assert.doesNotMatch(h.text(), /Late result/);
});

test('shared-project buttons resolve an exact project id outside the limited browse board without changing the board cache', async () => {
  const c = fakeClient({ tables: {
    community: call => call.ops.some(o => o[0] === 'maybeSingle') ? profileRow : { data: [], error: null },
    projects: call => ({ data: call.ops.some(o => o[0] === 'eq' && o[1] === 'id' && o[2] === P2)
      ? [{ id: P2, title: 'Older shared project', status: 'active', creator_id: OTHER }]
      : [{ id: P1, title: 'Latest project', status: 'active', creator_id: OTHER }], error: null }),
  } });
  const data = createWorkshopData({ getClient: async () => c });
  assert.equal((await data.loadBoard()).projects[0].id, P1);
  assert.equal((await data.loadBoard(false, { projectId: P2 })).projects[0].id, P2);
  assert.equal((await data.loadBoard()).projects[0].id, P1);
});
