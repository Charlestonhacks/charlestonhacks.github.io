/**
 * clubhouse/yarnwall.js
 * The Yarn Wall's data: who is pinned on the corkboard and which yarn joins them.
 * No DOM here (yarnwall-view.js draws it), so the rules are testable under Node.
 *
 * Three kinds of yarn today:
 *   - fiction     the game's own friendships with the characters (◇), from your saved adventure
 *   - connection  your ACCEPTED Innovation Engine connections, read under IE's existing
 *                 row-level security (a member can only read connections they are part of)
 *   - project     active shared Innovation Engine teams (not an inferred social connection)
 * Reserved, not enabled (each needs its own consent design before it is switched on):
 *   - adventure   shared Clubhouse adventures both members acknowledged
 *   - nearify     relationships the member chose to bring from Nearify (separate identity domain)
 *
 * Rules kept here:
 *   - Real yarn has no weight, score, rank or "strength". Every real strand looks the same.
 *     Character memories are separate and drawn without scores.
 *   - Nothing is inferred and nothing is created: only accepted connections and active shared project memberships are drawn.
 *   - People who hide their profile, or are disabled, are not pinned, for anyone (admins too).
 *   - A portrait is shown only when the member consented to photo visibility, and only from
 *     the project's public storage; otherwise initials.
 */

export const STORAGE_PREFIX = 'https://mqbsjlgnsirqsmfnreqd.supabase.co/storage/v1/object/public/';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every kind of yarn the wall knows about. `enabled: false` kinds are reserved for later phases. */
export const EDGE_KINDS = Object.freeze({
  fiction: { enabled: true, real: false, label: 'Fictional friendship', yarn: 'red', legend: 'Red: fictional character memories.' },
  connection: { enabled: true, real: true, label: 'Innovation Engine connection', yarn: 'green', legend: 'Green: mutually accepted Innovation Engine connections.' },
  adventure: { enabled: false, real: true, label: 'Shared adventure', yarn: 'gold', legend: 'Gold yarn: adventures you both acknowledged sharing.' },
  nearify: { enabled: false, real: true, label: 'Nearify', yarn: 'blue', legend: 'Blue yarn: relationships you chose to bring from Nearify.' },
  project: { enabled: true, real: true, label: 'Project teammate', yarn: 'violet', legend: 'Violet: active project teammates who are not accepted connections.' },
});

export const FILTERS = ['all', 'real', 'fiction'];

