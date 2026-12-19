/**
 * clubhouse/workshop.js
 * The Workshop: real Innovation Engine projects, opportunities, skills and
 * collaborators inside the Clubhouse. No DOM here (workshop-ui.js draws it),
 * so the commands and data rules are testable under Node.
 *
 * Reuses Innovation Engine as it is. Same Supabase project, same tables, same
 * row-level security and the same server-side rules:
 *   - projects / project_members / opportunities / community / opportunity_interests,
 *     read as the signed-in member under the existing policies (members only)
 *   - ask to join  = insert project_members { role: 'pending' } for yourself
 *     (enforce_project_member_authorization: the creator decides; same call as IE discover.js)
 *   - express interest = insert opportunity_interests (same call as IE discover.js)
 *   - create project = insert projects { title, description, required_skills, creator_id, status: 'active' }
 *     (same fields as IE dashboardPane.js; triggers add the creator to the team)
 *   - collaborators = visible, active community profiles with matching skills
 *     (the same people query and is_hidden rule as IE discover.js)
 * No new tables, functions or storage. Nothing is written without an explicit CONFIRM.
 */

export const IE_HOME = 'https://deckerd451.github.io/innovation-engine/';
export const IE_LINKS = {
  home: IE_HOME,
  projects: IE_HOME + '?explorer=projects',
  people: IE_HOME + '?explorer=people',
  opportunities: IE_HOME + '?explorer=opportunities',
};
export const LIMITS = { title: 120, description: 2000, skill: 40, skills: 10, list: 8 };
const CACHE_MS = 60_000;
const PEOPLE_CACHE_MS = 5 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ---------------- pure helpers */

/** Skills from an array, a comma-separated string or a JSON array. Trimmed, deduped, short. */
export function skillList(value, max = LIMITS.skills) {
  let items = [];
  if (Array.isArray(value)) items = value;
  else if (typeof value === 'string') items = value.split(/[,;\n]/);
  const seen = new Set(); const outList = [];
  for (const v of items) {
    if (typeof v !== 'string') continue;
    const s = v.replace(/[\u0000-\u001f[\]{}()<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.skill);
    const k = skillKey(s);
    if (!k || seen.has(k)) continue;
    seen.add(k); outList.push(s);
    if (outList.length >= max) break;
  }
  return outList;
}
/** Project titles compare without case or extra spaces (duplicate check). */
export function titleKey(s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); }
/** "Node.js", "node js" and "NodeJS" compare equal. */
export function skillKey(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9+#]/g, ''); }
/** The skills in `wanted` that `have` covers. */
export function overlap(wanted, have) {
  const keys = new Set(have.map(skillKey));
  return wanted.filter((s) => keys.has(skillKey(s)));
}
const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, max) : '');
const oneLine = (v, max) => clean(typeof v === 'string' ? v.replace(/\s+/g, ' ') : v, max);

export function shapeProject(row) {
  if (!row || !UUID.test(row.id || '')) return null;
  const title = oneLine(row.title || row.name, LIMITS.title);
  if (!title) return null;
  return {
    id: row.id,
    title,
    description: clean(row.description, 600),
    skills: skillList(row.required_skills && row.required_skills.length ? row.required_skills : row.skills_needed),
    status: row.status === 'open' ? 'open' : 'active',
    creatorId: row.creator_id || null,
    createdAt: row.created_at || null,
    team: 0, creator: '', yours: false, requested: false, member: false,
  };
}
export function shapeOpportunity(row, now = Date.now()) {
  if (!row || !UUID.test(row.id || '')) return null;
  const title = oneLine(row.title, LIMITS.title);
  if (!title || row.status !== 'open' || row.is_public === false) return null;
  if (row.application_deadline && Date.parse(row.application_deadline) <= now) return null;
  return {
    id: row.id,
    title,
    type: oneLine(row.opportunity_type, 30),
    summary: oneLine(row.summary || row.description, 280),
    skills: skillList(row.skills),
    commitment: oneLine(row.commitment, 40),
    location: oneLine(row.location_type || row.location, 40),
    deadline: row.application_deadline || null,
    interested: false,
  };
}

