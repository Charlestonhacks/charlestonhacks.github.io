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
import { buildWall, applyFilter, loadReal, sharedProjects, EDGE_KINDS } from './yarnwall.js?v=20261220u';
import { safeHttps } from './real-core.js?v=20261220u';
import { IE_LINKS } from './workshop.js?v=20261220u';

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
  loadD3 = () => import('./vendor/d3-yarn.js?v=20261220u'),
}) {
  let d3 = null;
  let root = null; let svg = null; let board = null; let sim = null; let zoomer = null;
  let wall = null; let real = null; let realState = 'idle'; // idle | loading | ok | error | visitor
  let filter = 'all';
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
    [['all', 'All yarn'], ['real', 'Real ●'], ['fiction', 'Fictional ◇']].forEach(([f, label]) => {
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
    const list = el('details', { className: 'yw-list' }, el('summary', { textContent: 'Everyone on the wall, as a list' }), el('ul', { id: 'ywList' }));
    const legend = el('p', { className: 'yw-legend', id: 'ywLegend' });
    root.append(head, stage, detail, el('footer', { className: 'yw-foot' }, legend, list));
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
  async function loadRealNow() {
    const at = epoch;
    if (identity().state !== 'member') { realState = 'visitor'; real = null; return; }
    realState = 'loading'; render();
    try {
      const r = await loadReal(await getClient());
      if (at !== epoch) return;
      real = r; realState = r ? 'ok' : 'visitor';
    } catch (_) {
      if (at !== epoch) return;
      real = null; realState = 'error';
    }
    render();
    if (selected) select(selected); // details from before the fresh load are redrawn (or closed if they're gone)
  }

  /* ---- drawing */
  function render() {
    if (!root || root.hidden || !d3) return;
    compose();
    const shown = applyFilter(wall, filter);
    const realCount = wall.edges.filter((e) => e.kind === 'connection').length;
    const fictionCount = wall.edges.filter((e) => e.kind === 'fiction').length;
    status(realState === 'loading' ? 'Unspooling your real yarn…'
      : realState === 'error' && filter !== 'fiction' ? 'Your Innovation Engine connections couldn\'t be loaded just now. The fictional yarn is still here.'
        : realState === 'visitor' && filter === 'real' ? 'Sign in to see your real connections. Only you can see your wall.'
          : filter === 'real' && realState === 'ok' && !realCount ? 'No accepted Innovation Engine connections yet. When you and someone both accept a connection there, green yarn appears here.'
            : filter === 'fiction' && !fictionCount ? 'No red yarn yet. Talk to the characters, wave, return what they lost.'
              : shown.nodes.length === 1 ? 'Just you so far. Yarn appears as you meet people, in the game and for real.' : '');
    legend(realCount, fictionCount);
    draw(shown);
    listView(shown);
  }
  function legend(realCount, fictionCount) {
    const l = root.querySelector('#ywLegend');
    const kinds = Object.entries(EDGE_KINDS).filter(([, k]) => k.enabled);
    l.replaceChildren(...kinds.map(([id, k]) => el('span', { className: 'yw-key yw-' + id, textContent: k.legend + (id === 'connection' ? ` (${realState === 'ok' ? realCount : realState === 'loading' ? '…' : '—'})` : ` (${fictionCount})`) })),
      el('span', { className: 'yw-key', textContent: 'Only you can see your wall. Nothing here is scored or ranked.' }));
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
      .force('link', d3.forceLink(es).id((d) => d.id).distance((e) => (e.kind === 'connection' ? 170 : 140)).strength(0.9))
      .force('charge', d3.forceManyBody().strength(-420))
      .force('x', d3.forceX(W / 2).strength(0.03))
      .force('y', d3.forceY(H / 2).strength(0.03))
      .force('collision', d3.forceCollide().radius(58));

    board.replaceChildren();
    const yarn = svgEl('g', { class: 'yw-yarn' }); const pins = svgEl('g', { class: 'yw-pins' });
    board.append(yarn, pins);
    const paths = es.map((e) => {
      const p = svgEl('path', { class: `yw-strand yw-${e.kind}`, 'stroke-width': e.kind === 'fiction' ? String(1.4 + e.w * 0.22) : '2.6' });
      p.appendChild(svgEl('title')).textContent = EDGE_KINDS[e.kind].label;
      yarn.append(p); return p;
    });
    const cards = ns.map((n) => {
      const g = svgEl('g', { class: `yw-node yw-${n.kind}`, tabindex: '0', role: 'button' });
      g.setAttribute('aria-label', n.kind === 'you' ? 'You' : `${n.name}, ${n.kind === 'member' ? 'real member, Innovation Engine connection' : 'fictional character'}`);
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
      const b = el('button', { type: 'button', textContent: `${n.name} ${n.kind === 'member' ? '● real' : '◇ fictional'}` });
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
    if (!n) { selected = null; markSelected(); box.hidden = true; box.replaceChildren(); return; }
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
      const since = n.since ? new Date(n.since).toLocaleDateString(undefined, { year: 'numeric', month: 'short' }) : '';
      const acts = el('div', { className: 'yw-acts' });
      // No Wave here: live presence shows names only, so the wall can't tell which person in a
      // room is this connection. WAVE TO in the room is the member's own call.
      const projectsBox = el('div', { className: 'yw-projects' });
      acts.append(act('Projects together', () => showProjects(n, projectsBox)));
      const ie = safeHttps(IE_LINKS.people);
      if (ie) { const a = el('a', { className: 'door', href: ie, target: '_blank', rel: 'noopener noreferrer', textContent: 'Find them on Innovation Engine ↗' }); a.append(el('span', { className: 'sr', textContent: ' (opens in a new tab)' })); acts.append(a); }
      box.replaceChildren(...[close, el('h3', { textContent: `${n.name} ●` }),
        el('p', { className: 'yw-tag', textContent: `A real member. You're connected on Innovation Engine${since ? ` (since ${since})` : ''}.` }),
        acts, projectsBox].filter(Boolean));
    }
    (box.querySelector('.yw-act') || close).focus({ preventScroll: true });
  }
  async function showProjects(n, box) {
    const at = epoch;
    box.replaceChildren(el('p', { className: 'dim', textContent: 'Looking…' }));
    try {
      // Re-check first: still your accepted connection, still visible, still you signed in.
      const client = await getClient();
      const fresh = await loadReal(client);
      if (at !== epoch) return;
      const still = fresh && real && fresh.me.id === real.me.id && fresh.people.find((p) => p.id === n.memberId);
      if (!still) {
        real = fresh; realState = fresh ? 'ok' : 'visitor';
        render(); select(null);
        status('That connection isn\'t on your wall any more, so nothing was looked up.');
        return;
      }
      const list = await sharedProjects(client, fresh.me.id, n.memberId);
      if (at !== epoch || selected !== n.id) return;
      box.replaceChildren(list.length
        ? el('ul', {}, ...list.map((p) => el('li', { textContent: `${p.title} (${p.status})` })))
        : el('p', { className: 'dim', textContent: `No Innovation Engine projects together yet. The Workshop can help you start one.` }));
    } catch (_) {
      if (at !== epoch) return;
      box.replaceChildren(el('p', { className: 'dim', textContent: 'Projects couldn\'t be checked just now.' }));
    }
  }

  function setFilter(f) {
    filter = f;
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
      status('');
    }
  }
  async function show() {
    if (!root) build();
    if (!root.hidden) return;
    clearAll();
    const at = epoch;
    lastFocus = doc.activeElement;
    root.hidden = false;
    doc.body.classList.add('yw-open');
    status('Fetching the cork and the pushpins…');
    if (!d3) {
      let mod = null;
      try { mod = await loadD3(); } catch (_) { if (at === epoch) status('The Yarn Wall couldn\'t load. Type YARN TEXT in the game for the text version.'); return; }
      if (!d3) { d3 = mod; board = svgEl('g', { class: 'yw-zoom' }); svg.append(board); setupZoom(); }
    }
    if (at !== epoch || root.hidden) return; // closed (or reset) while the d3 bundle loaded
    render();
    loadRealNow();
    root.querySelector('.yw-filters button[aria-pressed="true"]').focus();
  }
  function hide() {
    if (!root || root.hidden) return;
    root.hidden = true;
    doc.body.classList.remove('yw-open');
    clearAll();
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  return {
    open: show,
    close: hide,
    isOpen: () => !!root && !root.hidden,
    /** Sign-out or account switch: forget the real yarn, close, drop anything in flight. */
    reset() { hide(); clearAll(); },
    /** The game's fictional yarn changed. */
    refresh() { if (root && !root.hidden) render(); },
  };
}