const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f[\]{}<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');
export function initials(name) {
  const parts = clean(name, 60).split(' ').filter(Boolean);
  return ((parts[0] || '?')[0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
/** A portrait URL only with photo consent, only from the project's public storage. */
export function portrait(row) {
  const url = row && typeof row.image_url === 'string' ? row.image_url : '';
  if (!row || row.photo_visible !== true || !url.startsWith(STORAGE_PREFIX)) return null;
  try { const u = new URL(url); return u.protocol === 'https:' && !u.username && !u.password ? u.href : null; } catch (_) { return null; }
}

/**
 * Builds the wall. `fiction` comes from the game (characters and yarn weights), `real`
 * from loadReal(). Returns { nodes, edges } with a stable node per person or character.
 */
export function buildWall({ me = null, characters = [], fiction = {}, real = null }) {
  const nodes = [{ id: 'you', kind: 'you', name: me && me.name ? me.name : 'You', initials: initials(me && me.name ? me.name : 'You'), photo: me ? me.photo : null }];
  const edges = [];
  for (const c of characters) {
    const t = fiction[c.id];
    if (!t || !(t.w > 0)) continue;
    nodes.push({ id: 'c:' + c.id, kind: 'character', name: c.name, initials: initials(c.name), charId: c.id, color: c.color || null, notes: Array.isArray(t.n) ? t.n.slice(0, 3) : [] });
    edges.push({ source: 'you', target: 'c:' + c.id, kind: 'fiction' });
  }
  if (real && Array.isArray(real.people)) {
    for (const p of real.people) {
      nodes.push({ id: 'm:' + p.id, kind: 'member', name: p.name, initials: initials(p.name), photo: p.photo, memberId: p.id, since: p.since || null, connected: p.connected !== false, teammate: !!p.teammate });
      edges.push({ source: 'you', target: 'm:' + p.id, kind: p.connected !== false ? 'connection' : 'project' }); // no weight: real yarn is never scored
    }
  }
  return { nodes, edges };
}

/** Which nodes and edges a filter shows. "you" always stays pinned. */
export function applyFilter(wall, filter) {
  const keepEdge = (e) => filter === 'all' || (filter === 'real' ? EDGE_KINDS[e.kind].real : !EDGE_KINDS[e.kind].real);
  const edges = wall.edges.filter(keepEdge);
  const ids = new Set(['you', ...edges.map((e) => (typeof e.target === 'object' ? e.target.id : e.target))]);
  return { nodes: wall.nodes.filter((n) => ids.has(n.id)), edges };
}

/**
 * Your accepted Innovation Engine connections, with names and consented portraits.
 * Uses IE's existing tables and policies only. Returns null for visitors.
 */
export async function loadReal(client) {
  const { data: s } = await client.auth.getSession();
  const user = s && s.session && s.session.user;
  if (!user) return null;
  const meQ = await client.from('community').select('id, name, image_url, photo_visible, is_disabled').eq('user_id', user.id).maybeSingle();
  if (meQ.error) throw meQ.error;
  if (!meQ.data || meQ.data.is_disabled || !UUID.test(meQ.data.id || '')) return null;
  const me = { id: meQ.data.id, userId: user.id, name: clean(meQ.data.name, 60) || 'You', photo: portrait(meQ.data) };
  const cq = await client.from('connections').select('from_user_id, to_user_id, status, created_at')
    .eq('status', 'accepted').or(`from_user_id.eq.${me.id},to_user_id.eq.${me.id}`).limit(500);
  if (cq.error) throw cq.error;
  const since = new Map();
  for (const c of cq.data || []) {
    const other = c.from_user_id === me.id ? c.to_user_id : c.to_user_id === me.id ? c.from_user_id : null;
    if (c.status === 'accepted' && other && UUID.test(other) && other !== me.id && !since.has(other)) since.set(other, c.created_at || null);
  }
  // Read only teams on which this member currently has an accepted seat.
  // A failure is not evidence that there are no teammates.
  let teammates = new Set(), projectsOk = true;
  try { teammates = await activeTeammates(client, me.id); } catch (_) { projectsOk = false; }
  const ids = new Set([...since.keys(), ...teammates]);
  let people = [];
  if (ids.size) {
    const pq = await client.from('community').select('id, name, image_url, photo_visible, is_hidden, is_disabled')
      .in('id', [...ids]).or('is_hidden.is.null,is_hidden.eq.false').or('is_disabled.is.null,is_disabled.eq.false');
    if (pq.error) throw pq.error;
    people = (pq.data || []).filter((p) => ids.has(p.id) && !p.is_hidden && !p.is_disabled && clean(p.name, 60)) // only your accepted connections, whatever comes back
      .map((p) => ({ id: p.id, name: clean(p.name, 60), photo: portrait(p), since: since.get(p.id) || null, connected: since.has(p.id), teammate: teammates.has(p.id) }))
      .sort((a, b) => a.name.localeCompare(b.name)); // alphabetical: no ranking
  }
  return { me, people, projectsOk };
}

const acceptedSeat = x => !x.left_at && ['creator', 'member'].includes(x.role);
async function ownProjectIds(client, myId) {
  const r = await client.from('project_members').select('project_id, user_id, role, left_at')
    .eq('user_id', myId).in('role', ['creator', 'member']).is('left_at', null).limit(200);
  if (r.error) throw r.error;
  return [...new Set((r.data || []).filter(x => x.user_id === myId && acceptedSeat(x) && UUID.test(x.project_id)).map(x => x.project_id))];
}
async function visibleProjects(client, ids, states) {
  if (!ids.length) return [];
  const p = await client.from('projects').select('id, title, status').in('id', ids).in('status', states);
  if (p.error) throw p.error;
  return (p.data || []).filter(x => ids.includes(x.id) && states.includes(x.status))
    .map(x => ({ id: x.id, title: clean(x.title, 120), status: x.status })).filter(x => x.title);
}
async function activeTeammates(client, myId) {
  const ownIds = await ownProjectIds(client, myId);
  const projects = await visibleProjects(client, ownIds, ['open', 'active']);
  const ids = projects.map(p => p.id);
  if (!ids.length) return new Set();
  const r = await client.from('project_members').select('project_id, user_id, role, left_at')
    .in('project_id', ids).in('role', ['creator', 'member']).is('left_at', null).limit(500);
  if (r.error) throw r.error;
  return new Set((r.data || []).filter(x => ids.includes(x.project_id) && acceptedSeat(x) &&
    UUID.test(x.user_id) && x.user_id !== myId).map(x => x.user_id));
}

/** Projects both members are on (accepted seats, never pending or departed). */
export async function sharedProjects(client, myId, otherId) {
  const mine = await ownProjectIds(client, myId);
  if (!mine.length) return [];
  const r = await client.from('project_members').select('project_id, user_id, role, left_at')
    .eq('user_id', otherId).in('project_id', mine).in('role', ['creator', 'member']).is('left_at', null);
  if (r.error) throw r.error;
  const both = [...new Set((r.data || []).filter(x => x.user_id === otherId && mine.includes(x.project_id) && acceptedSeat(x)).map(x => x.project_id))];
  return visibleProjects(client, both, ['open', 'active', 'completed']);
}

/* ---- remembered presence consent (this device, per account) */
export const CONSENT_KEY = 'ch:clubhouse:presence-choice:v1';
/** { appear | private } remembered for this account on this device, or null if never chosen. */
export function readConsent(storage, userId) {
  if (!userId) return null;
  try {
    const all = JSON.parse(storage.getItem(CONSENT_KEY) || '{}');
    const c = all && all[userId];
    return c && (c.choice === 'appear' || c.choice === 'private') ? c.choice : null;
  } catch (_) { return null; }
}
export function writeConsent(storage, userId, choice) {
  if (!userId) return;
  try {
    const all = JSON.parse(storage.getItem(CONSENT_KEY) || '{}') || {};
    if (choice === null) delete all[userId];
    else if (choice === 'appear' || choice === 'private') all[userId] = { choice, at: new Date().toISOString() };
    storage.setItem(CONSENT_KEY, JSON.stringify(all));
  } catch (_) { /* storage blocked: the choice simply isn't remembered */ }
}
