/**
 * clubhouse/making-rooms.js
 * Paint and Make a tune (making.js has the rules): one grid, one or two big buttons, and what other
 * members made, ready to be added to. Also draws a piece wherever a Lounge note has one.
 *
 * Nothing leaves this browser until someone presses Hang or Send. What you're making stays in this tab
 * (sessionStorage), so signing in to hang it doesn't lose it.
 */
import { SIZE, COLORS, STEPS, SOUNDS, blank, isBlank, encode, decode, linkTo, noteFor, pieceIn, pieceAt, ideaFor, createPlayer, createStation } from './making.js?v=20261228h';
import { postProblem } from './guestbook.js?v=20261228h';
import { Stale } from './workshop.js?v=20261228h';

const NS = 'http://www.w3.org/2000/svg';
const WALL = 6; // other people's pieces shown in a room
const KEEP = 30; // steps of Undo
const ON_AIR = 24; // tunes in a lap of the radio
const PAGES = 4; // and how many pages of notes to look through for them

export function createMaking({ doc = document, win = window, identity, notes, onEvent = () => {}, player = createPlayer({ win }) }) {
  const $ = (id) => doc.getElementById(id);
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(doc.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };
  const member = () => identity().state === 'member';

  /** A finished picture, or a tune's squares, as a small drawing. */
  function drawing(kind, squares, label) {
    const wide = kind === 'paint' ? SIZE : STEPS; const svg = doc.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${wide} ${wide}`); svg.setAttribute('shape-rendering', 'crispEdges'); svg.setAttribute('class', 'piece ' + kind); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label);
    squares.forEach((v, i) => {
      if (!v) return;
      const r = doc.createElementNS(NS, 'rect');
      r.setAttribute('x', i % wide); r.setAttribute('y', Math.floor(i / wide)); r.setAttribute('width', 1); r.setAttribute('height', 1);
      r.setAttribute('fill', kind === 'paint' ? COLORS[v].hex : SOUNDS[Math.floor(i / wide)].drum ? '#ff8a65' : '#ffd166'); svg.append(r);
    });
    return svg;
  }
  /** Plays a tune that is hanging somewhere, once through the band's four bars. */
  function listen(squares) {
    const b = el('button', { type: 'button', className: 'room-second', textContent: 'Play' });
    b.addEventListener('click', () => {
      if (b.textContent === 'Stop') { player.stop(); return; }
      if (player.play(() => squares, { rounds: 4, onStep: (s) => { b.textContent = s < 0 ? 'Play' : 'Stop'; } })) b.textContent = 'Stop';
    });
    return b;
  }
  /** What the Lounge shows for a note: the piece, and a way to add to it. null for an ordinary note. */
  function hung(text, by) {
    const p = pieceIn(text);
    if (!p) return null;
    const box = el('div', { className: 'hung' }, drawing(p.kind, p.squares, p.kind === 'paint' ? `A picture by ${by}` : `A tune by ${by}`));
    if (p.words) box.append(el('p', { className: 'room-words', textContent: p.words }));
    const add = el('a', { className: 'room-second', href: `#${p.kind}=${p.code}`, textContent: 'Add to it' });
    box.append(el('div', { className: 'room-pair' }, p.kind === 'tune' ? listen(p.squares) : null, add));
    return box;
  }

  /** One making room. `id` is the prefix of its elements in index.html. */
  function maker(kind, { wide, label, paint }) {
    const box = $(kind + 'Grid'); const key = 'ch:clubhouse:making:' + kind;
    let squares = blank(kind); let past = []; let busy = false; let era = 0; let asked = 0;
    const told = (text, link = null) => { const s = $(kind + 'Status'); s.replaceChildren(); s.hidden = !text; if (text) s.append(text); if (link) s.append(' ', link); };
    const cells = squares.map((_, i) => {
      const b = el('button', { type: 'button', className: 'cell', tabIndex: i ? -1 : 0 });
      b.dataset.i = String(i); return b;
    });
    box.append(...cells);
    function show() {
      cells.forEach((b, i) => { const v = squares[i]; b.dataset.v = String(v); b.setAttribute('aria-label', label(i, v)); });
      const empty = isBlank(squares);
      if (empty && kind === 'tune' && player.playing()) player.stop(); // nothing left to hear
      for (const id of ['Hang', 'Send', 'Clear', 'Play']) if ($(kind + id)) $(kind + id).disabled = empty || (busy && id === 'Hang');
      $(kind + 'Undo').disabled = !past.length;
      try { if (empty) win.sessionStorage.removeItem(key); else win.sessionStorage.setItem(key, encode(kind, squares)); } catch (_) { /* it lasts as long as this page */ }
    }
    const keep = () => { past.push(squares.slice()); if (past.length > KEEP) past.shift(); };
    const put = (next, text = '') => { keep(); squares = next.slice(); show(); told(text); };
    try { const saved = decode(kind, win.sessionStorage.getItem(key)); if (saved) squares = saved; } catch (_) { /* start empty */ }

    /* A finger, a mouse or the keys: each press is one step of Undo, however many squares it crosses. */
    let brush = null; let pressed = false; let touched = false; let kept = false;
    const cellAt = (e) => { const b = doc.elementFromPoint(e.clientX, e.clientY)?.closest?.('.cell'); return b && box.contains(b) ? Number(b.dataset.i) : -1; };
    function mark(i) { squares[i] = brush; if (kind === 'tune' && brush && !player.playing()) player.touch(Math.floor(i / wide)); show(); }
    function begin(i) { brush = paint(squares[i]); told(''); kept = false; cross(i); }
    function cross(i) { if (squares[i] === brush) return; if (!kept) { keep(); kept = true; } mark(i); }
    box.addEventListener('pointerdown', (e) => { if (e.button) return; const i = cellAt(e); if (i < 0) return; e.preventDefault(); pressed = true; touched = true; try { box.setPointerCapture(e.pointerId); } catch (_) {} begin(i); });
    box.addEventListener('pointermove', (e) => { if (!pressed) return; const i = cellAt(e); if (i >= 0) cross(i); });
    for (const end of ['pointerup', 'pointercancel']) box.addEventListener(end, () => { pressed = false; win.setTimeout(() => { touched = false; }, 60); });
    // Enter, Space, screen readers and voice control all press a square with a plain click. One that follows a finger or mouse is already done.
    box.addEventListener('click', (e) => { const i = cells.indexOf(e.target); if (i >= 0 && (!e.detail || !touched)) begin(i); });
    box.addEventListener('keydown', (e) => {
      const i = cells.indexOf(e.target); if (i < 0) return;
      const to = { ArrowLeft: i % wide ? i - 1 : i, ArrowRight: i % wide < wide - 1 ? i + 1 : i, ArrowUp: i - wide, ArrowDown: i + wide }[e.key];
      if (to === undefined) return;
      e.preventDefault(); if (!cells[to] || to === i) return;
      cells[i].tabIndex = -1; cells[to].tabIndex = 0; cells[to].focus();
    });

    $(kind + 'Undo').addEventListener('click', () => { if (past.length) { squares = past.pop(); show(); told(''); } });
    $(kind + 'Clear').addEventListener('click', () => put(blank(kind)));
    $(kind + 'Send').addEventListener('click', async () => {
      const url = linkTo(kind, squares);
      try {
        if (win.navigator.share) { await win.navigator.share({ title: kind === 'paint' ? 'I painted this in the Clubhouse' : 'I made this tune in the Clubhouse', url }); return; }
        await win.navigator.clipboard.writeText(url); told('Link copied. Whoever opens it can add to it.');
      } catch (e) { if (e?.name !== 'AbortError') told('This browser wouldn\'t share it. Try again, or hang it in the Lounge.'); }
    });
    $(kind + 'Hang').addEventListener('click', async () => {
      if (busy || isBlank(squares) || !member()) return;
      const note = noteFor(kind, squares); // the piece as it is now, whatever happens to the grid meanwhile
      const at = era; busy = true; show(); told('Hanging it up…');
      let r;
      try {
        const who = await notes.me();
        r = who && who.userId === identity().userId ? await notes.post(note, who) : { ok: false, why: 'signin' };
      } catch (e) { r = { ok: false, why: e instanceof Stale ? 'account' : 'unknown' }; }
      if (at !== era) return;
      busy = false; show();
      const see = el('a', { href: '#lounge', textContent: 'See it in the Lounge' });
      if (r.ok) { onEvent('guestbook_post'); told('It\'s up! Every member can see it.', see); wall(); }
      else if (r.why === 'duplicate') told('This one is already up.', see);
      else if (r.why === 'unknown') told('The connection dropped, so it may or may not be up.', see);
      else if (r.why === 'unreachable') told('The Lounge couldn\'t be reached, so it isn\'t up yet. Try again in a moment.');
      else if (r.why === 'slow_down') told('Give it a few seconds before hanging another.');
      else told(postProblem(r));
    });

    /** What other members hung lately: press one to start from it. */
    async function wall() {
      // Read again on every visit, like the Lounge: new pieces appear, and ones a moderator removed go.
      if (!member()) return;
      const at = era; const turn = (asked += 1);
      try {
        const page = await notes.latest();
        if (at !== era || turn !== asked || !page) return;
        const seen = new Set(); const pieces = [];
        for (const n of [...page.entries].reverse()) {
          const p = pieceIn(n.text);
          if (p && p.kind === kind && !seen.has(p.code)) { seen.add(p.code); pieces.push({ ...p, by: n.mine ? 'you' : n.name }); }
        }
        $(kind + 'Wall').replaceChildren(...pieces.slice(0, WALL).map((p) => {
          const b = el('button', { type: 'button', className: 'hanging' }, drawing(kind, p.squares, ''), el('span', { textContent: p.by }));
          b.setAttribute('aria-label', `Start from ${p.by === 'you' ? 'yours' : `the one by ${p.by}`}`);
          b.addEventListener('click', () => { put(p.squares, p.by === 'you' ? 'Here it is again.' : `This one is by ${p.by}. Add something, then hang yours.`); box.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); });
          return b;
        }));
        $(kind + 'Others').hidden = !pieces.length;
      } catch (_) { /* the room works without it */ }
    }
    return {
      enter() {
        $(kind + 'Idea').textContent = `This week: ${ideaFor(kind)}.`;
        const sent = pieceAt(win.location.hash);
        if (sent && sent.kind === kind) {
          // Once it's in hand the address is only the room's, so a reload doesn't undo what was added.
          try { win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search + '#' + kind); } catch (_) {}
          if (encode(kind, sent.squares) !== encode(kind, squares)) put(sent.squares, kind === 'paint' ? 'Someone painted this. Add to it, then pass it on.' : 'Someone made this. Press Play, add to it, then pass it on.');
        }
        show(); wall();
      },
      wall,
      forget() { era += 1; busy = false; $(kind + 'Wall').replaceChildren(); $(kind + 'Others').hidden = true; told(''); show(); },
      squares: () => squares,
    };
  }

  let color = 3;
  const paint = maker('paint', {
    wide: SIZE, paint: (now) => (now === color ? 0 : color),
    label: (i, v) => `Row ${Math.floor(i / SIZE) + 1}, column ${i % SIZE + 1}: ${v ? COLORS[v].name : 'empty'}`,
  });
  const tune = maker('tune', {
    wide: STEPS, paint: (now) => (now ? 0 : 1),
    label: (i, v) => `${SOUNDS[Math.floor(i / STEPS)].name}, step ${i % STEPS + 1}: ${v ? 'on' : 'off'}`,
  });
  const pots = COLORS.map((c, i) => {
    const b = el('button', { type: 'button', className: 'pot' }); b.dataset.v = String(i); b.setAttribute('aria-label', i ? c.name : 'rub out');
    b.addEventListener('click', () => { color = i; pick(); }); return b;
  });
  const pick = () => pots.forEach((b, i) => b.setAttribute('aria-pressed', String(i === color)));
  $('paintPots').append(...pots); pick();

  $('tunePlay').addEventListener('click', () => {
    if (player.playing()) { player.stop(); return; }
    const cells = [...$('tuneGrid').children];
    const ok = player.play(tune.squares, { onStep: (s) => {
      cells.forEach((b, i) => b.classList.toggle('now', i % STEPS === s));
      $('tunePlay').textContent = s < 0 ? 'Play' : 'Stop';
    } });
    if (ok) $('tunePlay').textContent = 'Stop'; else { $('tuneStatus').hidden = false; $('tuneStatus').textContent = 'This browser can\'t play sound here.'; }
  });
  // A tune can be left on in the background: it goes on when the page is out of sight, if the browser allows it.
  doc.addEventListener('visibilitychange', () => { if (!doc.hidden) player.wake(); });

  /* ---- Clubhouse Radio: every member's tune, back to back, while you do something else here */
  let room = null; let onAir = false; let tunes = []; let lap = 0; let station = null;
  async function gather() {
    if (!member()) return;
    const at = (lap += 1); const found = new Map();
    try {
      let page = await notes.latest();
      for (let i = 1; page; i += 1) {
        for (const n of [...page.entries].reverse()) { const p = pieceIn(n.text); if (p?.kind === 'tune' && !found.has(p.code)) found.set(p.code, { squares: p.squares, by: n.mine ? 'you' : n.name }); }
        if (!page.more || !page.entries.length || found.size >= ON_AIR || i >= PAGES || at !== lap) break;
        page = await notes.older(page.entries[0]);
      }
      if (at !== lap || !page) return;
      tunes = [...found.values()].slice(0, ON_AIR); if (!tunes.length && onAir) player.stop(); dial();
    } catch (_) { /* what was found before still plays */ }
  }
  function dial(song = null) {
    $('radioPlay').hidden = !tunes.length; $('radioMake').hidden = !!tunes.length;
    $('radioPlay').textContent = onAir ? 'Stop' : 'Play Clubhouse Radio';
    const by = song && `Now: a tune by ${song.by}`;
    if (by || !onAir) $('radioNow').textContent = by || (tunes.length ? `${tunes.length === 1 ? 'One tune' : `${tunes.length} tunes`} by members, back to back` : 'No tunes yet. Yours could open the station.');
    if (by) $('radioBarNow').textContent = by;
    $('radioBar').hidden = !onAir || room === 'lounge';
  }
  $('radioPlay').addEventListener('click', () => {
    if (onAir) { player.stop(); return; }
    if (!tunes.length) return;
    let heard = null;
    station = createStation(() => { const now = tunes; if (onAir) gather(); return now; });
    const ok = player.play((step) => station.at(step).squares, { title: 'Clubhouse Radio', onStep: (column, step) => {
      if (column < 0) { onAir = false; dial(); return; }
      const song = station.was(step); if (song && song !== heard) { heard = song; dial(song); }
    } });
    if (ok) { onAir = true; dial(); } else $('radioNow').textContent = 'This browser can\'t play sound here.';
  });
  $('radioBarStop').addEventListener('click', () => player.stop());

  // A link to another piece, opened while already in that room.
  win.addEventListener('hashchange', () => { if (pieceAt(win.location.hash)?.kind === room) (room === 'paint' ? paint : tune).enter(); });
  return {
    hung,
    enter(next) {
      // The radio goes on from room to room; games and the tune maker have sound of their own.
      if (!onAir || next === 'tune' || next === 'play') player.stop();
      room = next; dial(); if (next === 'lounge') gather();
      if (next === 'paint') paint.enter(); else if (next === 'tune') tune.enter();
    },
    /** Who is here changed: show their wall, or none. */
    identityChanged() { if (room === 'lounge') gather(); if (room === 'paint') paint.wall(); else if (room === 'tune') tune.wall(); },
    forget() { lap += 1; if (onAir) player.stop(); tunes = []; dial(); paint.forget(); tune.forget(); },
  };
}
