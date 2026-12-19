/**
 * clubhouse/yarnwall-view.js
 * The Yarn Wall: a corkboard of polaroids joined by yarn. Data and rules live in yarnwall.js.
 *
 * The graph mechanics are Innovation Engine's (assets/js/unified-network/api.js), on the same
 * d3 v7 modules: a force simulation with link, charge, center and collision forces; d3.zoom
 * pan and pinch-zoom on the whole board; node dragging that reheats the simulation; and the
 * same orientation recovery (debounced, re-centre, reset the zoom so drawing and hit targets
 * agree on phones). The look is the Clubhouse's own: cork, pushpins, polaroids, sagging yarn.
 *
 * Text from Innovation Engine is placed with textContent. Real people are never ranked or
 * scored: alphabetical order, one yarn style. The d3 bundle is loaded only when the wall opens.
 *
 * Lifecycle: every opening is its own epoch. Closing, signing out or switching accounts
 * clears the real yarn, the drawn board, the list and the details, and anything still
 * loading for an earlier opening is dropped. Real connections are always fetched fresh on
 * open (never shown from an earlier opening), and re-checked before any action.
 */
import { buildWall, applyFilter, loadReal, sharedProjects, EDGE_KINDS } from './yarnwall.js?v=20261221c';
import { safeHttps } from './real-core.js?v=20261221c';
import { IE_LINKS } from './workshop.js?v=20261221c';

const SVGNS = 'http://www.w3.org/2000/svg';
const CARD = { w: 74, h: 88 };
const hash = (s) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) | 0; return h; };
const tilt = (id) => (id === 'you' ? 0 : ((Math.abs(hash(id)) % 13) - 6)); // a few degrees, stable per pin