/** Best matches first: shared skills, then needs-help (skills listed), then newest. */
export function rankProjects(list, mySkills = []) {
  return list
    .map((p) => ({ p, m: overlap(p.skills, mySkills).length }))
    .sort((a, b) => b.m - a.m || (b.p.skills.length > 0) - (a.p.skills.length > 0) || String(b.p.createdAt).localeCompare(String(a.p.createdAt)))
    .map((x) => ({ ...x.p, matches: overlap(x.p.skills, mySkills) }));
}

/** Projects with no teammates beyond their creator. Missing membership data is never treated as unclaimed. */
export function unclaimedProjects(projects) {
  return projects.filter((p) => p && p.creatorId && Array.isArray(p.teamIds)
    && p.teamIds.every((id) => id === p.creatorId)
    && ['open', 'active'].includes(p.status));
}

export const UNCLAIMED_TOKENS = ['FOLDED NOTE', 'BRASS KEY', 'UNFINISHED PIECE', 'GLASS MARBLE'];

/** Recommend only real, actionable entries actually displayed in the tray.
 * Prefer a new discovery, then the member's listed skills, then the character's
 * fictional interests. The token is the one used by the tray for that snapshot.
 */
export function unclaimedSuggestions(projects, interests = [], seen = new Set()) {
  return unclaimedProjects(projects).slice(0, LIMITS.list)
    .map((project, i) => ({ project, token: UNCLAIMED_TOKENS[i % UNCLAIMED_TOKENS.length] }))
    .filter(({ project }) => !project.yours && !project.member && !project.requested)
    .sort((a, b) => Number(seen.has(a.project.id)) - Number(seen.has(b.project.id))
      || (b.project.matches?.length || 0) - (a.project.matches?.length || 0)
      || overlap(b.project.skills, interests).length - overlap(a.project.skills, interests).length);
}

/** A missing project isn't proof that somebody joined. Only an accepted
 * non-creator teammate on a freshly visible project confirms that change.
 */
export function foundTeammate(project) {
  return !!(project?.creatorId && Array.isArray(project.teamIds)
    && project.teamIds.some((id) => id && id !== project.creatorId));
}

