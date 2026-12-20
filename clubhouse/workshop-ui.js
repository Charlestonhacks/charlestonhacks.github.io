/**
 * clubhouse/workshop-ui.js
 * The Workshop on the page: PROJECTS, NEEDS HELP, OPPORTUNITIES, SKILLS,
 * COLLABORATE, JOIN, INTERESTED and the NEW PROJECT idea card, with buttons
 * sized for touch. Data and rules live in workshop.js.
 *
 * Safety rules this file keeps:
 *  - Innovation Engine text is placed with textContent, never as markup.
 *  - Buttons carry the item's id, never a list number, so an old button can't hit a newer list.
 *  - Every async continuation checks the account epoch; a sign-out or account switch
 *    (reset) discards anything still in flight.
 *  - A confirmation is frozen when asked, bound to the account that was asked, re-checked
 *    against fresh Innovation Engine data before it is sent, and withdrawn if the idea card changes.
 *  - One write at a time; an unclear outcome is checked before anything is claimed.
 */
import { parse, skillList, skillDemand, findCollaborators, checkDraft, overlap, skillKey, unclaimedProjects, unclaimedSuggestions, foundTeammate, UNCLAIMED_TOKENS, createWorkshopData, Stale, IE_LINKS, LIMITS } from './workshop.js?v=20261221g';
import { safeHttps } from './real-core.js?v=20261221g';

const TUBE = [
  'The brass tube hisses and coughs up a canister.',
  'Thwump. A canister drops out of the pneumatic tube.',
  'The tube rattles, sighs, and delivers.',
  'Somewhere in the walls, a canister races toward you. Thunk.',
];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const freeze = (o) => { Object.values(o).forEach((v) => { if (v && typeof v === 'object') freeze(v); }); return Object.freeze(o); };

// Fictional voices, not endorsements or messages from actual members.
const DISCOVERY_VOICES = {
  ama: { interests: ['design', 'civic tech', 'writing'], hint: 'Sometimes what is lost is a chance to meet someone. There is a tray in the Lost + Found for projects still looking for their first teammate.', intro: 'This one might be a good conversation starter.' },
  maya: { interests: ['hardware', 'electronics', 'radio', 'IoT', 'climate'], hint: 'The little tray in the Lost + Found is for things that need another pair of hands, not spare resistors.', intro: 'I like things that are still being figured out. Take a look at this one.' },
  dev: { interests: ['AI', 'ML', 'React', 'JavaScript', 'web', 'Python'], hint: 'There is a tray in the Lost + Found for projects still looking for someone to pair with.', intro: 'Here is something you could explore without having to write the whole thing alone.' },
  rosa: { interests: ['art', 'design', 'music', 'UX', 'UI'], hint: 'The little objects in the Lost + Found tray are like invitations. A new perspective can change the whole shape of a project.', intro: 'Imagine what another perspective could do for this.' },
  theo: { interests: ['startups', 'business', 'design', 'food', 'product'], hint: 'Some ideas need a conversation before they need a pitch deck. Try the Unclaimed tray in the Lobby.', intro: 'Forget the slide deck. This looks like a place to start a conversation.' },
  june: { interests: ['React', 'web', 'JavaScript', 'games', 'writing'], hint: 'The Lost + Found tray has a place for projects looking for a first teammate. You don’t have to know everything to take a look.', intro: 'You don’t have to have it all figured out. This one might be worth opening.' },
  bit: { interests: ['retro', 'games', 'radio', 'hardware', 'programming'], hint: 'The new tray in the Lost + Found is for projects waiting for a second caller.', intro: 'Incoming signal. Might be worth answering.' },
  leo: { interests: ['music', 'audio', 'hardware', '3D printing'], hint: 'The Lost + Found tray is for projects still waiting to find someone to play alongside.', intro: 'A solo can turn into a duet. This one caught my eye.' },
};
const DISCOVERY_PAUSE = 3 * 60 * 1000;

