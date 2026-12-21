/**
 * Private, read-only Trophy Case. The source of truth is the member's existing
 * Innovation Engine project records and opted-in Nearify relationship context.
 * No awards are written, persisted locally, sent to analytics, or made public.
 * HEAD/count queries return only existence, not project/connection details.
 */
import { IE_LINKS } from './workshop.js?v=20261221n';

const NEARIFY = 'https://nearify.org/people/connections/';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TROPHIES = Object.freeze([
  { id: 'spark', title: 'The Spark', description: 'Created a project on Innovation Engine.', action: 'Start a project', href: IE_LINKS.projects },
  { id: 'connector', title: 'The Connector', description: 'A mutually accepted connection on Innovation Engine or permitted Nearify context.', action: 'Find people on Innovation Engine', href: IE_LINKS.people, nearifyHref: NEARIFY },
  { id: 'builder', title: 'The Builder', description: 'Joined another member’s project as a teammate.', action: 'Find a project', href: IE_LINKS.projects },
  { id: 'catalyst', title: 'The Catalyst', description: 'A project you started gained an accepted teammate.', action: 'Develop your project', href: IE_LINKS.projects },
  { id: 'maker', title: 'The Maker', description: 'A task assigned to you was marked done on a project.', action: 'Work on a project', href: IE_LINKS.projects },
  { id: 'finisher', title: 'The Finisher', description: 'A project you started is marked completed.', action: 'Finish a project', href: IE_LINKS.projects },
]);

const own = id => id?.state === 'member' && UUID.test(id.userId || '') ? id.userId : null;
const projectStates = ['open', 'active', 'completed', 'archived'];
const state = (status, items = []) => ({ status, items });
const HIDDEN = state('hidden');
const count = async query => {
  try {
    const result = await query;
    return !result?.error && Number.isInteger(result?.count) && result.count >= 0
      ? result.count > 0 ? 'earned' : 'next'
      : 'unavailable';
  } catch (_) { return 'unavailable'; }
};
const head = (client, table, columns = 'id') => client.from(table).select(columns, { count: 'exact', head: true });

// Linked, reconfirmed, explicitly relationship-sharing members only. No
// contact IDs, names, other people's data or inferred encounters are fetched.
async function nearify(client, member, current) {
  try {
    const permission = await client.from('community_experience_authorizations')
      .select('status,use_context,share_relationship_context,choices_confirmed_at')
      .eq('community_id', member).eq('experience', 'nearify').maybeSingle();
    if (!current()) return 'unavailable';
    if (permission.error) return 'unavailable';
    const p = permission.data;
    if (!p || p.status !== 'authorized' || p.use_context !== true ||
        p.share_relationship_context !== true || !p.choices_confirmed_at) return 'not-enabled';
    const linked = await count(head(client, 'nearify_identity_map').eq('community_id', member));
    if (!current()) return 'unavailable';
    if (linked !== 'earned') return linked === 'next' ? 'not-enabled' : 'unavailable';
    return count(head(client, 'nearify_relationship_context', 'community_id')
      .eq('community_id', member).eq('connection_status', 'accepted'));
  } catch (_) { return 'unavailable'; }
}

async function connectorStatus(client, member, current) {
  const ie = await count(head(client, 'connections', 'from_user_id')
    .eq('status', 'accepted').or(`from_user_id.eq.${member},to_user_id.eq.${member}`));
  if (!current()) return 'unavailable';
  if (ie === 'earned') return ie; // no need to read any Nearify context
  const nf = await nearify(client, member, current);
  if (!current()) return 'unavailable';
  if (nf === 'earned') return nf;
  if (ie === 'unavailable' || nf === 'unavailable') return 'unavailable';
  return nf;
}

export function createTrophyCase({ identity, getClient, onChange = () => {} }) {
  let owner = null, enabled = false, generation = 0, view = HIDDEN;
  const publish = next => { view = next; onChange(); };
  function clear() { generation++; enabled = false; owner = null; view = HIDDEN; }
  function hide() { clear(); onChange(); }
  // Called on every session change, and when returning to the tab. Results
  // from the old account or a withdrawn opt-in can never populate the case.
  function identityChanged() {
    const id = own(identity());
    if (!id || owner !== id) { clear(); return; }
    if (enabled) void refresh();
  }
  async function refresh() {
    const id = own(identity());
    if (!enabled || !id || id !== owner) { hide(); return; }
    const run = ++generation;
    const current = () => run === generation && enabled && owner === id && own(identity()) === id;
    publish(state('loading'));
    try {
      const client = await getClient();
      if (!current()) return;
      const profile = await client.from('community').select('id').eq('user_id', id).maybeSingle();
      if (!current()) return;
      if (profile?.error || !UUID.test(profile?.data?.id || '')) { publish(state('unavailable')); return; }
      const member = profile.data.id;
      // Every query is member-scoped. The inner join tests accepted teammate
      // membership, not pending join requests or the auto-added creator.
      const [spark, connector, builder, catalyst, maker, finisher] = await Promise.all([
        count(head(client, 'projects').eq('creator_id', member).in('status', projectStates)),
        connectorStatus(client, member, current),
        count(head(client, 'project_members').eq('user_id', member).eq('role', 'member').is('left_at', null)),
        count(head(client, 'projects', 'id,project_members!inner(id)')
          .eq('creator_id', member).in('status', projectStates)
          .eq('project_members.role', 'member').is('project_members.left_at', null)
          .neq('project_members.user_id', member)),
        count(head(client, 'project_tasks').eq('owner_id', member).eq('status', 'done').not('completed_at', 'is', null)),
        count(head(client, 'projects').eq('creator_id', member).eq('status', 'completed')),
      ]);
      if (!current()) return;
      const statuses = [spark, connector, builder, catalyst, maker, finisher];
      publish(state('ready', TROPHIES.map((t, i) => ({ ...t, status: statuses[i] }))));
    } catch (_) {
      if (current()) publish(state('unavailable'));
    }
  }
  function show() {
    const id = own(identity());
    if (!id) { hide(); return Promise.resolve(); }
    owner = id; enabled = true; return refresh();
  }
  return {
    show, hide, refresh, identityChanged,
    snapshot: () => enabled && owner === own(identity()) ? view : HIDDEN,
  };
}
