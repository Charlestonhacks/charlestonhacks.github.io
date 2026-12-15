/**
 * clubhouse/workshop-ui.js
 * The Workshop on the page: PROJECTS, NEEDS HELP, OPPORTUNITIES, SKILLS,
 * COLLABORATE, JOIN, INTERESTED and the NEW PROJECT idea card, with buttons
 * sized for touch. Data and rules live in workshop.js.
 *
 * Everything that came from Innovation Engine (titles, names, skills,
 * descriptions) is placed with textContent, never as markup. Writes happen
 * only after the member confirms (CONFIRM), through Innovation Engine's own
 * tables and rules. The idea card stays in this tab's memory until CREATE.
 */
import { parse, skillList, skillDemand, findCollaborators, checkDraft, overlap, skillKey, createWorkshopData, IE_LINKS, LIMITS } from './workshop.js';
import { safeHttps } from './real-core.js';

const TUBE = [
  'The brass tube hisses and coughs up a canister.',
  'Thwump. A canister drops out of the pneumatic tube.',
  'The tube rattles, sighs, and delivers.',
  'Somewhere in the walls, a canister races toward you. Thunk.',
];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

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
  data = createWorkshopData({ getClient }),
}) {
  let draft = null; // { title, description, skills[] }
  let pending = null; // { kind: 'join'|'interest'|'create', ... }
  let shown = { projects: [], opportunities: [] }; // what the numbers refer to
  let busy = false;

  /* ---- drawing (textContent only) */
  function line(parts, cls = '') {
    const p = doc.createElement('p');
    p.className = ('rich ws ' + cls).trim();
    parts.forEach((x) => {
      if (x == null || x === false) return;
      if (typeof x === 'string') { p.appendChild(doc.createTextNode(x)); return; }
      if (x.cmd) {
        const b = doc.createElement('button'); b.type = 'button'; b.className = 'k'; b.dataset.c = x.cmd; b.textContent = x.label;
        if (x.aria) b.setAttribute('aria-label', x.aria);
        p.appendChild(b); return;
      }
      if (x.href) {
        const href = safeHttps(x.href); if (!href) { p.appendChild(doc.createTextNode(x.label)); return; }
        const a = doc.createElement('a'); a.className = 'door'; a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
        a.textContent = x.label + ' ↗';
        const sr = doc.createElement('span'); sr.className = 'sr'; sr.textContent = ' (opens in a new tab)'; a.appendChild(sr);
        p.appendChild(a); return;
      }
      if (x.strong) { const s = doc.createElement('strong'); s.textContent = x.strong; p.appendChild(s); return; }
      if (x.dim) { const s = doc.createElement('span'); s.className = 'dim'; s.textContent = x.dim; p.appendChild(s); }
    });
    append(p);
    return p;
  }
  const say = (text, cls = '') => line([text], cls);
  const head = (text) => line([text], 'room');
  const quiet = (text) => line([text], 'amb');

  function signedOut() {
    const st = identity().state;
    if (st === 'member') return false;
    if (st === 'checking') { quiet('Still checking your sign-in. Try again in a moment.'); return true; }
    say(st === 'visitor' || st === 'unknown'
      ? 'The tube only opens for signed-in members: Innovation Engine shows its projects, people and opportunities to members.'
      : 'The tube needs an active member profile. You can finish yours on Innovation Engine.');
    line([st === 'visitor' || st === 'unknown' ? { cmd: 'sign in', label: 'SIGN IN' } : null, ' ', { cmd: 'needs', label: 'READ THE PUBLIC PEGBOARD' }, ' ', { href: IE_LINKS.home, label: 'Innovation Engine' }]);
    return true;
  }

  async function withBoard(fn, { force = false } = {}) {
    if (signedOut()) return;
    if (busy) { quiet('(The tube is still busy with your last request.)'); return; }
    busy = true;
    quiet(pick(TUBE));
    try {
      const board = await data.loadBoard(force);
      if (!board) { signedOut() || say('Your member profile couldn\'t be found, so the tube stays shut.'); return; }
      await fn(board);
    } catch (_) {
      say('The canister came back empty: Innovation Engine couldn\'t be reached just now.');
      line([{ cmd: 'projects', label: 'TRY AGAIN' }, ' ', { href: IE_LINKS.projects, label: 'Open Innovation Engine' }]);
    } finally { busy = false; onChange(); }
  }

  /* ---- projects */
  function projectLine(p, i) {
    const tags = [p.yours ? 'yours' : '', p.member && !p.yours ? 'you\'re on the team' : '', p.requested ? 'you asked to join' : '', p.status === 'open' ? 'open' : ''].filter(Boolean);
    const bits = [p.yours ? 'by you' : p.creator ? `by ${p.creator}` : '', `team of ${p.team || 1}`, p.skills.length ? `looking for ${p.skills.join(', ')}` : ''].filter(Boolean).join(' · ');
    line([`#${i + 1} `, { strong: p.title }, tags.length ? ` (${tags.join(', ')})` : '', '\n  ', { dim: bits },
      p.matches && p.matches.length ? `\n  ✓ you bring ${p.matches.join(', ')}` : '', '\n  ',
      { cmd: `project ${i + 1}`, label: 'DETAILS', aria: `Details for ${p.title}` }, ' ',
      p.skills.length ? { cmd: `collaborate ${i + 1}`, label: 'COLLABORATORS', aria: `Possible collaborators for ${p.title}` } : null, ' ',
      !p.yours && !p.member && !p.requested ? { cmd: `join ${i + 1}`, label: 'ASK TO JOIN', aria: `Ask to join ${p.title}` } : null]);
  }
  function listProjects(list, { title, empty }) {
    shown.projects = list.slice(0, LIMITS.list);
    head(title);
    if (!shown.projects.length) { say(empty); line([{ href: IE_LINKS.projects, label: 'All projects on Innovation Engine' }]); return; }
    shown.projects.forEach(projectLine);
    quiet('Real projects from Innovation Engine. Asking to join sends the creator a request; they decide.');
    line([{ cmd: 'needs help', label: 'NEEDS HELP' }, ' ', { cmd: 'skills', label: 'SKILLS' }, ' ', { cmd: 'new project', label: 'NEW PROJECT' }, ' ', { href: IE_LINKS.projects, label: 'All on Innovation Engine' }]);
  }
  const projects = (skill) => withBoard((b) => {
    if (skill) {
      const k = skillKey(skill);
      listProjects(b.projects.filter((p) => p.skills.some((s) => skillKey(s) === k || skillKey(s).includes(k))), { title: `THE PROJECT BOARD · looking for ${skillList([skill])[0] || skill}`, empty: 'No active project lists that skill right now.' });
    } else listProjects(b.projects, { title: 'THE PROJECT BOARD · real projects on Innovation Engine', empty: 'The board is bare: no active projects right now. Be the first: NEW PROJECT.' });
  });
  const helpWanted = () => withBoard((b) => {
    const list = b.projects.filter((p) => p.skills.length && !p.yours && !p.member);
    listProjects(list, { title: 'HELP WANTED · projects asking for skills', empty: 'No project is asking for specific skills right now.' });
    if (!b.me.skills.length) quiet('Add skills to your Innovation Engine profile and the board will put your best matches first.');
  });
  function byNumber(kind, n) {
    const item = shown[kind][n - 1];
    if (!item) say(kind === 'projects' ? `There's no #${n} on the board. Type PROJECTS to pin up the list.` : `There's no #${n} here. Type OPPORTUNITIES to see the list.`);
    return item || null;
  }
  const details = (n) => withBoard(() => {
    const p = byNumber('projects', n); if (!p) return;
    head(p.title);
    if (p.description) say(p.description);
    line([{ dim: [p.creator ? `Started by ${p.creator}` : 'Started by a member', `team of ${p.team || 1}`, p.status].join(' · ') }]);
    if (p.skills.length) line(['Looking for: ', p.skills.join(', '), p.matches.length ? ` (you bring ${p.matches.join(', ')})` : '']);
    line([p.skills.length ? { cmd: `collaborate ${n}`, label: 'COLLABORATORS' } : null, ' ',
      !p.yours && !p.member && !p.requested ? { cmd: `join ${n}`, label: 'ASK TO JOIN' } : { dim: p.yours ? 'You started this one.' : p.member ? 'You\'re on this team.' : 'Your request is with the creator.' }, ' ',
      { href: IE_LINKS.projects, label: 'Open on Innovation Engine' }]);
  });

  /* ---- opportunities */
  const opportunities = () => withBoard((b) => {
    shown.opportunities = b.opportunities.slice(0, LIMITS.list);
    head('OPPORTUNITIES · open on Innovation Engine');
    if (!b.oppsOk) say('The opportunities drawer is stuck: they couldn\'t be loaded just now.');
    else if (!shown.opportunities.length) say('No open opportunities are posted right now.');
    shown.opportunities.forEach((o, i) => {
      const bits = [o.type, o.commitment, o.location, o.deadline ? `apply by ${new Date(o.deadline).toLocaleDateString()}` : ''].filter(Boolean).join(' · ');
      const mine = overlap(o.skills, b.me.skills);
      line([`#${i + 1} `, { strong: o.title }, bits ? ['\n  ', bits].join('') : '', o.summary ? `\n  ${o.summary}` : '',
        o.skills.length ? `\n  Skills: ${o.skills.join(', ')}` : '', mine.length ? `\n  ✓ you bring ${mine.join(', ')}` : '', '\n  ',
        o.interested ? { dim: 'You\'ve shared your interest.' } : { cmd: `interested ${i + 1}`, label: 'I\'M INTERESTED', aria: `Share your interest in ${o.title}` }]);
    });
    const n = needsCount();
    line([n ? { cmd: 'needs', label: `PEGBOARD NEEDS (${n})` } : null, ' ', { href: IE_LINKS.opportunities, label: 'All on Innovation Engine' }]);
    quiet('Sharing interest lets the poster know, through Innovation Engine. Nothing else about you is sent.');
  });

  /* ---- skills */
  const skills = (skill) => withBoard(async (b) => {
    if (!skill) {
      const demand = skillDemand(b.projects, b.opportunities).slice(0, 12);
      head('THE SKILL RACK · what projects and opportunities are asking for');
      if (!demand.length) { say('Nobody has listed skills they need right now.'); return; }
      const have = new Set(b.me.skills.map(skillKey));
      const p = line([]);
      demand.forEach((d) => {
        const btn = doc.createElement('button'); btn.type = 'button'; btn.className = 'k'; btn.dataset.c = `skills ${d.name}`;
        btn.textContent = `${have.has(skillKey(d.name)) ? '✓ ' : ''}${d.name} ×${d.count}`;
        p.append(btn, doc.createTextNode(' '));
      });
      quiet(b.me.skills.length ? `✓ marks skills on your profile (${b.me.skills.join(', ')}).` : 'Your Innovation Engine profile lists no skills yet. Adding some lets the board match you.');
      return;
    }
    const k = skillKey(skill); const name = skillList([skill])[0] || skill;
    const ps = b.projects.filter((p) => p.skills.some((s) => skillKey(s) === k));
    const os = b.opportunities.filter((o) => o.skills.some((s) => skillKey(s) === k));
    head(`SKILL · ${name}`);
    say(`${ps.length} active project${ps.length === 1 ? '' : 's'} and ${os.length} opportunit${os.length === 1 ? 'y' : 'ies'} ask for it.`);
    let count = null;
    try { const people = await data.loadPeople(); count = people ? people.filter((p) => p.skills.some((s) => skillKey(s) === k)).length : null; } catch (_) { /* optional */ }
    if (count !== null) say(`${count} visible member${count === 1 ? '' : 's'} list${count === 1 ? 's' : ''} it on their profile.`);
    line([ps.length ? { cmd: `projects ${name}`, label: 'THOSE PROJECTS' } : null, ' ', count ? { cmd: `collaborate ${name}`, label: 'WHO HAS IT' } : null, ' ', { cmd: 'skills', label: 'ALL SKILLS' }]);
  });

  /* ---- collaborators */
  const collaborate = ({ n, skill }) => withBoard(async (b) => {
    let wanted = []; let label = ''; let exclude = new Set();
    if (n) { const p = byNumber('projects', n); if (!p) return; wanted = p.skills; label = p.title; exclude = new Set(p.teamIds || []); }
    else if (skill) { wanted = skillList(skill.split(/,| and /)); label = wanted.join(', '); }
    else if (draft && draft.skills.length) { wanted = draft.skills; label = `your idea card (${draft.title || 'untitled'})`; }
    if (!wanted.length) {
      head('COLLABORATE');
      say('Who are you looking for? Pick a project from the board, name a skill, or start an idea card with the skills it needs.');
      line([{ cmd: 'projects', label: 'PROJECTS' }, ' ', { cmd: 'skills', label: 'SKILLS' }, ' ', { cmd: 'new project', label: 'NEW PROJECT' }]);
      here(); return;
    }
    let people = null;
    try { people = await data.loadPeople(); } catch (_) { people = null; }
    head(`COLLABORATORS · ${label}`);
    if (!people) { say('The member directory couldn\'t be reached just now.'); return; }
    const found = findCollaborators(people, wanted, { exclude });
    if (!found.length) say(`Nobody visible lists ${wanted.join(', ')} yet. Opening the project on Innovation Engine is how new people find it.`);
    found.forEach((f) => line(['• ', { strong: f.name }, ` · ${f.matches.join(', ')}`]));
    if (found.length) quiet('Members who chose to be visible on Innovation Engine, matched by the skills on their profiles. Reach out there: connecting and messaging keep their own consent rules.');
    line([{ href: IE_LINKS.people, label: 'People on Innovation Engine' }]);
    here();
  });
  function here() {
    const s = presence() && presence().snapshot();
    const names = s && s.available && s.status === 'visible' ? (s.people || []).filter((p) => !p.you).map((p) => p.name) : [];
    if (names.length) line([`Real members in this room right now: ${names.join(', ')}. `, social() && social().canTalk && social().canTalk() ? { cmd: 'share idea', label: draft ? 'PITCH YOUR IDEA CARD' : 'SAY…' } : null].filter(Boolean));
  }

  /* ---- writes: always CONFIRM first */
  function ask(kind, item, text) {
    pending = { kind, item };
    say(text);
    line([{ cmd: 'confirm', label: 'CONFIRM' }, ' ', { cmd: 'cancel', label: 'CANCEL' }]);
    onChange();
  }
  const join = (n) => withBoard(() => {
    const p = byNumber('projects', n); if (!p) return;
    if (p.yours || p.member) { say(p.yours ? 'That one\'s yours already.' : 'You\'re already on that team.'); return; }
    if (p.requested) { say('Your request is already with the creator.'); return; }
    ask('join', p, `Ask to join “${p.title}”? Innovation Engine notifies ${p.creator || 'the creator'}, who decides who joins. Your name and profile are what they'll see.`);
  });
  const interest = (n) => withBoard(() => {
    const o = byNumber('opportunities', n); if (!o) return;
    if (o.interested) { say('You\'ve already shared your interest in that one.'); return; }
    ask('interest', o, `Share your interest in “${o.title}”? The poster sees it on Innovation Engine, with your member profile.`);
  });
  async function confirm() {
    const p = pending; pending = null; onChange();
    if (!p) { say('Nothing is waiting to be confirmed.'); return; }
    if (signedOut()) return;
    quiet('The canister shoots off up the tube…');
    try {
      if (p.kind === 'join') {
        const r = await data.askToJoin(p.item);
        if (r.ok) { say(`Sent. ${p.item.creator || 'The creator'} will see your request on Innovation Engine. Want to say hi first? Their project page has the details.`); line([{ href: IE_LINKS.projects, label: 'Open Innovation Engine' }]); }
        else say(r.why === 'signin' ? 'Sign in first, then try again.' : `Innovation Engine said no: ${r.message || 'the request wasn\'t accepted'}.`);
      } else if (p.kind === 'interest') {
        const r = await data.expressInterest(p.item);
        say(r.ok ? 'Done. The poster can see your interest on Innovation Engine.' : r.why === 'signin' ? 'Sign in first, then try again.' : `Innovation Engine said no: ${r.message || 'it wasn\'t accepted'}.`);
      } else if (p.kind === 'create') {
        const r = await data.createProject(p.item);
        if (r.ok) {
          const title = draft ? draft.title : r.project.title;
          draft = null;
          head('★ IT\'S REAL ★');
          say(`“${title}” is now a project on Innovation Engine, with you as its creator. It's on the board for every member to find.`);
          line([{ cmd: 'collaborate', label: 'FIND COLLABORATORS' }, ' ', { cmd: 'projects', label: 'SEE THE BOARD' }, ' ', { href: IE_LINKS.projects, label: 'Manage it on Innovation Engine' }]);
          quiet('Teams, requests and changes are managed on Innovation Engine.');
        } else if (r.why === 'title' || r.why === 'description') showDraft();
        else say(r.why === 'signin' ? 'Sign in first, then try again.' : `Innovation Engine said no: ${r.message || 'the project wasn\'t created'}. Your idea card is still here.`);
      }
    } catch (_) {
      say('The tube jammed: Innovation Engine couldn\'t be reached. Nothing was sent. Try again in a moment.');
    }
    onChange();
  }

  /* ---- the idea card (memory only, until CREATE) */
  function showDraft() {
    if (!draft) { say('No idea card on the bench. Type NEW PROJECT to start one.'); return; }
    const c = checkDraft(draft);
    head('IDEA CARD · not yet a project');
    line(['Title: ', draft.title ? { strong: draft.title } : { dim: '(none yet: TITLE …)' }]);
    line(['What it is: ', draft.description ? draft.description : { dim: '(DESCRIBE what you want to build, at least a sentence)' }]);
    line(['Looking for: ', draft.skills.length ? draft.skills.join(', ') : { dim: '(optional: SKILLS NEEDED design, React, …)' }]);
    line([{ cmd: 'share idea', label: 'PITCH TO THE ROOM' }, ' ', draft.skills.length ? { cmd: 'collaborate', label: 'FIND COLLABORATORS' } : null, ' ',
      c.ok ? { cmd: 'create project', label: 'MAKE IT REAL' } : null, ' ', { cmd: 'discard draft', label: 'DISCARD' }]);
    quiet(c.ok ? 'MAKE IT REAL creates it on Innovation Engine (you\'ll confirm first). Until then the card lives only in this tab.' : 'The card lives only in this tab until you make it real.');
  }
  function newProject(title) {
    if (signedOut()) return;
    const t = (title || '').trim() || lastIdea() || '';
    if (draft && !title) { say('You already have an idea card on the bench.'); showDraft(); return; }
    draft = { title: t.replace(/\s+/g, ' ').slice(0, LIMITS.title), description: '', skills: [] };
    say(pick(['You clear a space on the workbench and pin up a fresh index card.', 'A blank index card slides out of the Spark Machine, as if it knew.', 'You grab a marker that mostly works and a fresh card.']));
    showDraft(); onChange();
  }
  function pitch() {
    const s = social();
    const text = draft ? `💡 Idea: ${draft.title || 'untitled'}${draft.description ? ' — ' + draft.description : ''}${draft.skills.length ? ` (looking for ${draft.skills.join(', ')})` : ''}` : '';
    if (!draft) { say('There\'s no idea card to pitch. NEW PROJECT starts one; SAY works for anything else.'); return; }
    if (!s || !s.canTalk || !s.canTalk()) {
      say('Pitching reaches real members in this room while you\'re visible and talk is on. Nobody\'s here to hear it right now, so the card stays on your bench.');
      return;
    }
    s.command('say', 'say ' + text.slice(0, 280));
    quiet('Pitched to the room. Build on it together with SAY, then MAKE IT REAL when it\'s ready. Whoever makes it real is the creator; add teammates on Innovation Engine.');
  }

  return {
    hasDraft: () => !!draft,
    isPending: () => !!pending,
    reset() { draft = null; pending = null; shown = { projects: [], opportunities: [] }; data.reset(); onChange(); },
    /** Chips for the mobile controls. */
    chips(room) {
      if (pending) return [{ c: 'confirm', label: 'CONFIRM' }, { c: 'cancel', label: 'CANCEL' }];
      if (draft) return [{ fill: 'describe ', label: 'DESCRIBE…' }, { fill: 'skills needed ', label: 'SKILLS NEEDED…' }, { c: 'share idea', label: 'PITCH' }, { c: 'create project', label: 'MAKE IT REAL' }];
      if (room === 'workshop') return [{ c: 'projects', label: 'PROJECTS' }, { c: 'opportunities', label: 'OPPORTUNITIES' }, { c: 'collaborate', label: 'COLLABORATE' }, { c: 'new project', label: 'NEW PROJECT' }];
      return [];
    },
    menu() {
      head('THE PNEUMATIC TUBE · Innovation Engine, from right here');
      line([{ cmd: 'projects', label: 'PROJECTS' }, ' ', { cmd: 'needs help', label: 'NEEDS HELP' }, ' ', { cmd: 'opportunities', label: 'OPPORTUNITIES' }, ' ', { cmd: 'skills', label: 'SKILLS' }, ' ', { cmd: 'collaborate', label: 'COLLABORATE' }, ' ', { cmd: 'new project', label: 'NEW PROJECT' }]);
      quiet('Real projects, people and opportunities from Innovation Engine, for signed-in members. Nothing is sent unless you CONFIRM.');
    },
    /** Returns 'handled' or null (not a Workshop command). */
    command(t, src) {
      const c = parse(t, src, { draft: !!draft, pending: !!pending });
      if (!c) return null;
      switch (c.cmd) {
        case 'confirm': confirm(); break;
        case 'cancel': pending = null; say('Never mind. Nothing was sent.'); onChange(); break;
        case 'menu': this.menu(); break;
        case 'projects': projects(c.skill); break;
        case 'helpwanted': helpWanted(); break;
        case 'project': details(c.n); break;
        case 'opportunities': opportunities(); break;
        case 'opportunity': opportunities(); break;
        case 'skills': skills(c.skill); break;
        case 'myskills': withBoard((b) => say(b.me.skills.length ? `Your Innovation Engine profile lists: ${b.me.skills.join(', ')}.` : 'Your Innovation Engine profile lists no skills yet.')); break;
        case 'collaborate': collaborate(c); break;
        case 'join': join(c.n); break;
        case 'interest': interest(c.n); break;
        case 'new': newProject(c.title); break;
        case 'draft': showDraft(); break;
        case 'describe': if (draft) { draft.description = c.text.replace(/\s+/g, ' ').trim().slice(0, LIMITS.description); showDraft(); } break;
        case 'title': if (draft) { draft.title = c.text.replace(/\s+/g, ' ').trim().slice(0, LIMITS.title); showDraft(); } break;
        case 'draftskills': if (draft) { draft.skills = skillList(c.text); showDraft(); } break;
        case 'share': pitch(); break;
        case 'discard': draft = null; pending = null; say('You tear up the idea card. (Nothing was sent anywhere.)'); onChange(); break;
        case 'create': {
          if (signedOut()) break;
          if (!draft) { say('There\'s no idea card yet. NEW PROJECT starts one.'); break; }
          const ck = checkDraft(draft);
          if (!ck.ok) { say(ck.why === 'title' ? 'The card needs a title first: TITLE your project name.' : 'The card needs a description first: DESCRIBE what you want to build.'); showDraft(); break; }
          ask('create', { ...draft }, `Create “${ck.payload.title}” on Innovation Engine, with you as its creator? Every signed-in member will be able to see it and ask to join. Innovation Engine also opens its usual discussion channel for it.`);
          break;
        }
        default: return null;
      }
      return 'handled';
    },
  };
}
