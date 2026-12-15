// The Workshop (clubhouse/workshop.js): commands, matching rules and the exact
// Innovation Engine calls it makes. Run: node --test tests/clubhouse-workshop.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, skillList, skillKey, overlap, rankProjects, skillDemand, findCollaborators, checkDraft, shapeProject, shapeOpportunity, createWorkshopData } from '../clubhouse/workshop.js';

const ME = { id: '11111111-1111-4111-8111-111111111111', user: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
const P1 = '22222222-2222-4222-8222-222222222222';
const P2 = '33333333-3333-4333-8333-333333333333';
const O1 = '44444444-4444-4444-8444-444444444444';
const OTHER = '55555555-5555-4555-8555-555555555555';

/** A recording stand-in for the Supabase client: every chain is logged; results come from `tables`. */
function fakeClient({ session = true, tables = {}, insert = {} } = {}) {
  const calls = [];
  const client = {
    calls,
    auth: { getSession: async () => ({ data: { session: session ? { user: { id: ME.user } } : null } }) },
    from(table) {
      const call = { table, ops: [] }; calls.push(call);
      const result = () => {
        const ins = call.ops.find((o) => o[0] === 'insert');
        if (ins) return insert[table] || { data: { id: P2, title: ins[1].title }, error: null };
        const t = tables[table];
        const r = typeof t === 'function' ? t(call) : t;
        return r || { data: [], error: null };
      };
      const chain = new Proxy({}, {
        get(_, k) {
          if (k === 'then') return (res, rej) => Promise.resolve(result()).then(res, rej);
          return (...args) => { call.ops.push([k, ...args]); return chain; };
        },
      });
      return chain;
    },
  };
  return client;
}
const profileRow = { data: { id: ME.id, name: 'Ada', skills: 'React, Design, node js', is_disabled: false }, error: null };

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
  assert.equal((await d.askToJoin({ id: P1 })).why, 'signin');
  assert.equal((await d.createProject({ title: 'T', description: 'long enough description' })).why, 'signin');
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
  assert.deepEqual(await d.askToJoin({ id: P1 }), { ok: true });
  const ins = c.calls.find((x) => x.table === 'project_members').ops.find((o) => o[0] === 'insert');
  assert.deepEqual(ins[1], { project_id: P1, user_id: ME.id, role: 'pending' });
});

test('data: a duplicate request is fine; a refusal is reported, not hidden', async () => {
  let c = fakeClient({ tables: { community: profileRow }, insert: { project_members: { error: { code: '23505' } } } });
  assert.equal((await createWorkshopData({ getClient: async () => c }).askToJoin({ id: P1 })).ok, true);
  c = fakeClient({ tables: { community: profileRow }, insert: { project_members: { error: { code: '42501', message: 'nope' } } } });
  assert.deepEqual(await createWorkshopData({ getClient: async () => c }).askToJoin({ id: P1 }), { ok: false, why: 'refused', message: 'nope' });
});

test('data: interest uses opportunity_interests for your own profile', async () => {
  const c = fakeClient({ tables: { community: profileRow } });
  await createWorkshopData({ getClient: async () => c }).expressInterest({ id: O1 });
  const ins = c.calls.find((x) => x.table === 'opportunity_interests').ops.find((o) => o[0] === 'insert');
  assert.deepEqual(ins[1], { opportunity_id: O1, community_id: ME.id });
});

test('data: creating a project sends the same fields as Innovation Engine, with you as creator', async () => {
  const c = fakeClient({ tables: { community: profileRow } });
  const r = await createWorkshopData({ getClient: async () => c }).createProject({ title: 'Tide Alarm', description: 'An alarm for king tides downtown.', skills: ['React'] });
  assert.equal(r.ok, true);
  const ins = c.calls.find((x) => x.table === 'projects').ops.find((o) => o[0] === 'insert');
  assert.deepEqual(ins[1], { title: 'Tide Alarm', description: 'An alarm for king tides downtown.', required_skills: ['React'], status: 'active', creator_id: ME.id });
  assert.equal(c.calls.filter((x) => x.table === 'project_members').length, 0, 'the database adds the creator to the team');
  const bad = await createWorkshopData({ getClient: async () => fakeClient({ tables: { community: profileRow } }) }).createProject({ title: 'T', description: '' });
  assert.equal(bad.ok, false);
});

test('data: collaborators come from visible, active profiles, never you', async () => {
  const c = fakeClient({ tables: { community: (call) => (call.ops.some((o) => o[0] === 'maybeSingle') ? profileRow : { data: [
    { id: ME.id, name: 'Ada', skills: 'React', is_disabled: false },
    { id: OTHER, name: 'Grace', skills: 'React, Rust', is_disabled: false },
    { id: P1, name: 'Off', skills: 'React', is_disabled: true },
  ], error: null }) } });
  const people = await createWorkshopData({ getClient: async () => c }).loadPeople();
  assert.deepEqual(people.map((p) => p.name), ['Grace']);
  const q = c.calls.filter((x) => x.table === 'community')[1];
  assert.ok(q.ops.some((o) => o[0] === 'or' && o[1] === 'is_hidden.is.null,is_hidden.eq.false'));
  assert.deepEqual(q.ops.find((o) => o[0] === 'select'), ['select', 'id, name, skills, is_disabled'], 'no contact details or bios');
});

test('page layer never renders Innovation Engine data as markup', () => {
  const src = readFileSync(new URL('../clubhouse/workshop-ui.js', import.meta.url), 'utf8');
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(src));
  const engine = readFileSync(new URL('../clubhouse/engine.js', import.meta.url), 'utf8');
  assert.ok(engine.includes("io.workshop.command(t, src) === 'handled'"));
});