export function createWorkshopUI({
  doc = document,
  append, // (node) => void
  identity, // () => real.identity()
  getClient, // () => Promise<supabase client>, the site's shared client
  presence = () => null, // () => presenceUI
  social = () => null, // () => socialUI
  lastIdea = () => '', // () => the Spark Machine / PROPOSE idea, if any
  needsCount = () => 0, // () => published community needs on the pegboard
  onChange = () => {},
  onEvent = () => {}, // (name, params) => void: usage counts (analytics.js), never content
  onSignInIntent = () => {}, // public capability labels only; never account or profile data
  data = createWorkshopData({ getClient }),
  now = () => Date.now(), // session-only pacing for unsolicited character tips
}) {
  let epoch = 0; // bumped on reset (sign-out, account switch)
  let draft = null; // { title, description, skills[] }
  let draftRev = 0;
  let pending = null; // frozen { kind, id, payload, owner, epoch, rev }
  let shown = { projects: [], opportunities: [] }; // what typed numbers refer to
  let busy = false;
  let confirming = false;
  let discoveryInFlight = false; // a passing tip must not block an explicit Workshop action
  let nextDiscoveryAt = 0;
  let introducedTray = false;
  const discovered = new Set(); // account-scoped, in memory only
  const lastDiscovery = new Map(); // character id -> last real project id

  /* ---- drawing (textContent only) */
  function line(parts, cls = '', at = epoch) {
    if (at !== epoch) return null; // a result from before a sign-out or switch: drop it
    const p = doc.createElement('p');
    p.className = ('rich ws ' + cls).trim();
    let first = true;
    parts.forEach((x) => {
      if (x == null || x === false || x === '') return;
      if (typeof x === 'string') { p.appendChild(doc.createTextNode(x)); first = false; return; }
      if (x.cmd || x.fill) {
        if (!first && !/\s$/.test(p.textContent)) p.appendChild(doc.createTextNode(' '));
        const b = doc.createElement('button'); b.type = 'button'; b.className = 'k';
        if (x.cmd) b.dataset.c = x.cmd; else b.dataset.fill = x.fill;
        b.textContent = x.label;
        if (x.aria) b.setAttribute('aria-label', x.aria);
        p.appendChild(b); first = false; return;
      }
      if (x.href) {
        if (!first && !/\s$/.test(p.textContent)) p.appendChild(doc.createTextNode(' '));
        const href = safeHttps(x.href); if (!href) { p.appendChild(doc.createTextNode(x.label)); return; }
        const a = doc.createElement('a'); a.className = 'door'; a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
        a.textContent = x.label + ' ↗';
        const sr = doc.createElement('span'); sr.className = 'sr'; sr.textContent = ' (opens in a new tab)'; a.appendChild(sr);
        p.appendChild(a); first = false; return;
      }
      if (x.strong) { const s = doc.createElement('strong'); s.textContent = x.strong; p.appendChild(s); first = false; return; }
      if (x.dim) { const s = doc.createElement('span'); s.className = 'dim'; s.textContent = x.dim; p.appendChild(s); first = false; }
    });
    append(p);
    return p;
  }
  const say = (text, cls = '', at = epoch) => line([text], cls, at);
  const head = (text, at = epoch) => line([text], 'room', at);
  const quiet = (text, at = epoch) => line([text], 'amb', at);

  function signedOut(resume = null) {
    const st = identity().state;
    if (st === 'member') return false;
    if (st === 'checking') { quiet('Still checking your sign-in. Try again in a moment.'); return true; }
    if (resume && ['visitor', 'unknown', 'no-profile'].includes(st)) onSignInIntent(resume);
    say(st === 'visitor' || st === 'unknown'
      ? 'The tube only opens for signed-in members: Innovation Engine shows its projects, people and opportunities to members.'
      : 'The tube needs an active member profile. You can finish yours on Innovation Engine.');
    line([st === 'visitor' || st === 'unknown' ? { cmd: 'sign in', label: 'SIGN IN' } : null, { cmd: 'needs', label: 'READ THE PUBLIC PEGBOARD' }, { href: IE_LINKS.home, label: 'Innovation Engine' }]);
    return true;
  }

  /** Loads the board, then runs fn(board, at) unless the account changed meanwhile. */
  async function withBoard(fn, { force = false, projectId = null, resume = null } = {}) {
    if (signedOut(resume)) return;
    if (busy) { quiet('(The tube is still busy with your last request.)'); return; }
    busy = true;
    const at = epoch;
    quiet(pick(TUBE));
    try {
      const board = await data.loadBoard(force, { projectId });
      if (at !== epoch) return;
      if (!board) { if (!signedOut()) say('Your member profile couldn\'t be found, so the tube stays shut.'); return; }
      await fn(board, at);
    } catch (e) {
      if (e instanceof Stale || at !== epoch) return;
      say('The canister came back empty: Innovation Engine couldn\'t be reached just now.', '', at);
      line([{ cmd: 'projects', label: 'TRY AGAIN' }, { href: IE_LINKS.projects, label: 'Open Innovation Engine' }], '', at);
    } finally { if (at === epoch) busy = false; onChange(); }
  }

  /** An item by the id a button carries, or by the number of the list on screen. */
  function find(kind, b, { id, n }) {
    const list = kind === 'projects' ? b.projects : b.opportunities;
    if (id) return list.find((x) => x.id === id) || null;
    const item = shown[kind][n - 1];
    return item ? list.find((x) => x.id === item.id) || null : null;
  }
  function missing(kind, { id, n }, at) {
    if (!id && shown[kind][n - 1]) id = shown[kind][n - 1].id; // #n was on screen but has since closed
    say(id ? `That ${kind === 'projects' ? 'project' : 'opportunity'} isn't on the board any more. It may have closed.`
      : kind === 'projects' ? `There's no #${n} on the board. Type PROJECTS to pin up the list.` : `There's no #${n} here. Type OPPORTUNITIES to see the list.`, '', at);
  }

  /* ---- projects */
  function projectLine(p, i, at) {
    const tags = [p.yours ? 'yours' : '', p.member && !p.yours ? 'you\'re on the team' : '', p.requested ? 'you asked to join' : '', p.status === 'open' ? 'open' : ''].filter(Boolean);
    const bits = [p.yours ? 'by you' : p.creator ? `by ${p.creator}` : '', `team of ${p.team || 1}`, p.skills.length ? `looking for ${p.skills.join(', ')}` : ''].filter(Boolean).join(' · ');
    line([`#${i + 1} `, { strong: p.title }, tags.length ? ` (${tags.join(', ')})` : '', '\n  ', { dim: bits },
      p.matches && p.matches.length ? `\n  ✓ you bring ${p.matches.join(', ')}` : '', '\n  ',
      { cmd: `project ${p.id}`, label: 'DETAILS', aria: `Details for ${p.title}` },
      p.skills.length ? { cmd: `collaborate ${p.id}`, label: 'COLLABORATORS', aria: `Possible collaborators for ${p.title}` } : null,
      !p.yours && !p.member && !p.requested ? { cmd: `join ${p.id}`, label: 'ASK TO JOIN', aria: `Ask to join ${p.title}` } : null], '', at);
  }
  function listProjects(list, { title, empty }, at) {
    shown.projects = list.slice(0, LIMITS.list).map((p) => ({ id: p.id }));
    head(title, at);
    if (!shown.projects.length) { say(empty, '', at); line([{ href: IE_LINKS.projects, label: 'All projects on Innovation Engine' }], '', at); return; }
    list.slice(0, LIMITS.list).forEach((p, i) => projectLine(p, i, at));
    quiet('Real projects from Innovation Engine. Asking to join sends the creator a request; they decide.', at);
    line([{ cmd: 'needs help', label: 'NEEDS HELP' }, { cmd: 'skills', label: 'SKILLS' }, { cmd: 'new project', label: 'NEW PROJECT' }, { href: IE_LINKS.projects, label: 'All on Innovation Engine' }], '', at);
  }
  const projects = (skill) => withBoard((b, at) => {
    if (skill) {
      const k = skillKey(skill);
      listProjects(b.projects.filter((p) => p.skills.some((s) => skillKey(s) === k || skillKey(s).includes(k))), { title: `THE PROJECT BOARD · looking for ${skillList([skill])[0] || skill}`, empty: 'No active project lists that skill right now.' }, at);
    } else listProjects(b.projects, { title: 'THE PROJECT BOARD · real projects on Innovation Engine', empty: 'The board is bare: no active projects right now. Be the first: NEW PROJECT.' }, at);
  }, { force: true }); // a list someone asked for is always fresh

  /** The box's tray: projects whose creator is still the only team member. */
  const unclaimed = () => withBoard((b, at) => {
    const list = unclaimedProjects(b.projects);
    head('THE UNCLAIMED · waiting for their next person', at);
    if (!list.length) {
      say('The tray is quiet. No active Innovation Engine projects are waiting for a first teammate right now.', '', at);
      line([{ cmd: 'projects', label: 'BROWSE ALL PROJECTS' }, { cmd: 'new project', label: 'START AN IDEA' }], '', at);
      quiet('Only real projects with verified team membership appear here. Fictional character notes are kept separate.', at);
      return;
    }
    list.slice(0, LIMITS.list).forEach((p, i) => {
      const teammates = p.skills.length ? `looking for ${p.skills.join(', ')}` : 'open to another perspective';
      line([`[${UNCLAIMED_TOKENS[i % UNCLAIMED_TOKENS.length]}] `, { strong: p.title },
        `\n  started by ${p.creator || 'a member'} · creator is the only team member`,
        p.description ? `\n  ${p.description}` : '',
        `\n  ${teammates} · `,
        { cmd: `project ${p.id}`, label: 'OPEN' },
        ' ',
        p.yours ? { dim: 'YOUR PROJECT' } : p.member ? { dim: 'ON THE TEAM' } : p.requested ? { dim: 'REQUEST PENDING' } : { cmd: `join ${p.id}`, label: 'ASK TO JOIN' }], '', at);
    });
    quiet('These are real Innovation Engine projects. ASK TO JOIN sends a pending request to the creator; it does not add you automatically.', at);
    line([{ cmd: 'projects', label: 'ALL PROJECTS' }, { href: IE_LINKS.projects, label: 'Open Innovation Engine' }], '', at);
  }, { force: true });
  /** A character can point out a real project; they never join or send anything.
   * Unsolicited tips are spaced out, and explicit questions always refresh the
   * same member board as the tray. No timer, background polling or new storage.
   */
  async function discover(character, { automatic = false, current = () => true } = {}) {
    const voice = DISCOVERY_VOICES[character.id];
    if (!voice || !current()) return;
    const speaker = character.name + '◇';
    const ask = { cmd: `ask ${character.id} about unclaimed`, label: 'ASK ABOUT THE UNCLAIMED' };
    const tray = { cmd: 'unclaimed', label: 'LOOK IN THE BOX' };
    const id = identity();
    const at = epoch;
    const valid = () => {
      const live = identity();
      return at === epoch && current() && live.state === id.state && live.userId === id.userId;
    };
    if (automatic && (now() < nextDiscoveryAt || discoveryInFlight || busy || confirming || pending || draft || id.state === 'checking')) return;
    if (automatic) nextDiscoveryAt = now() + DISCOVERY_PAUSE;
    if (id.state !== 'member') {
      if (automatic) {
        if (!introducedTray) { introducedTray = true; line([`${speaker}: "${voice.hint}" `, ask], 'amb', at); }
      } else {
        line([`${speaker}: "${voice.hint}"`], '', at);
        if (id.state === 'checking') quiet('Your sign-in is still being checked. Ask again in a moment.', at);
        else if (['visitor', 'unknown'].includes(id.state)) line(['Real Innovation Engine projects are for signed-in members. ', { cmd: 'sign in', label: 'SIGN IN' }], '', at);
        else line(['An active Innovation Engine member profile is needed. ', { href: IE_LINKS.home, label: 'Innovation Engine' }], '', at);
      }
      return;
    }
    if (busy || confirming) {
      if (!automatic) say(`${speaker}: "The tube is still busy. Ask me again in a moment."`, 'amb', at);
      return;
    }
    nextDiscoveryAt = now() + DISCOVERY_PAUSE;
    if (automatic) discoveryInFlight = true; else busy = true;
    try {
      const b = await data.loadBoard(true, { remember: !automatic });
      if (!valid()) return;
      if (!b || (id.userId && b.me?.userId !== id.userId)) {
        if (!automatic) say(`${speaker}: "I can’t open the member tray just now. Try signing in again."`, 'amb', at);
        return;
      }
      const previous = b.projects.find((p) => p.id === lastDiscovery.get(character.id));
      if (foundTeammate(previous)) {
        line([`${speaker}: "Remember `, { strong: previous.title }, '? It has a teammate now. Nice to see something find its people." ', tray], 'amb', at);
        lastDiscovery.delete(character.id);
      }
      const suggestions = unclaimedSuggestions(b.projects, voice.interests, discovered);
      const suggestion = automatic ? suggestions.find(({ project }) => !discovered.has(project.id)) : suggestions[0];
      if (!suggestion) {
        if (!automatic) line([`${speaker}: "Nothing new for you to take on in the tray right now. It changes as people join or start projects." `, tray], '', at);
        else if (!introducedTray) line([`${speaker}: "${voice.hint}" `, ask], 'amb', at);
        introducedTray = true;
        return;
      }
      const { project: p, token } = suggestion;
      line([`${speaker}: "${voice.intro}" `, { dim: `[${token}]` }, ' ', { strong: p.title },
        p.skills.length ? ` · Looking for: ${p.skills.join(', ')}` : '',
        p.matches?.length ? ` · Your profile lists: ${p.matches.join(', ')}` : '',
        '\n  ', { cmd: `project ${p.id}`, label: 'OPEN PROJECT', aria: `Open ${p.title}` }, tray, { ...ask, label: 'ASK FOR ANOTHER' },
        '\n  ', { dim: 'Real Innovation Engine project · fictional character tip' }], automatic ? 'amb' : '', at);
      discovered.add(p.id);
      lastDiscovery.set(character.id, p.id);
      introducedTray = true;
    } catch (e) {
      if (e instanceof Stale || !valid()) return;
      if (!automatic) line([`${speaker}: "I can’t check the tray right now. The tube is quiet." `, ask], 'amb', at);
    } finally {
      if (at === epoch) { if (automatic) discoveryInFlight = false; else busy = false; }
      onChange();
    }
  }

  const helpWanted = () => withBoard((b, at) => {
    listProjects(b.projects.filter((p) => p.skills.length && !p.yours && !p.member), { title: 'HELP WANTED · projects asking for skills', empty: 'No project is asking for specific skills right now.' }, at);
    if (!b.me.skills.length) quiet('Add skills to your Innovation Engine profile and the board will put your best matches first.', at);
  }, { force: true });
  const details = (ref) => withBoard((b, at) => {
    const p = find('projects', b, ref); if (!p) { missing('projects', ref, at); return; }
    head(p.title, at);
    if (p.description) say(p.description, '', at);
    line([{ dim: [p.yours ? 'Started by you' : p.creator ? `Started by ${p.creator}` : 'Started by a member', `team of ${p.team || 1}`, p.status].join(' · ') }], '', at);
    if (p.skills.length) line(['Looking for: ', p.skills.join(', '), p.matches.length ? ` (you bring ${p.matches.join(', ')})` : ''], '', at);
    line([p.skills.length ? { cmd: `collaborate ${p.id}`, label: 'COLLABORATORS' } : null,
      !p.yours && !p.member && !p.requested ? { cmd: `join ${p.id}`, label: 'ASK TO JOIN' } : { dim: p.yours ? 'You started this one.' : p.member ? 'You\'re on this team.' : 'Your request is with the creator.' },
      { href: IE_LINKS.projects, label: 'Open on Innovation Engine' }], '', at);
  }, { projectId: ref.id || null });

  /* ---- opportunities */
  const opportunities = () => withBoard((b, at) => {
    shown.opportunities = b.opportunities.slice(0, LIMITS.list).map((o) => ({ id: o.id }));
    head('OPPORTUNITIES · open on Innovation Engine', at);
    if (!b.oppsOk) say('The opportunities drawer is stuck: they couldn\'t be loaded just now.', '', at);
    else if (!shown.opportunities.length) say('No open opportunities are posted right now.', '', at);
    b.opportunities.slice(0, LIMITS.list).forEach((o, i) => {
      const bits = [o.type, o.commitment, o.location, o.deadline ? `apply by ${new Date(o.deadline).toLocaleDateString()}` : ''].filter(Boolean).join(' · ');
      const mine = overlap(o.skills, b.me.skills);
      line([`#${i + 1} `, { strong: o.title }, bits ? `\n  ${bits}` : '', o.summary ? `\n  ${o.summary}` : '',
        o.skills.length ? `\n  Skills: ${o.skills.join(', ')}` : '', mine.length ? `\n  ✓ you bring ${mine.join(', ')}` : '', '\n  ',
        o.interested ? { dim: 'You\'ve shared your interest.' } : { cmd: `interested ${o.id}`, label: 'I\'M INTERESTED', aria: `Share your interest in ${o.title}` }], '', at);
    });
    const n = needsCount();
    line([n ? { cmd: 'needs', label: `PEGBOARD NEEDS (${n})` } : null, { href: IE_LINKS.opportunities, label: 'All on Innovation Engine' }], '', at);
    quiet('Sharing interest lets the poster know, through Innovation Engine. Nothing else about you is sent.', at);
  }, { force: true });

  /* ---- skills */
  const skills = (skill) => withBoard(async (b, at) => {
    if (!skill) {
      const demand = skillDemand(b.projects, b.opportunities).slice(0, 12);
      head('THE SKILL RACK · what projects and opportunities are asking for', at);
      if (!demand.length) { say('Nobody has listed skills they need right now.', '', at); return; }
      const have = new Set(b.me.skills.map(skillKey));
      line(demand.map((d) => ({ cmd: `skills ${d.name}`, label: `${have.has(skillKey(d.name)) ? '✓ ' : ''}${d.name} ×${d.count}` })), '', at);
      quiet(b.me.skills.length ? `✓ marks skills on your profile (${b.me.skills.join(', ')}).` : 'Your Innovation Engine profile lists no skills yet. Adding some lets the board match you.', at);
      return;
    }
    const k = skillKey(skill); const name = skillList([skill])[0] || skill;
    const ps = b.projects.filter((p) => p.skills.some((s) => skillKey(s) === k));
    const os = b.opportunities.filter((o) => o.skills.some((s) => skillKey(s) === k));
    head(`SKILL · ${name}`, at);
    say(`${ps.length} active project${ps.length === 1 ? '' : 's'} and ${os.length} opportunit${os.length === 1 ? 'y' : 'ies'} ask for it.`, '', at);
    let count = null;
    try { const people = await data.loadPeople(); count = people ? people.filter((p) => p.skills.some((s) => skillKey(s) === k)).length : null; } catch (e) { if (e instanceof Stale) return; }
    if (count !== null) say(`${count} visible member${count === 1 ? '' : 's'} list${count === 1 ? 's' : ''} it on their profile.`, '', at);
    else say('The member directory couldn\'t be reached, so there\'s no count of who has it right now.', '', at);
    line([ps.length ? { cmd: `projects ${name}`, label: 'THOSE PROJECTS' } : null, count ? { cmd: `collaborate ${name}`, label: 'WHO HAS IT' } : null, { cmd: 'skills', label: 'ALL SKILLS' }], '', at);
  });

  /* ---- collaborators (fresh directory every time) */
  const collaborate = (ref) => withBoard(async (b, at) => {
    let wanted = []; let label = ''; let exclude = new Set();
    if (ref.id || ref.n) { const p = find('projects', b, ref); if (!p) { missing('projects', ref, at); return; } wanted = p.skills; label = p.title; exclude = new Set(p.teamIds || []); }
    else if (ref.skill) { wanted = skillList(ref.skill.split(/,| and /)); label = wanted.join(', '); }
    else if (draft && draft.skills.length) { wanted = draft.skills; label = `your idea card (${draft.title || 'untitled'})`; }
    if (!wanted.length) {
      head('COLLABORATE', at);
      say('Who are you looking for? Pick a project from the board, name a skill, or start an idea card with the skills it needs.', '', at);
      line([{ cmd: 'projects', label: 'PROJECTS' }, { cmd: 'skills', label: 'SKILLS' }, { cmd: 'new project', label: 'NEW PROJECT' }], '', at);
      here(at); return;
    }
    let people = null;
    try { people = await data.loadPeople(); } catch (e) { if (e instanceof Stale) return; people = null; }
    if (at !== epoch) return;
    head(`COLLABORATORS · ${label}`, at);
    if (!people) { say('The member directory couldn\'t be reached just now, so no names are shown.', '', at); return; }
    const found = findCollaborators(people, wanted, { exclude });
    if (!found.length) say(`No visible profile currently lists ${wanted.join(', ')} or a related capability. You can still open the project on Innovation Engine so others can find it.`, '', at);
    found.forEach((f) => {
      const detail = [
        f.matches.length ? `Exact: ${f.matches.join(', ')}` : '',
        f.relatedMatches.length ? `Related experience: ${f.relatedMatches.map((m) => `${m.listed} (related to ${m.needed})`).join(', ')}` : '',
      ].filter(Boolean).join(' · ');
      line(['• ', { strong: f.name }, detail ? ` · ${detail}` : ''], '', at);
    });
    if (found.length) quiet('These are skills people chose to list on visible Innovation Engine profiles. “Related experience” is a possible connection, not a claim of exact expertise. Contact and collaboration remain under Innovation Engine’s own consent rules.', at);
    line([{ href: IE_LINKS.people, label: 'People on Innovation Engine' }], '', at);
    here(at);
  }, { force: true, resume: ref.skill ? { kind: 'collaborate', skills: skillList(ref.skill.split(/,| and /)) } : null });
  function here(at) {
    const s = presence() && presence().snapshot();
    const names = s && s.available && s.status === 'visible' ? (s.people || []).filter((p) => !p.you).map((p) => p.name) : [];
    if (!names.length) return;
    const talk = social() && social().canTalk && social().canTalk();
    line([`Real members in this room right now: ${names.join(', ')}.`,
      talk ? (draft ? { cmd: 'share idea', label: 'PITCH YOUR IDEA CARD' } : { fill: 'say ', label: 'SAY…' }) : null], '', at);
  }

  /* ---- writes: frozen, account-bound, re-checked, one at a time */
  function ask(kind, item, text, at) {
    if (at !== epoch) return;
    pending = freeze({ kind, id: item.id || null, payload: item.payload || null, title: item.title || '', creator: item.creator || '', owner: item.owner, epoch, rev: draftRev });
    say(text, '', at);
    line([{ cmd: 'confirm', label: 'CONFIRM' }, { cmd: 'cancel', label: 'CANCEL' }], '', at);
    onChange();
  }
  const ownerOf = (b) => ({ communityId: b.me.id, userId: b.me.userId });
  const join = (ref) => withBoard((b, at) => {
    const p = find('projects', b, ref); if (!p) { missing('projects', ref, at); return; }
    if (p.yours || p.member) { say(p.yours ? 'That one\'s yours already.' : 'You\'re already on that team.', '', at); return; }
    if (p.requested) { say('Your request is already with the creator.', '', at); return; }
    ask('join', { id: p.id, title: p.title, creator: p.creator, owner: ownerOf(b) }, `Ask to join “${p.title}”? Innovation Engine notifies ${p.creator || 'the creator'}, who decides who joins. Your name and profile are what they'll see.`, at);
  }, { force: true });
  const interest = (ref) => withBoard((b, at) => {
    const o = find('opportunities', b, ref); if (!o) { missing('opportunities', ref, at); return; }
    if (o.interested) { say('You\'ve already shared your interest in that one.', '', at); return; }
    ask('interest', { id: o.id, title: o.title, owner: ownerOf(b) }, `Share your interest in “${o.title}”? The poster sees it on Innovation Engine, with your member profile.`, at);
  }, { force: true });

  /** Fresh check that what was confirmed is still possible, for the same account. */
  function stillValid(p, b) {
    if (b.me.id !== p.owner.communityId || b.me.userId !== p.owner.userId) return 'You\'ve switched accounts since you were asked, so nothing was sent.';
    if (p.kind === 'join') {
      const x = b.projects.find((q) => q.id === p.id);
      if (!x) return `“${p.title}” isn't open on the board any more, so nothing was sent.`;
      if (x.yours || x.member) return 'You\'re already on that team, so nothing was sent.';
      if (x.requested) return 'Your request was already with the creator.';
    }
    if (p.kind === 'interest') {
      const x = b.opportunities.find((q) => q.id === p.id);
      if (!x) return `“${p.title}” isn't open any more, so nothing was sent.`;
      if (x.interested) return 'You\'d already shared your interest.';
    }
    if (p.kind === 'create' && p.rev !== draftRev) return 'The idea card changed after you were asked, so nothing was sent. MAKE IT REAL again to confirm the new version.';
    return null;
  }

  async function confirm() {
    const p = pending;
    if (!p) { say('Nothing is waiting to be confirmed.'); return; }
    if (confirming || data.busy()) { quiet('(Still sending the last one. One at a time.)'); return; }
    if (p.epoch !== epoch) { pending = null; say('That confirmation belonged to an earlier sign-in, so nothing was sent.'); onChange(); return; }
    if (signedOut()) return;
    confirming = true; pending = null; onChange();
    const at = epoch;
    quiet('The canister shoots off up the tube…', at);
    try {
      const b = await data.loadBoard(true);
      if (at !== epoch) return;
      if (!b) { say('Sign in first, then try again. Nothing was sent.', '', at); return; }
      const why = stillValid(p, b);
      if (why) { say(why, '', at); return; }
      let r;
      if (p.kind === 'join') r = await data.askToJoin({ id: p.id }, p.owner);
      else if (p.kind === 'interest') r = await data.expressInterest({ id: p.id }, p.owner);
      else r = await data.createProject(p.payload, p.owner);
      if (at !== epoch) return;
      report(p, r, at);
    } catch (e) {
      if (e instanceof Stale || at !== epoch) return;
      say('Innovation Engine couldn\'t be reached to check this first, so nothing was sent. Try again in a moment.', '', at);
    } finally {
      if (at === epoch) confirming = false;
      onChange();
    }
  }
  function report(p, r, at) {
    const unclear = 'The connection dropped before Innovation Engine answered, and checking didn\'t settle it. Look on the board (PROJECTS) before trying again.';
    if (!r.ok) {
      if (r.why === 'signin') return say('Sign in first, then try again. Nothing was sent.', '', at);
      if (r.why === 'account') return say('You\'ve switched accounts since you were asked, so nothing was sent.', '', at);
      if (r.why === 'busy') return quiet('(Still sending the last one. One at a time.)', at);
      if (r.why === 'refused') return say(`Innovation Engine said no: ${r.message || 'it wasn\'t accepted'}. Nothing was changed.`, '', at);
      if (r.why === 'not_sent') return say('The connection dropped, and Innovation Engine shows it didn\'t arrive. Nothing was sent; you can try again.', '', at);
      if (r.why === 'unreachable') return say('Innovation Engine couldn\'t be reached to check for duplicates, so nothing was sent. Try again in a moment.', '', at);
      if (r.why === 'duplicate') {
        draft = null; draftRev += 1;
        say(`You already have a project called “${r.project.title}”, so no second copy was made.`, '', at);
        return line([{ cmd: 'projects', label: 'SEE THE BOARD' }, { href: IE_LINKS.projects, label: 'Manage it on Innovation Engine' }], '', at);
      }
      if (r.why === 'title' || r.why === 'description') return showDraft();
      return say(unclear, '', at);
    }
    onEvent('workshop_action', { action: p.kind === 'join' ? 'join_request' : p.kind === 'interest' ? 'interest' : 'project_created' });
    if (p.kind === 'join') {
      say(r.already ? 'Your request was already with the creator.' : `Sent. ${p.creator || 'The creator'} will see your request on Innovation Engine.`, '', at);
      return line([{ href: IE_LINKS.projects, label: 'Open Innovation Engine' }], '', at);
    }
    if (p.kind === 'interest') return say(r.already ? 'You\'d already shared your interest.' : 'Done. The poster can see your interest on Innovation Engine.', '', at);
    draft = null; draftRev += 1;
    head('★ IT\'S REAL ★', at);
    say(`“${p.payload.title}” is now a project on Innovation Engine, with you as its creator. It's on the board for every member to find.${r.reconciled ? ' (The connection hiccuped, but Innovation Engine confirms it arrived once.)' : ''}`, '', at);
    line([{ cmd: 'projects', label: 'SEE THE BOARD' }, { href: IE_LINKS.projects, label: 'Manage it on Innovation Engine' }], '', at);
    quiet('Teams, requests and changes are managed on Innovation Engine.', at);
    return null;
  }

  /* ---- the idea card (memory only, until CREATE) */
  function edited() {
    draftRev += 1;
    if (pending && pending.kind === 'create') { pending = null; quiet('(The card changed, so the waiting MAKE IT REAL was withdrawn.)'); }
  }
  function showDraft() {
    if (!draft) { say('No idea card on the bench. Type NEW PROJECT to start one.'); return; }
    const c = checkDraft(draft);
    head('IDEA CARD · not yet a project');
    line(['Title: ', draft.title ? { strong: draft.title } : { dim: '(none yet: TITLE …)' }]);
    line(['What it is: ', draft.description ? draft.description : { dim: '(DESCRIBE what you want to build, at least a sentence)' }]);
    line(['Looking for: ', draft.skills.length ? draft.skills.join(', ') : { dim: '(optional: SKILLS NEEDED design, React, …)' }]);
    line([{ cmd: 'share idea', label: 'PITCH TO THE ROOM' }, draft.skills.length ? { cmd: 'collaborate', label: 'FIND COLLABORATORS' } : null,
      c.ok ? { cmd: 'create project', label: 'MAKE IT REAL' } : null, { cmd: 'discard draft', label: 'DISCARD' }]);
    quiet(c.ok ? 'MAKE IT REAL creates it on Innovation Engine (you\'ll confirm first). Until then the card lives only in this tab.' : 'The card lives only in this tab until you make it real.');
  }
  function newProject(title) {
    if (signedOut()) return;
    const t = (title || '').trim() || lastIdea() || '';
    if (draft && !title) { say('You already have an idea card on the bench.'); showDraft(); return; }
    edited();
    draft = { title: t.replace(/\s+/g, ' ').slice(0, LIMITS.title), description: '', skills: [] };
    say(pick(['You clear a space on the workbench and pin up a fresh index card.', 'A blank index card slides out of the Spark Machine, as if it knew.', 'You grab a marker that mostly works and a fresh card.']));
    showDraft(); onChange();
  }
  async function pitch() {
    if (!draft) { say('There\'s no idea card to pitch. NEW PROJECT starts one; SAY works for anything else.'); return; }
    const s = social();
    if (!s || !s.canTalk || !s.canTalk() || !s.sayNow) {
      say('Pitching reaches real members in this room while you\'re visible and talk is on. Nobody\'s here to hear it right now, so the card stays on your bench.');
      return;
    }
    const text = `💡 Idea: ${draft.title || 'untitled'}${draft.description ? ' — ' + draft.description : ''}${draft.skills.length ? ` (looking for ${draft.skills.join(', ')})` : ''}`;
    const at = epoch;
    let r;
    try { r = await s.sayNow(text.length > 280 ? text.slice(0, 279) + '…' : text); } catch (_) { r = { ok: false }; }
    if (at !== epoch) return;
    // Only claim delivery once the server has accepted it (social-ui already explained any refusal).
    if (r && r.ok) quiet('Pitched to the room. Build on it together with SAY, then MAKE IT REAL when it\'s ready. Whoever makes it real is the creator; add teammates on Innovation Engine.', at);
    else quiet('The pitch didn\'t go out, so nobody heard it. Your card is still on the bench.', at);
  }

  async function create() {
    if (signedOut()) return;
    if (!draft) { say('There\'s no idea card yet. NEW PROJECT starts one.'); return; }
    const ck = checkDraft(draft);
    if (!ck.ok) { say(ck.why === 'title' ? 'The card needs a title first: TITLE your project name.' : 'The card needs a description first: DESCRIBE what you want to build.'); showDraft(); return; }
    const at = epoch; const rev = draftRev;
    let mine = null;
    try { mine = await data.profile(); } catch (e) { if (e instanceof Stale) return; }
    if (at !== epoch || rev !== draftRev) return;
    if (!mine) { say('Your member profile couldn\'t be checked just now. Try again in a moment.'); return; }
    ask('create', { payload: ck.payload, owner: { communityId: mine.id, userId: mine.userId } },
      `Create “${ck.payload.title}” on Innovation Engine, with you as its creator? Every signed-in member will be able to see it and ask to join. Innovation Engine also opens its usual discussion channel for it.`, at);
  }

  return {
    discover,
    hasDraft: () => !!draft,
    isPending: () => !!pending,
    /** Sign-out or account switch: drop everything, including results still on their way. */
    reset() { epoch += 1; discoveryInFlight = false; nextDiscoveryAt = 0; introducedTray = false; discovered.clear(); lastDiscovery.clear(); draft = null; draftRev += 1; pending = null; shown = { projects: [], opportunities: [] }; busy = false; confirming = false; data.reset(); onChange(); },
    /** Chips for the mobile controls. */
    chips(room) {
      if (pending) return [{ c: 'confirm', label: 'CONFIRM' }, { c: 'cancel', label: 'CANCEL' }];
      if (draft) return [{ fill: 'describe ', label: 'DESCRIBE…' }, { fill: 'skills needed ', label: 'SKILLS NEEDED…' }, { c: 'share idea', label: 'PITCH' }, { c: 'create project', label: 'MAKE IT REAL' }];
      if (room === 'workshop') return [{ c: 'projects', label: 'PROJECTS' }, { c: 'opportunities', label: 'OPPORTUNITIES' }, { c: 'collaborate', label: 'COLLABORATE' }, { c: 'new project', label: 'NEW PROJECT' }];
      return [];
    },
    menu() {
      head('THE PNEUMATIC TUBE · Innovation Engine, from right here');
      line([{ cmd: 'projects', label: 'PROJECTS' }, { cmd: 'needs help', label: 'NEEDS HELP' }, { cmd: 'opportunities', label: 'OPPORTUNITIES' }, { cmd: 'skills', label: 'SKILLS' }, { cmd: 'collaborate', label: 'COLLABORATE' }, { cmd: 'new project', label: 'NEW PROJECT' }]);
      quiet('Real projects, people and opportunities from Innovation Engine, for signed-in members. Nothing is sent unless you CONFIRM.');
    },
    /** Returns 'handled' or null (not a Workshop command). */
    command(t, src) {
      const c = parse(t, src, { draft: !!draft, pending: !!pending });
      if (!c) return null;
      const ref = { id: c.id, n: c.n, skill: c.skill };
      const counted = { unclaimed: 'unclaimed', projects: 'projects', helpwanted: 'needs_help', opportunities: 'opportunities', skills: 'skills', collaborate: 'collaborate', new: 'idea_card' }[c.cmd];
      if (counted) onEvent('workshop_action', { action: counted });
      switch (c.cmd) {
        case 'confirm': confirm(); break;
        case 'cancel': pending = null; say('Never mind. Nothing was sent.'); onChange(); break;
        case 'menu': this.menu(); break;
        case 'unclaimed': unclaimed(); break;
        case 'projects': projects(c.skill); break;
        case 'helpwanted': helpWanted(); break;
        case 'project': details(ref); break;
        case 'opportunities': case 'opportunity': opportunities(); break;
        case 'skills': skills(c.skill); break;
        case 'myskills': withBoard((b, at) => say(b.me.skills.length ? `Your Innovation Engine profile lists: ${b.me.skills.join(', ')}.` : 'Your Innovation Engine profile lists no skills yet.', '', at)); break;
        case 'collaborate': collaborate(ref); break;
        case 'join': join(ref); break;
        case 'interest': interest(ref); break;
        case 'new': newProject(c.title); break;
        case 'draft': showDraft(); break;
        case 'describe': if (draft) { edited(); draft.description = c.text.replace(/\s+/g, ' ').trim().slice(0, LIMITS.description); showDraft(); } break;
        case 'title': if (draft) { edited(); draft.title = c.text.replace(/\s+/g, ' ').trim().slice(0, LIMITS.title); showDraft(); } break;
        case 'draftskills': if (draft) { edited(); draft.skills = skillList(c.text); showDraft(); } break;
        case 'share': pitch(); break;
        case 'discard': edited(); draft = null; pending = null; say('You tear up the idea card. (Nothing was sent anywhere.)'); onChange(); break;
        case 'create': create(); break;
        default: return null;
      }
      return 'handled';
    },
  };
}