/** Skills wanted across projects and opportunities, with how many ask for each. */
export function skillDemand(projects, opportunities) {
  const tally = new Map();
  [...projects, ...opportunities].forEach((x) => x.skills.forEach((s) => {
    const k = skillKey(s); const t = tally.get(k) || { name: s, count: 0 }; t.count += 1; tally.set(k, t);
  }));
  return [...tally.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Curated capability families. A related match is always labelled as related, never exact. */
const RELATED_SKILL_GROUPS = [
  ['community organization', 'community organizing', 'community engagement', 'community development', 'nonprofit', 'nonprofit management', 'outreach', 'partnerships', 'event planning', 'volunteer coordination', 'facilitation'],
  ['mapping', 'gis', 'geospatial', 'cartography', 'data visualization'],
  ['climate', 'environmental science', 'sustainability', 'coastal resilience'],
  ['fundraising', 'grant writing', 'sponsorship', 'donor relations'],
  ['design', 'graphic design', 'visual design', 'ux', 'ui', 'user research'],
].map((group) => new Set(group.map(skillKey)));

function relatedSkillMatches(wanted, have) {
  const exact = new Set(have.map(skillKey));
  const out = [];
  for (const need of wanted) {
    const needKey = skillKey(need);
    if (exact.has(needKey)) continue;
    const family = RELATED_SKILL_GROUPS.find((group) => group.has(needKey));
    if (!family) continue;
    for (const listed of have) if (family.has(skillKey(listed))) out.push({ needed: need, listed });
  }
  return out;
}

/** Visible members with exact or explicitly related profile skills (never you or the existing team). */
export function findCollaborators(people, wanted, { exclude = new Set(), limit = 6 } = {}) {
  if (!wanted.length) return [];
  return people
    .filter((p) => !exclude.has(p.id))
    .map((p) => ({ name: p.name, matches: overlap(wanted, p.skills), relatedMatches: relatedSkillMatches(wanted, p.skills) }))
    .filter((p) => p.matches.length || p.relatedMatches.length)
    .sort((a, b) => b.matches.length - a.matches.length || b.relatedMatches.length - a.relatedMatches.length || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/** Validates a draft for CREATE PROJECT. Returns { ok, why, payload? } (payload minus creator_id). */
export function checkDraft(d) {
  const title = oneLine(d && d.title, LIMITS.title);
  const description = clean(d && d.description, LIMITS.description);
  if (!title) return { ok: false, why: 'title' };
  if (description.length < 10) return { ok: false, why: 'description' };
  return { ok: true, payload: { title, description, required_skills: skillList(d.skills || d.required_skills || []), status: 'active' } };
}

/**
 * Commands. `t` is the engine's normalized text (lower case, articles removed),
 * `src` what was typed. Returns null when it isn't a Workshop command.
 */
// A target is a list number typed by hand (#2) or the item's own id (what buttons carry,
// so an old button can never point at a newer list).
const TARGET = '(#?\\d{1,2}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
const target = (v) => (UUID.test(v) ? { id: v.toLowerCase() } : { n: +v.replace('#', '') });
export function parse(t, src = t, { draft = false, pending = false } = {}) {
  const raw = String(src || '').trim();
  const rest = (re) => { const m = raw.match(re); return m ? m[1].trim() : ''; };
  let m;
  if (pending && /^(confirm|yes|y)$/.test(t)) return { cmd: 'confirm' };
  if (pending && /^(cancel|no|n|never mind|nevermind)$/.test(t)) return { cmd: 'cancel' };
  if (/^(unclaimed|unclaimed ideas|unclaimed projects|search unclaimed|look for something unclaimed)$/.test(t)) return { cmd: 'unclaimed' };
  if (/^(projects|list projects|show projects|browse projects|project board|read project board|examine project board)$/.test(t)) return { cmd: 'projects' };
  if ((m = t.match(/^projects (?:for |with |needing )?(.+)$/))) return { cmd: 'projects', skill: rest(/^\s*projects\s+(?:for\s+|with\s+|needing\s+)?(.+)$/i) || m[1] };
  if ((m = t.match(new RegExp(`^(?:project|details|detail|project details)\\s*${TARGET}$`)))) return { cmd: 'project', ...target(m[1]) };
  if (/^(needs help|need help|help wanted|who needs help|projects that need help|find work|what needs help)$/.test(t)) return { cmd: 'helpwanted' };
  if (/^(opportunities|opps|list opportunities|show opportunities|browse opportunities)$/.test(t)) return { cmd: 'opportunities' };
  if ((m = t.match(new RegExp(`^(?:opportunity|opp)\\s*${TARGET}$`)))) return { cmd: 'opportunity', ...target(m[1]) };
  if (/^(skills|skill|skill map|what skills|skills wanted|in demand)$/.test(t)) return { cmd: 'skills' };
  if (/^(my skills)$/.test(t)) return { cmd: 'myskills' };
  if (draft && (m = raw.match(/^\s*(?:skills needed|needs skills|needs|looking for|wanted)\s*:?\s+(.+)$/i))) return { cmd: 'draftskills', text: m[1] };
  if ((m = t.match(/^(?:skill|skills) (.+)$/))) return { cmd: 'skills', skill: rest(/^\s*skills?\s+(.+)$/i) || m[1] };
  if ((m = t.match(/^(?:collaborate|collaborators|find collaborators|team up|teammates)(?: (?:on |with |for )?(.+))?$/))) {
    const arg = (m[1] || '').trim();
    if (new RegExp(`^${TARGET}$`).test(arg)) return { cmd: 'collaborate', ...target(arg) };
    return { cmd: 'collaborate', skill: arg ? rest(/^\s*\S+(?:\s+collaborators)?\s+(?:on\s+|with\s+|for\s+)?(.+)$/i) || arg : '' };
  }
  if ((m = t.match(new RegExp(`^(?:join|ask to join|request to join|join project)\\s*${TARGET}$`)))) return { cmd: 'join', ...target(m[1]) };
  if ((m = t.match(new RegExp(`^(?:interested|interested in|express interest|express interest in)\\s*${TARGET}$`)))) return { cmd: 'interest', ...target(m[1]) };
  if ((m = t.match(/^(?:new project|start project|start new project|create new project)(?: (.+))?$/))) return { cmd: 'new', title: m[1] ? rest(/^\s*\S+\s+(?:new\s+)?project\s+(.+)$/i) : '' };
  if (/^(create project|create it|publish project|make it real|build it)$/.test(t)) return { cmd: 'create' };
  if (/^(draft|show draft|project draft|idea card|read draft)$/.test(t)) return { cmd: 'draft' };
  if (draft && (m = raw.match(/^\s*(?:describe|description)\s*:?\s+([\s\S]+)$/i))) return { cmd: 'describe', text: m[1] };
  if (draft && (m = raw.match(/^\s*(?:title|rename|call it)\s*:?\s+(.+)$/i))) return { cmd: 'title', text: m[1] };
  if (/^(share idea|share draft|pitch|pitch idea|pitch it|share it)$/.test(t)) return { cmd: 'share' };
  if (/^(discard draft|discard|tear up draft|scrap draft|scrap it)$/.test(t) && draft) return { cmd: 'discard' };
  if (/^(workshop|workshop help|tube help|engine help)$/.test(t)) return { cmd: 'menu' };
  return null;
}

/* ---------------- data (existing tables, existing permissions) */

/** Thrown when an account switch or reset happened while a request was in flight. Callers drop the result. */
export class Stale extends Error { constructor() { super('stale'); this.name = 'Stale'; } }

/**
 * A write error is DEFINITE when Postgres or PostgREST answered (an error code):
 * the row was not written. Anything else (no answer, a dropped connection) is
 * AMBIGUOUS: the write may have happened, so it is reconciled before anything is claimed.
 */
export function definite(error) {
  if (!error) return true;
  const code = typeof error.code === 'string' ? error.code : '';
  return /^([0-9A-Z]{5}|PGRST\d+)$/.test(code);
}

export function createWorkshopData({ getClient, now = () => Date.now() }) {
  let gen = 0; // bumped by reset(): anything started before it is discarded
  let me = null; let meFor = null;
  let board = null; let boardAt = 0;
  let writing = false;

  const fence = (g) => { if (g !== gen) throw new Stale(); };
  async function sb() { return getClient(); }

  /** Your community profile (id, name, skills), checked against the current session every time. */
  async function profile(g = gen) {
    const c = await sb();
    const { data } = await c.auth.getSession();
    fence(g);
    const user = data && data.session && data.session.user;
    if (!user) { me = null; meFor = null; board = null; return null; }
    if (me && meFor === user.id) return me;
    const r = await c.from('community').select('id, name, skills, is_disabled').eq('user_id', user.id).maybeSingle();
    fence(g);
    if (r.error) throw r.error;
    me = r.data && !r.data.is_disabled ? { id: r.data.id, userId: user.id, name: oneLine(r.data.name, 60) || 'member', skills: skillList(r.data.skills) } : null;
    meFor = user.id; board = null;
    return me;
  }
  /** The account a confirmation was made under must still be the one signed in. */
  async function owned(owner, g) {
    const mine = await profile(g);
    if (!mine) return { ok: false, why: 'signin' };
    if (!owner || owner.communityId !== mine.id || owner.userId !== mine.userId) return { ok: false, why: 'account' };
    return { ok: true, mine };
  }

  async function loadBoard(force = false, { remember = true, projectId = null } = {}) {
    if (projectId && !UUID.test(projectId)) throw new Error('Invalid project id');
    if (projectId) remember = false; // an exact detail lookup never replaces the browse board
    const g = gen;
    const mine = await profile(g);
    if (!mine) return null;
    if (!force && remember && board && board.me.id === mine.id && now() - boardAt < CACHE_MS) return board;
    const c = await sb();
    const nowIso = new Date(now()).toISOString();
    const projectQuery = c.from('projects').select('id, title, name, description, required_skills, skills_needed, status, creator_id, created_at').in('status', ['open', 'active']);
    const [pr, op] = await Promise.all([
      projectId ? projectQuery.eq('id', projectId).limit(1) : projectQuery.order('created_at', { ascending: false }).limit(40),
      c.from('opportunities').select('id, title, opportunity_type, summary, description, skills, status, is_public, application_deadline, commitment, location, location_type').eq('status', 'open').eq('is_public', true).or(`application_deadline.is.null,application_deadline.gt.${nowIso}`).order('created_at', { ascending: false }).limit(20),
    ]);
    fence(g);
    if (pr.error) throw pr.error;
    let projects = (pr.data || []).map(shapeProject).filter(p => p && (!projectId || p.id === projectId));
    const ids = projects.map((p) => p.id);
    const creatorIds = [...new Set(projects.map((p) => p.creatorId).filter(Boolean))];
    const [mem, who, intr] = await Promise.all([
      ids.length ? c.from('project_members').select('project_id, user_id, role, left_at').in('project_id', ids) : { data: [], error: null },
      creatorIds.length ? c.from('community').select('id, name').in('id', creatorIds).or('is_hidden.is.null,is_hidden.eq.false').or('is_disabled.is.null,is_disabled.eq.false') : { data: [], error: null },
      op.error ? { data: [], error: null } : c.from('opportunity_interests').select('opportunity_id').eq('community_id', mine.id),
    ]);
    fence(g);
    // A partial failure is not "nobody": team, request and interest states would be wrong, so the whole board fails.
    if (mem.error) throw mem.error;
    if (who.error) throw who.error;
    if (intr.error) throw intr.error;
    const names = new Map((who.data || []).map((x) => [x.id, oneLine(x.name, 60)]));
    const rows = mem.data || [];
    projects = projects.map((p) => {
      const team = rows.filter((r) => r.project_id === p.id && !r.left_at && r.role !== 'pending');
      const mineRow = rows.find((r) => r.project_id === p.id && r.user_id === mine.id && !r.left_at);
      return {
        ...p,
        team: team.length,
        teamIds: team.map((r) => r.user_id),
        creator: names.get(p.creatorId) || '',
        yours: p.creatorId === mine.id,
        member: !!mineRow && mineRow.role !== 'pending',
        requested: !!mineRow && mineRow.role === 'pending',
      };
    });
    const interested = new Set((intr.data || []).map((x) => x.opportunity_id));
    const opportunities = op.error ? [] : (op.data || []).map((r) => shapeOpportunity(r, now())).filter(Boolean).map((o) => ({ ...o, interested: interested.has(o.id) }));
    const snapshot = { projects: rankProjects(projects, mine.skills), opportunities, me: mine, oppsOk: !op.error };
    // A tip which was requested in passing must not replace a newer board or
    // repopulate the cache after a join write while the member keeps playing.
    if (remember) { board = snapshot; boardAt = now(); }
    return snapshot;
  }

  /**
   * Visible, active members and their skills, fetched fresh every time (so a member
   * who hides or is disabled drops out at once). Same visibility rule as IE discover.js.
   */
  async function loadPeople() {
    const g = gen;
    const mine = await profile(g);
    if (!mine) return null;
    const c = await sb();
    const r = await c.from('community').select('id, name, skills, is_disabled, is_hidden').or('is_hidden.is.null,is_hidden.eq.false').or('is_disabled.is.null,is_disabled.eq.false').not('skills', 'is', null).limit(1000);
    fence(g);
    if (r.error) throw r.error;
    return (r.data || []).filter((p) => !p.is_disabled && !p.is_hidden && p.id !== mine.id)
      .map((p) => ({ id: p.id, name: oneLine(p.name, 60), skills: skillList(p.skills, 40) }))
      .filter((p) => p.name && p.skills.length);
  }

  /** One write at a time, for the confirmed account only, with ambiguous outcomes reconciled. */
  async function write(owner, run, reconcile) {
    if (writing) return { ok: false, why: 'busy' };
    writing = true;
    const g = gen;
    try {
      const own = await owned(owner, g);
      if (!own.ok) return own;
      let res;
      try { res = await run(own.mine); } catch (e) { res = { error: e }; }
      fence(g);
      if (res && res.dup) return { ok: false, why: 'duplicate', project: res.dup };
      if (res && res.unreachable) return { ok: false, why: 'unreachable' };
      if (!res.error) { board = null; return { ok: true, data: res.data }; }
      if (definite(res.error)) return res.error.code === '23505' ? (board = null, { ok: true, already: true }) : { ok: false, why: 'refused', message: res.error.message };
      // No clear answer: look before claiming anything.
      let found = null;
      try { found = await reconcile(own.mine); } catch (_) { found = null; }
      fence(g);
      board = null;
      if (found === true || (found && typeof found === 'object')) return { ok: true, reconciled: true, data: found === true ? null : found };
      if (found === false) return { ok: false, why: 'not_sent' };
      return { ok: false, why: 'unknown' };
    } finally { writing = false; }
  }

  function askToJoin(project, owner) {
    return write(owner,
      (mine) => sb().then((c) => c.from('project_members').insert({ project_id: project.id, user_id: mine.id, role: 'pending' })),
      async (mine) => { const c = await sb(); const r = await c.from('project_members').select('id').eq('project_id', project.id).eq('user_id', mine.id).limit(1); if (r.error) return null; return (r.data || []).length > 0; });
  }

  function expressInterest(opportunity, owner) {
    return write(owner,
      (mine) => sb().then((c) => c.from('opportunity_interests').insert({ opportunity_id: opportunity.id, community_id: mine.id })),
      async (mine) => { const c = await sb(); const r = await c.from('opportunity_interests').select('id').eq('opportunity_id', opportunity.id).eq('community_id', mine.id).limit(1); if (r.error) return null; return (r.data || []).length > 0; });
  }

  /** Your own open or active project with the same title, if any (prevents duplicates). */
  async function sameTitle(mine, title) {
    const c = await sb();
    const r = await c.from('projects').select('id, title, status, created_at').eq('creator_id', mine.id).in('status', ['open', 'active']).order('created_at', { ascending: false }).limit(100);
    if (r.error) throw r.error;
    return (r.data || []).find((p) => titleKey(p.title) === titleKey(title)) || null;
  }

  async function createProject(payload, owner) {
    const check = checkDraft(payload);
    if (!check.ok) return check;
    const started = now();
    const r = await write(owner,
      async (mine) => {
        // Inside the one-at-a-time write: is it already there (an earlier attempt that did land, or a second click)?
        let dup;
        try { dup = await sameTitle(mine, check.payload.title); } catch (_) { return { unreachable: true }; }
        if (dup) return { dup: { id: dup.id, title: dup.title } };
        const c = await sb();
        return c.from('projects').insert({ ...check.payload, creator_id: mine.id }).select('id, title').single();
      },
      async (mine) => {
        const hit = await sameTitle(mine, check.payload.title).catch(() => undefined);
        if (hit === undefined) return null;
        return hit && Date.parse(hit.created_at) >= started - 120_000 ? { id: hit.id, title: hit.title } : false;
      });
    if (r.ok) return { ok: true, reconciled: !!r.reconciled, project: r.data ? { id: r.data.id, title: r.data.title } : null };
    return r;
  }

  return {
    profile, loadBoard, loadPeople, askToJoin, expressInterest, createProject,
    busy: () => writing,
    generation: () => gen,
    reset: () => { gen += 1; me = null; meFor = null; board = null; },
  };
}
