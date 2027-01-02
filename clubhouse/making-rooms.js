/**
 * clubhouse/making-rooms.js
 * Paint and Make a tune (making.js has the rules): one grid and one or two big buttons. Also draws the
 * pieces that hang in the Lounge, and the newest picture in its frame.
 *
 * Nothing leaves this browser until someone presses Hang or Send. What you're making stays in this tab
 * (sessionStorage), so signing in to hang it doesn't lose it.
 */
import { SIZE, COLORS, STEPS, SOUNDS, blank, isBlank, encode, decode, linkTo, noteFor, pieceIn, pieceAt, ideaFor, createPlayer } from './making.js?v=20261228h';
import { postProblem } from './guestbook.js?v=20261228h';
import { Stale } from './workshop.js?v=20261228h';

const NS = 'http://www.w3.org/2000/svg';
/** What hangs in the frame before anyone has painted. */
const HEART = decode('paint', 'AAAAAAAAAAAAAkgEkAEkkkkgEkkkkgEkkkkgAkkkkAAEkkgAAAkkAAAAEgAAAAAAAAAAAAAA');
const KEEP = 30; // steps of Undo

export function createMaking({ doc = document, win = window, identity, notes, onEvent = () => {}, onHung = () => {}, onSignIn = () => {}, player = createPlayer({ win }) }) {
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
      r.setAttribute('fill', kind === 'paint' ? COLORS[v].hex : SOUNDS[Math.floor(i / wide)].drum ? '#4aa3df' : '#ffb23e'); svg.append(r);
    });
    return svg;
  }
  /**
   * A note that is a picture or a tune, as it hangs in the Lounge: press a picture to add to it, a tune to
   * hear it (and again to stop). null for an ordinary note.
   */
  function hanging(text, by) {
    const p = pieceIn(text);
    if (!p) return null;
    const href = `#${p.kind}=${p.code}`; const art = drawing(p.kind, p.squares, '');
    const box = el('div', { className: 'hanging' });
    if (p.kind === 'paint') { const a = el('a', { className: 'canvas', href }, art); a.setAttribute('aria-label', `Picture by ${by}. Add to it`); box.append(a); } else {
      const b = el('button', { type: 'button', className: 'canvas' }, art, el('span', { className: 'play', textContent: '▶' })); const name = (on) => b.setAttribute('aria-label', `${on ? 'Stop' : 'Play'} the tune by ${by}`); name(false);
      const mark = b.querySelector?.('.play') || null; let on = false;
      b.addEventListener('click', () => {
        if (on) { player.stop(); return; }
        on = player.play(() => p.squares, { rounds: 4, onStep: (at) => { on = at >= 0; if (mark) mark.textContent = on ? '■' : '▶'; name(on); } });
      });
      box.append(b);
    }
    if (p.words) box.append(el('p', { className: 'room-words', textContent: p.words }));
    box.append(el('a', { className: 'add', href, textContent: 'Add to it' }));
    return box;
  }
  /** The same piece, small enough for the row under the frame: a picture to add to, or a tune to hear. null for an ordinary note. */
  function tile(text, by) {
    const box = hanging(text, by);
    return box && box.querySelector('.canvas');
  }
  /** Hangs the newest picture in the Lounge's frame; a small heart waits there until there is one. */
  function frame(newest, news = '') {
    let p = null; const n = newest.find((x) => { p = pieceIn(x.text); return p && p.kind === 'paint'; }); if (!n) p = null;
    const link = $('homeFrame'); const wall = $('homeFrameArt');
    wall.replaceChildren(...[...drawing('paint', p ? p.squares : HEART, '').childNodes]);
    if (p) { link.setAttribute('href', `#paint=${p.code}`); link.setAttribute('aria-label', `The newest picture, by ${n.mine ? 'you' : n.name}. Add to it`); } else { link.setAttribute('href', '#paint'); link.setAttribute('aria-label', 'An empty frame in the Lounge. Paint something for it'); }
    $('homeCaption').textContent = news || (p ? `${n.mine ? 'You' : n.name} painted this.` : '');
    return n || null;
  }

  /** One making room. `id` is the prefix of its elements in index.html. */
  function maker(kind, { wide, label, paint }) {
    const box = $(kind + 'Grid'); const key = 'ch:clubhouse:making:' + kind;
    let squares = blank(kind); let past = []; let busy = false; let era = 0;
    const told = (text, link = null) => { const s = $(kind + 'Status'); s.replaceChildren(); s.hidden = !text; if (text) s.append(text); if (link) s.append(' ', link); };
    const cells = squares.map((_, i) => {
      const b = el('button', { type: 'button', className: 'cell', tabIndex: i ? -1 : 0 });
      b.dataset.i = String(i); return b;
    });
    box.append(...cells);
    function show() {
      cells.forEach((b, i) => { const v = squares[i]; b.dataset.v = String(v); b.setAttribute('aria-label', label(i, v)); });
      const empty = isBlank(squares);
      $(kind + 'Idea').textContent = empty ? `This week: ${ideaFor(kind)}.` : 'Once it\'s up, anyone can see it, without your name.';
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
      if (busy || isBlank(squares) || !identity().state || identity().state === 'checking') return;
      if (['no-profile', 'disabled'].includes(identity().state)) { told('You\'re signed in. To hang it,', el('a', { href: '/clubhouse/innovation-engine.html', textContent: 'finish your profile' })); return; }
      if (!member()) { onSignIn(); return; } // the piece waits here, in this tab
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
      if (r.ok) { onEvent('guestbook_post'); told('It\'s up! Anyone can see it.', see); onHung(kind, r.entry); }
      else if (r.why === 'duplicate') told('This one is already up.', see);
      else if (r.why === 'unknown') told('The connection dropped, so it may or may not be up.', see);
      else if (r.why === 'unreachable') told('The Lounge couldn\'t be reached, so it isn\'t up yet. Try again in a moment.');
      else if (r.why === 'slow_down') told('Give it a few seconds before hanging another.');
      else told(postProblem(r));
    });

    return {
      enter() {
        const sent = pieceAt(win.location.hash);
        if (sent && sent.kind === kind) {
          // Once it's in hand the address is only the room's, so a reload doesn't undo what was added.
          try { win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search + '#' + kind); } catch (_) {}
          if (encode(kind, sent.squares) !== encode(kind, squares)) put(sent.squares, kind === 'paint' ? 'Someone painted this. Add to it, then pass it on.' : 'Someone made this. Press Play, add to it, then pass it on.');
        }
        else if (!busy) told('');
        show();
      },
      forget() { era += 1; busy = false; told(''); show(); },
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

  let room = null;
  // A link to another piece, opened while already in that room.
  win.addEventListener('hashchange', () => { if (pieceAt(win.location.hash)?.kind === room) (room === 'paint' ? paint : tune).enter(); });
  return {
    hanging,
    tile,
    frame,
    enter(next) { player.stop(); room = next; if (next === 'paint') paint.enter(); else if (next === 'tune') tune.enter(); },
    forget() { paint.forget(); tune.forget(); },
  };
}