export function createYarnWall({
  doc = document,
  win = window,
  getClient, // () => Promise<supabase client>
  identity, // () => real.identity()
  game, // () => { characters: [{id,name}], yarn: S.yarn, room }
  run, // (command) => void, runs a game command
  loadD3 = () => import('./vendor/d3-yarn.js?v=20261221c'),
}) {
  let d3 = null;
  let root = null; let svg = null; let board = null; let sim = null; let zoomer = null;
  let wall = null; let real = null; let realState = 'idle'; // idle | loading | ok | error | visitor
  let filter = 'real', listOnly = false, graphFailed = false, owner = null;
  let selected = null;
  let epoch = 0;
  let lastFocus = null;
  let resizeTimer = null;
  let refitTimer = null;
  const refit = () => { const r = svg.getBoundingClientRect(); if (sim && r.width > 2 && r.height > 2) fit(sim.nodes(), r.width, r.height); };

  const el = (tag, props = {}, ...kids) => { const n = Object.assign(doc.createElement(tag), props); kids.forEach((k) => k != null && n.append(k)); return n; };
  const svgEl = (tag, attrs = {}) => { const n = doc.createElementNS(SVGNS, tag); Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v)); return n; };
  const reduced = () => !!(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function build() {
    root = el('div', { id: 'yarnwall', className: 'yw', hidden: true });
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-labelledby', 'ywTitle');
    const filters = el('div', { className: 'yw-filters' });
    filters.setAttribute('role', 'group'); filters.setAttribute('aria-label', 'Show');
    [['real', 'Collaborators ●'], ['fiction', 'Characters ◇']].forEach(([f, label]) => {
      const b = el('button', { type: 'button', textContent: label }); b.dataset.filter = f; b.setAttribute('aria-pressed', String(f === filter));
      b.addEventListener('click', () => setFilter(f)); filters.append(b);
    });
    const close = el('button', { type: 'button', className: 'yw-close', textContent: '✕' }); close.setAttribute('aria-label', 'Close the Yarn Wall');
    close.addEventListener('click', hide);
    const fit = el('button', { type: 'button', className: 'yw-fit', textContent: 'Recentre' });
    fit.addEventListener('click', () => resetZoom(true));
    const head = el('header', { className: 'yw-head' }, el('h2', { id: 'ywTitle', textContent: 'The Yarn Wall' }), filters, fit, close);
    svg = svgEl('svg', { class: 'yw-board', role: 'img', 'aria-label': 'Corkboard of polaroids joined by yarn' });
    const stage = el('div', { className: 'yw-stage' }, svg, el('p', { className: 'yw-status', id: 'ywStatus' }));
    stage.querySelector('#ywStatus').setAttribute('role', 'status');
    const detail = el('aside', { className: 'yw-detail', id: 'ywDetail', hidden: true });
    detail.setAttribute('aria-live', 'polite');
    const list = el('details', { className: 'yw-list' }, el('summary', { textContent: 'View as a list' }), el('ul', { id: 'ywList' }));
    const legend = el('p', { className: 'yw-legend', id: 'ywLegend' });
    const actions = el('div', { className: 'yw-actions', id: 'ywActions' });
    root.append(head, stage, detail, el('footer', { className: 'yw-foot' }, legend, actions, list));
    // On the document while open, so Escape and the focus trap work wherever focus is.
    doc.addEventListener('keydown', (e) => {
      if (!root || root.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); if (!detail.hidden) select(null, { refocus: true }); else hide(); }
      if (e.key === 'Tab') trap(e);
    });
    doc.body.append(root);
    win.addEventListener('resize', onResize);
    // The board also changes size when the details panel opens (a bottom sheet on phones): keep everyone in view.
    if (win.ResizeObserver) new win.ResizeObserver(() => { if (!root.hidden && sim) { clearTimeout(refitTimer); refitTimer = setTimeout(refit, 80); } }).observe(svg);
    if (win.visualViewport) win.visualViewport.addEventListener('resize', onResize);
  }
  function trap(e) {
    const f = [...root.querySelectorAll('button, a[href], summary, [tabindex="0"]')].filter((n) => !n.closest('[hidden]') && n.getClientRects().length);
    if (!f.length) return;
    const first = f[0]; const last = f[f.length - 1];
    if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  const status = (text) => { const s = root.querySelector('#ywStatus'); s.textContent = text || ''; s.hidden = !text; };

  /* ---- data */
  function compose() {
    const g = game();
    wall = buildWall({ me: real ? real.me : { name: identity().state === 'member' ? identity().name : 'You' }, characters: g.characters, fiction: g.yarn, real });
  }
  const current = (at, userId) => at === epoch && identity().state === 'member' && identity().userId === userId;
  async function loadRealNow() {
    const at = epoch, userId = identity().userId;
    real = null;
    if (identity().state !== 'member') { realState = 'visitor'; render(); return; }
    realState = 'loading'; render();
    try {
      const r = await loadReal(await getClient());
      if (!current(at, userId)) return;
      real = r && r.me.userId === userId ? r : null; realState = real ? 'ok' : 'visitor';
    } catch (_) {
      if (!current(at, userId)) return;
      real = null; realState = 'error';
    }
    render();
    if (selected) select(selected);
  }

  /* ---- drawing; text list works independently of the graph library */
  function render() {
    if (!root || root.hidden) return;
    compose();
    const shown = applyFilter(wall, filter);
    const realCount = wall.edges.filter(e => EDGE_KINDS[e.kind].real).length;
    const fictionCount = wall.edges.filter(e => e.kind === 'fiction').length;
    const textMode = listOnly || !d3 || graphFailed;
    root.classList.toggle('yw-text-mode', textMode);
    svg.style.display = textMode ? 'none' : '';
    root.querySelector('.yw-fit').hidden = textMode;
    root.querySelector('.yw-list').open = textMode || root.querySelector('.yw-list').open;
    status(filter === 'fiction' ? (!fictionCount ? 'No character memories yet. Talk to someone in the game.' : '')
      : realState === 'loading' ? 'Checking your connections and current project teams…'
      : realState === 'error' ? 'Your collaborators could not be checked. Close and reopen to retry.'
      : realState === 'visitor' ? 'Sign in to view your private collaboration map.'
      : realState === 'ok' && real?.projectsOk === false ? 'Accepted connections are shown. Project teammates could not be checked.'
      : realState === 'ok' && !realCount ? 'No accepted connections or current project teammates here yet. Find people, join a project, or help with a community need.'
      : graphFailed ? 'The map could not load. Your list is available below.' : '');
    legend();
    listView(shown);
    if (!shown.nodes.some(n => n.id === selected)) select(null);
    if (!textMode) draw(shown);
  }
  function legend() {
    const l = root.querySelector('#ywLegend');
    const kinds = Object.entries(EDGE_KINDS).filter(([, k]) => k.enabled && k.real === (filter === 'real'));
    l.replaceChildren(...kinds.map(([id, k]) => el('span', { className: 'yw-key yw-' + id, textContent: k.legend })),
      el('span', { className: 'yw-key', textContent: filter === 'real' ? 'Private to you. No scores or rankings.' : 'Fictional memories, not community relationships.' }));
    const actions = root.querySelector('#ywActions');
    const link = (text, url) => el('a', { className: 'door', textContent: text + ' ↗', href: url, target: '_blank', rel: 'noopener noreferrer' }, el('span', { className: 'sr', textContent: ' (opens in a new tab)' }));
    const pegboard = el('button', { type: 'button', textContent: 'Find community needs' });
    pegboard.addEventListener('click', () => { hide(); run('go to workshop'); run('read pegboard'); });
    const signIn = el('button', { type: 'button', textContent: 'Sign in' });
    signIn.addEventListener('click', () => { hide(); run('sign in'); });
    actions.replaceChildren(...(filter === 'real' ? [realState === 'visitor' ? signIn : null, link('People directory', IE_LINKS.people),
      link('Nearify connections', 'https://nearify.org/people/connections/'), pegboard].filter(Boolean) : []));
  }

  function draw({ nodes, edges }) {
    const size = svg.getBoundingClientRect();
    const W = Math.max(320, size.width); const H = Math.max(320, size.height);
    const prev = new Map((sim ? sim.nodes() : []).map((n) => [n.id, n]));
    const ns = nodes.map((n) => { const p = prev.get(n.id); return { ...n, x: p ? p.x : W / 2 + (Math.random() - 0.5) * 300, y: p ? p.y : H / 2 + (Math.random() - 0.5) * 300, vx: 0, vy: 0, fx: n.id === 'you' ? W / 2 : null, fy: n.id === 'you' ? H / 2 : null }; });
    const es = edges.map((e) => ({ ...e }));
    if (sim) sim.stop();
    // Innovation Engine's force set (link, charge, collision), spaced for polaroids. Its centring
    // force is replaced by gentle x/y pulls: "you" is pinned at the centre here, and a centroid
    // force would drag everyone back onto you each tick, piling the polaroids up.
    sim = d3.forceSimulation(ns)
      .force('link', d3.forceLink(es).id((d) => d.id).distance((e) => (EDGE_KINDS[e.kind].real ? 170 : 140)).strength(0.9))
      .force('charge', d3.forceManyBody().strength(-420))
      .force('x', d3.forceX(W / 2).strength(0.03))
      .force('y', d3.forceY(H / 2).strength(0.03))
      .force('collision', d3.forceCollide().radius(58));

    board.replaceChildren();
    const yarn = svgEl('g', { class: 'yw-yarn' }); const pins = svgEl('g', { class: 'yw-pins' });
    board.append(yarn, pins);
    const paths = es.map((e) => {
      const p = svgEl('path', { class: `yw-strand yw-${e.kind}`, 'stroke-width': '2.6' });
      p.appendChild(svgEl('title')).textContent = EDGE_KINDS[e.kind].label;
      yarn.append(p); return p;
    });
    const cards = ns.map((n) => {
      const g = svgEl('g', { class: `yw-node yw-${n.kind}`, tabindex: '0', role: 'button' });
      g.setAttribute('aria-label', n.kind === 'you' ? 'You' : `${n.name}, ${n.kind === 'member' ? (n.connected ? 'real member, accepted connection' : 'real member, project teammate') : 'fictional character'}`);
      const inner = svgEl('g', { transform: `rotate(${tilt(n.id)})` });
      inner.append(svgEl('rect', { class: 'yw-card', x: -CARD.w / 2, y: -CARD.h / 2, width: CARD.w, height: CARD.h, rx: 3 }));
      if (n.photo) {
        const clip = svgEl('clipPath', { id: 'ywc-' + Math.abs(hash(n.id)) });
        clip.append(svgEl('rect', { x: -30, y: -38, width: 60, height: 56, rx: 2 }));
        const img = svgEl('image', { href: n.photo, x: -30, y: -38, width: 60, height: 56, preserveAspectRatio: 'xMidYMid slice', 'clip-path': `url(#ywc-${Math.abs(hash(n.id))})` });
        inner.append(clip, img);
      } else {
        inner.append(svgEl('rect', { class: 'yw-photo', x: -30, y: -38, width: 60, height: 56, rx: 2 }));
        const t = svgEl('text', { class: 'yw-initials', x: 0, y: -4 }); t.textContent = n.kind === 'character' ? n.initials[0] : n.initials; inner.append(t);
      }
      const label = svgEl('text', { class: 'yw-name', x: 0, y: 34 });
      label.textContent = (n.name.length > 11 ? n.name.slice(0, 10) + '…' : n.name) + (n.kind === 'member' ? ' ●' : n.kind === 'character' ? ' ◇' : '');
      inner.append(label, svgEl('circle', { class: 'yw-pin', cx: 0, cy: -CARD.h / 2 + 2, r: 5.5 }));
      g.append(inner);
      g.addEventListener('click', (ev) => { if (ev.defaultPrevented) return; select(n.id); });
      g.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(n.id); } });
      pins.append(g); return g;
    });
    // Dragging reheats the simulation, as in Innovation Engine; "you" stays pinned at the centre.
    const dragger = d3.drag()
      .on('start', (ev, d) => { if (!ev.active) sim.alphaTarget(0.25).restart(); d.fx = d.x; d.fy = d.y; })
      .on('drag', (ev, d) => { d.fx = ev.x; d.fy = ev.y; })
      .on('end', (ev, d) => { if (!ev.active) sim.alphaTarget(0); if (d.id !== 'you') { d.fx = null; d.fy = null; } });
    cards.forEach((c, i) => d3.select(c).datum(ns[i]).call(dragger));
    const sag = (s, t) => { const mx = (s.x + t.x) / 2; const my = (s.y + t.y) / 2; const len = Math.hypot(t.x - s.x, t.y - s.y); return `M${s.x},${s.y - CARD.h / 2 + 2} Q${mx},${my + Math.min(60, len * 0.18)} ${t.x},${t.y - CARD.h / 2 + 2}`; };
    const tick = () => {
      es.forEach((e, i) => paths[i].setAttribute('d', sag(e.source, e.target)));
      ns.forEach((n, i) => cards[i].setAttribute('transform', `translate(${n.x},${n.y})`));
    };
    sim.on('tick', tick);
    sim.on('end', () => fit(ns, W, H));
    if (reduced()) { sim.stop(); for (let i = 0; i < 300; i += 1) sim.tick(); tick(); fit(ns, W, H); }
    if (selected && !ns.some((n) => n.id === selected)) select(null);
    markSelected();
  }

  function listView({ nodes }) {
    const ul = root.querySelector('#ywList');
    ul.replaceChildren(...nodes.filter((n) => n.kind !== 'you').map((n) => {
      const b = el('button', { type: 'button', textContent: `${n.name} ${n.kind === 'member' ? (n.connected ? (n.teammate ? '● connection + teammate' : '● connection') : '● project teammate') : '◇ fictional'}` });
      b.addEventListener('click', () => select(n.id));
      return el('li', {}, b);
    }));
  }

  /* ---- zoom (Innovation Engine's d3.zoom on the whole board, with orientation recovery) */
  function setupZoom() {
    zoomer = d3.zoom().scaleExtent([0.3, 3]).on('zoom', (ev) => board.setAttribute('transform', ev.transform));
    d3.select(svg).call(zoomer).on('dblclick.zoom', null);
  }
  function resetZoom(reheat) {
    if (!zoomer) return;
    d3.select(svg).call(zoomer.transform, d3.zoomIdentity);
    if (reheat && sim) { const r = svg.getBoundingClientRect(); sim.force('x').x(r.width / 2); sim.force('y').y(r.height / 2); const you = sim.nodes().find((n) => n.id === 'you'); if (you) { you.fx = r.width / 2; you.fy = r.height / 2; } sim.alpha(0.4).restart(); }
  }
  /** Zoom so every polaroid is on screen (never closer than 1:1), e.g. on a phone. */
  function fit(ns, W, H) {
    if (!zoomer || !ns.length) return;
    const pad = 60;
    const xs = ns.map((n) => n.x); const ys = ns.map((n) => n.y);
    const x0 = Math.min(...xs) - CARD.w; const x1 = Math.max(...xs) + CARD.w;
    const y0 = Math.min(...ys) - CARD.h; const y1 = Math.max(...ys) + CARD.h;
    const k = Math.max(0.3, Math.min(1, (W - pad) / (x1 - x0), (H - pad) / (y1 - y0)));
    const tx = W / 2 - k * (x0 + x1) / 2; const ty = H / 2 - k * (y0 + y1) / 2;
    d3.select(svg).call(zoomer.transform, d3.zoomIdentity.translate(tx, ty).scale(k));
  }
  function onResize() {
    if (!root || root.hidden) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => resetZoom(true), 150);
  }

  /* ---- selection and actions */
  function markSelected() { root.querySelectorAll('.yw-node').forEach((g) => g.classList.toggle('yw-selected', !!selected && g.__data__ && g.__data__.id === selected)); }
  function select(id, { refocus = false } = {}) {
    const was = selected;
    selected = id;
    markSelected();
    const box = root.querySelector('#ywDetail');
    if (!id) {
      box.hidden = true; box.replaceChildren();
      if (refocus) { const g = [...root.querySelectorAll('.yw-node')].find((n) => n.__data__ && n.__data__.id === was); (g || root.querySelector('.yw-close')).focus({ preventScroll: true }); }
      return;
    }
    const n = wall && wall.nodes.find((x) => x.id === id);
    if (!n || !applyFilter(wall, filter).nodes.some(x => x.id === id)) { selected = null; markSelected(); box.hidden = true; box.replaceChildren(); return; }
    box.hidden = false;
    const close = el('button', { type: 'button', className: 'yw-x', textContent: '✕' }); close.setAttribute('aria-label', 'Close details'); close.addEventListener('click', () => select(null, { refocus: true }));
    const act = (label, fn) => { const b = el('button', { type: 'button', className: 'yw-act', textContent: label }); b.addEventListener('click', fn); return b; };
    if (n.kind === 'you') {
      box.replaceChildren(...[close, el('h3', { textContent: 'You' }), el('p', { textContent: 'Every strand starts here. Only you can see your wall.' })]);
    } else if (n.kind === 'character') {
      const notes = n.notes.length ? `Last: ${n.notes.join(' · ')}.` : '';
      box.replaceChildren(...[close, el('h3', { textContent: `${n.name} ◇` }), el('p', { className: 'yw-tag', textContent: 'A fictional character in the Clubhouse.' }),
        notes ? el('p', { textContent: notes }) : null,
        el('div', { className: 'yw-acts' }, act(`Talk to ${n.name}`, () => { hide(); run(`talk to ${n.name.toLowerCase()}`); }))].filter(Boolean));
    } else {
      const acts = el('div', { className: 'yw-acts' });
      // No Wave here: live presence shows names only, so the wall can't tell which person in a
      // room is this connection. WAVE TO in the room is the member's own call.
      const projectsBox = el('div', { className: 'yw-projects' });
      acts.append(act('View shared projects', () => showProjects(n, projectsBox)));
      const ie = safeHttps(IE_LINKS.people);
      if (ie) { const a = el('a', { className: 'door', href: ie, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open Innovation Engine people directory ↗' }); a.append(el('span', { className: 'sr', textContent: ' (opens in a new tab)' })); acts.append(a); }
      box.replaceChildren(...[close, el('h3', { textContent: `${n.name} ●` }),
        el('p', { className: 'yw-tag', textContent: n.connected ? (n.teammate ? 'Accepted connection and current project teammate.' : 'Mutually accepted Innovation Engine connection.') : 'Current Innovation Engine project teammate (not an accepted connection).' }),
        acts, projectsBox].filter(Boolean));
    }
    (box.querySelector('.yw-act') || close).focus({ preventScroll: true });
  }
  async function showProjects(n, box) {
    const at = epoch, userId = identity().userId;
    box.replaceChildren(el('p', { className: 'dim', textContent: 'Looking…' }));
    try {
      // Re-check first: still your accepted connection, still visible, still you signed in.
      const client = await getClient();
      const fresh = await loadReal(client);
      if (!current(at, userId) || selected !== n.id) return;
      const still = fresh && fresh.me.userId === userId && real && fresh.me.id === real.me.id && fresh.people.find((p) => p.id === n.memberId);
      if (!still && fresh?.projectsOk === false && !n.connected) {
        real = fresh?.me.userId === userId ? fresh : null; realState = real ? 'ok' : 'visitor';
        render(); select(null);
        status('Project teammates could not be rechecked. Try opening the wall again.');
        return;
      }
      if (!still) {
        real = fresh?.me.userId === userId ? fresh : null; realState = real ? 'ok' : 'visitor';
        render(); select(null);
        status('That collaborator isn\'t on your wall any more, so nothing was looked up.');
        return;
      }
      const list = await sharedProjects(client, fresh.me.id, n.memberId);
      if (!current(at, userId) || selected !== n.id) return;
      box.replaceChildren(list.length
        ? el('ul', {}, ...list.map((p) => (() => {
          const li = el('li', { textContent: `${p.title} (${p.status}) ` });
          if (p.status !== 'completed') {
            const open = el('button', { type: 'button', textContent: 'View project' });
            open.addEventListener('click', () => { hide(); run('project ' + p.id); });
            li.append(open);
          }
          return li;
        })()))
        : el('p', { className: 'dim', textContent: `No shared projects are currently visible. Find a community need to work on together.` }));
      if (list.length) {
        const a = el('a', { className: 'door', href: IE_LINKS.projects, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open Innovation Engine projects ↗' });
        box.append(a);
      }
    } catch (_) {
      if (!current(at, userId) || selected !== n.id) return;
      box.replaceChildren(el('p', { className: 'dim', textContent: 'Projects couldn\'t be checked just now.' }));
    }
  }

  function setFilter(f) {
    filter = f; select(null);
    root.querySelectorAll('.yw-filters button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === f)));
    render();
  }

  /* ---- open / close */
  /** Forget everything real and everything drawn. Anything in flight for an earlier opening is dropped. */
  function clearAll() {
    epoch += 1;
    real = null; realState = 'idle'; wall = null; selected = null;
    if (sim) { sim.stop(); sim.on('tick', null).on('end', null); sim = null; }
    if (board) board.replaceChildren();
    if (root) {
      const box = root.querySelector('#ywDetail'); box.hidden = true; box.replaceChildren();
      root.querySelector('#ywList').replaceChildren();
      root.querySelector('#ywLegend').replaceChildren();
      root.querySelector('#ywActions').replaceChildren();
      status('');
    }
  }
  async function show({ listOnly: text = false } = {}) {
    if (!root) build();
    if (!root.hidden) return;
    clearAll();
    filter = 'real'; listOnly = text; graphFailed = false; owner = identity().userId || null;
    root.querySelectorAll('.yw-filters button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filter === filter)));
    root.querySelector('.yw-list').open = text;
    const at = epoch;
    lastFocus = doc.activeElement;
    root.hidden = false;
    doc.body.classList.add('yw-open');
    void loadRealNow();
    root.querySelector('.yw-filters button[aria-pressed="true"]').focus();
    if (!listOnly && !d3) {
      try {
        const mod = await loadD3();
        if (at !== epoch || root.hidden) return;
        if (!d3) { d3 = mod; board = svgEl('g', { class: 'yw-zoom' }); svg.append(board); setupZoom(); }
      } catch (_) { if (at === epoch) graphFailed = true; }
    }
    if (at === epoch && !root.hidden) render();
  }
  function hide() {
    if (!root || root.hidden) return;
    root.hidden = true;
    doc.body.classList.remove('yw-open');
    clearAll(); owner = null;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  return {
    open: show,
    close: hide,
    isOpen: () => !!root && !root.hidden,
    /** Sign-out or account switch: forget the real yarn, close, drop anything in flight. */
    reset() { hide(); clearAll(); owner = null; },
    suspend() {
      if (root && !root.hidden) { clearAll(); realState = 'loading'; render(); }
    },
    identityChanged() {
      if (!root || root.hidden) return;
      const id = identity();
      if (id.state !== 'member' || id.userId !== owner) { hide(); return; }
      clearAll(); void loadRealNow();
    },
    /** The game's fictional yarn changed. */
    refresh() { if (root && !root.hidden) render(); },
  };
}
