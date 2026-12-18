// Local fixtures: no production data, network, or real browser download.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGame } from '../clubhouse/engine.js';
import { MURAL_WIDTH, MURAL_HEIGHT, MURAL_SIZE, MURAL_SEED, MURAL_PALETTE, normalizeMural, validMural, ink, changedPixels, setPixel, pixel, linePixels, sameMural } from '../clubhouse/mural.js';
import { createMuralStudio, exportMuralPNG } from '../clubhouse/mural-ui.js';

function gameFixture(saved = {}, { random = () => .9, io = {}, write } = {}) {
  const prints = [], writes = [];
  const game = createGame({
    io: { print: item => prints.push(item), ...io },
    store: {
      load: () => ({ v: 1, name: 'Test maker', room: 'sandbox', ...saved }),
      save: state => { writes.push(JSON.parse(JSON.stringify(state))); return write?.(state) || { ok: true }; },
      clear() {},
    },
    real: { identity: () => ({ state: 'visitor' }) }, random, clockHour: () => 12,
  });
  return { game, prints, writes };
}

test('the seed remains a fixed 44×12 grid; migration repairs damaged cells/rows without losing other art', () => {
  assert.equal(MURAL_SIZE, 528); assert.ok(validMural(MURAL_SEED));
  const prior = MURAL_SEED.slice(); setPixel(prior, 0, 'r'); setPixel(prior, 50, 'g');
  prior[2] = 'bad width'; prior[3] = '?' + prior[3].slice(1); prior[4] = 5;
  const repaired = normalizeMural(prior);
  assert.ok(validMural(repaired)); assert.equal(pixel(repaired, 0), 'r'); assert.equal(pixel(repaired, 50), 'g');
  for (const row of [2, 3, 4]) assert.equal(repaired[row], MURAL_SEED[row]);
  const { game } = gameFixture({ mural: prior, paint: 100, pts: { mural: 1 } });
  assert.deepEqual(game.state.mural, repaired);
  assert.equal(game.state.pts.mural, 1, 'an earned award remains earned');
  assert.equal(game.state.paint, 3, 'legacy awarded players remain eligible for the coil');
  assert.equal(ink('constructor'), null); assert.equal(ink('banana'), null);
});

test('valid coordinate commands repaint and show the updated mural; invalid or identical colors do nothing', () => {
  const { game, prints } = gameFixture();
  const original = game.state.mural.slice(), moves = game.state.moves;
  for (const c of ['paint mural constructor', 'paint mural banana', 'paint mural red 13 2', 'paint mural blue 1 45', 'paint mural blue 0 1', 'paint mural sky 1 1']) game.run(c);
  assert.deepEqual(game.state.mural, original); assert.equal(game.state.paint, 0);
  assert.equal(game.state.moves, moves);
  game.run('paint mural red 1 1');
  assert.equal(pixel(game.state.mural, 0), 'r');
  assert.equal(game.state.paint, 1);
  assert.ok(prints.some(item => item.kind === 'mural' && pixel(item.rows, 0) === 'r'));
  game.run('paint mural red 1 1');
  game.run('paint mural teal 1 1');
  game.run('paint mural white 1 1');
  assert.equal(game.state.paint, 1, 'changing the same cell cannot farm the award');
  assert.equal(game.state.pts.mural, undefined);
  game.run('paint mural green 1 2'); game.run('paint mural blue 1 3');
  assert.equal(game.state.paint, 3); assert.ok(game.state.pts.mural); assert.ok(game.state.flags.coil);
  assert.equal(game.state.loc.coil, 'me'); assert.ok(validMural(game.state.mural));
});

test('legacy color-only painting chooses different, previously untouched cells and retains the full adventure reward', () => {
  const { game } = gameFixture({}, { random: () => .01 });
  for (let i = 0; i < 3; i++) game.run('paint mural red');
  assert.equal(game.state.muralTouched.length, 3);
  assert.equal(game.state.pts.mural, 1);
  assert.equal(changedPixels(MURAL_SEED, game.state.mural).length, 3);
});

test('the studio opens only in the Sandbox, and the fallback still prints the current mural', () => {
  const opened = [];
  const h = gameFixture({ room: 'lobby' }, { io: { mural: { open: rows => { opened.push(rows); return true; } } } });
  h.game.run('open mural studio'); assert.deepEqual(opened, []);
  h.game.run('go to sandbox'); h.game.run('examine mural');
  assert.deepEqual(opened, [MURAL_SEED]);
  const fallback = gameFixture();
  fallback.game.run('mural studio');
  assert.ok(fallback.prints.some(i => i.kind === 'mural' && sameMural(i.rows, MURAL_SEED)));
});

test('editor stroke commits once, undo never increments reward/moves, and stale/invalid edits are refused', () => {
  const { game, writes } = gameFixture();
  const initial = game.state.mural.slice(), next = initial.slice();
  for (const i of [0, 1, 2, 3]) setPixel(next, i, 'r');
  const beforeMoves = game.state.moves;
  let outcome = game.editMural(initial, next);
  assert.equal(outcome.status, 'ok'); assert.equal(outcome.saved, true);
  assert.equal(game.state.moves, beforeMoves + 1); assert.equal(game.state.paint, 4);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes.at(-1).mural, next); assert.equal(game.state.pts.mural, 1);
  assert.equal(game.editMural(initial, next).status, 'stale');
  assert.equal(game.editMural(next, ['bad']).status, 'invalid');
  assert.equal(game.editMural(next, next).status, 'unchanged');
  const undo = game.editMural(next, initial, true);
  assert.equal(undo.status, 'ok');
  assert.deepEqual(game.state.mural, initial);
  assert.equal(game.state.paint, 4); assert.equal(game.state.moves, beforeMoves + 1);
  assert.ok(game.state.pts.mural); assert.ok(game.state.flags.coil);
  game.run('go to lobby');
  assert.equal(game.editMural(initial, next).status, 'unavailable');
});

test('the engine returns newer adventure rows on a save conflict rather than claiming a successful edit', () => {
  const newer = MURAL_SEED.slice(); setPixel(newer, 55, 'b');
  const f = gameFixture({}, { write: () => ({ ok: false, newer: { v: 1, name: 'Test maker', room: 'sandbox', mural: newer } }) });
  const next = MURAL_SEED.slice(); setPixel(next, 0, 'r');
  const outcome = f.game.editMural(MURAL_SEED, next);
  assert.equal(outcome.status, 'stale'); assert.equal(outcome.saved, false);
  assert.deepEqual(outcome.rows, newer); assert.deepEqual(f.game.state.mural, newer);
});

test('line interpolation covers horizontal, diagonal and reverse strokes without invalid cells', () => {
  assert.deepEqual(linePixels(0, 4), [0, 1, 2, 3, 4]);
  assert.deepEqual(linePixels(0, 135), [0, 45, 90, 135]);
  assert.deepEqual(linePixels(135, 0), [135, 90, 45, 0]);
  assert.deepEqual(linePixels(-1, 2), []);
  assert.ok(linePixels(0, MURAL_SIZE - 1).every(i => i >= 0 && i < MURAL_SIZE));
});

function uiFixture({ failStorage = false } = {}) {
  const ids = new Map(), commits = [], pixels = [], downloads = [];
  let doc, current = MURAL_SEED.slice(), conflict = false;
  function node(tag = 'div') {
    const events = new Map();
    const n = { tag, attrs: {}, children: [], dataset: {}, textContent: '', tabIndex: -1, disabled: false, hidden: false, className: '', scrollLeft: 0, clientWidth: 320,
      classList: { toggle(cls, flag) { n.zoomed = flag; } },
      setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
      appendChild(child) { this.children.push(child); return child; }, append(...children) { this.children.push(...children); },
      addEventListener(k, fn) { if (!events.has(k)) events.set(k, []); events.get(k).push(fn); },
      fire(k, event = {}) { for (const f of events.get(k) || []) f({ type: k, target: this, preventDefault() {}, ...event }); },
      focus() { if (doc.activeElement !== this) { doc.activeElement = this; this.fire('focus'); } },
      setPointerCapture(i) { this.pointer = i; }, releasePointerCapture() { this.pointer = null; }, hasPointerCapture(i) { return i === this.pointer; },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 440, height: 120 }),
      remove() { this.removed = true; },
      click() { if (tag === 'a') downloads.push({ href: this.href, name: this.download }); else this.fire('click', { detail: 0 }); },
    };
    if (tag === 'canvas') {
      const ctx = { fillStyle: '', fillRect: (x,y,w,h) => pixels.push({ x,y,w,h,color:ctx.fillStyle }) };
      n.getContext = () => ctx; n.toDataURL = () => 'data:image/png;base64,fixture';
    }
    return n;
  }
  doc = node(); const win = node(), opener = node();
  doc.activeElement = opener; doc.contains = () => true; doc.body = node();
  doc.getElementById = k => { if (!ids.has(k)) ids.set(k, node()); return ids.get(k); };
  doc.createElement = node; doc.createTextNode = s => ({ textContent: s });
  const el = doc.getElementById, dialog = el('muralStudio');
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; dialog.fire('close'); };
  const ui = createMuralStudio({ doc, win, commit: (expected, rows, undo) => {
    commits.push({ expected, rows, undo });
    if (conflict || !sameMural(expected, current)) return { status: 'stale', rows: current.slice() };
    current = rows.slice(); return { status:'ok', rows: current.slice(), saved: !failStorage };
  }});
  const board = el('muralBoard');
  const cell = i => board.children[Math.floor(i / MURAL_WIDTH)].children[i % MURAL_WIDTH];
  const pointer = (type, x, y = 0) => board.fire(type, { pointerId: 1, pointerType: 'touch', clientX: x*10+5, clientY: y*10+5 });
  return { doc, win, ui, el, cell, board, pointer, commits, pixels, downloads, opener, rows: () => current.slice(), conflict: rows => { current = rows; conflict = true; } };
}

test('touch drag paints a continuous line, saves once on release, and undo restores the whole stroke', () => {
  const f = uiFixture(); assert.equal(f.ui.open(MURAL_SEED), true);
  f.pointer('pointerdown', 0); f.pointer('pointermove', 3);
  assert.equal(f.commits.length, 0, 'drag preview before release');
  assert.equal(f.cell(2).attrs['aria-label'], 'Teal');
  f.pointer('pointerup', 4);
  assert.equal(f.commits.length, 1);
  assert.deepEqual(changedPixels(MURAL_SEED, f.rows()), [0,1,2,3,4]);
  assert.match(f.el('muralStatus').textContent, /Saved in this browser/);
  f.el('muralUndo').click();
  assert.equal(f.commits.length,2); assert.equal(f.commits[1].undo,true);
  assert.deepEqual(f.rows(), MURAL_SEED); assert.equal(f.el('muralUndo').disabled,true);
  f.ui.close(); assert.equal(f.doc.activeElement,f.opener);
});

test('keyboard color selection, paint, eraser, and zoom work with one roving grid tab stop', () => {
  const f = uiFixture(); f.ui.open(MURAL_SEED);
  f.el('muralPalette').children.find(b => b.children.at(-1).textContent === 'Red').click();
  f.cell(0).focus();
  f.board.fire('keydown', { key:'ArrowRight' });
  assert.equal(f.cell(0).tabIndex,-1); assert.equal(f.cell(1).tabIndex,0);
  f.board.fire('keydown',{key:' '});
  assert.equal(pixel(f.rows(),1),'r');
  f.board.fire('keydown',{key:'ArrowRight',shiftKey:true});
  assert.equal(pixel(f.rows(),2),'r');
  f.el('muralErase').click(); f.board.fire('keydown',{key:'Enter'});
  assert.equal(pixel(f.rows(),2),'.');
  f.el('muralZoom').click(); assert.equal(f.board.zoomed,true);
  assert.equal(f.el('muralPanRight').hidden,false);
  f.el('muralPanRight').click(); assert.ok(f.el('muralScroll').scrollLeft > 0);
  f.el('muralZoom').click(); assert.equal(f.el('muralScroll').scrollLeft,0);
  f.ui.close();
});

test('export renders every pixel with the exact palette and offers a local PNG filename', () => {
  const f = uiFixture(); f.ui.open(MURAL_SEED);
  f.pointer('pointerdown',0); f.pointer('pointerup',0);
  f.el('muralExport').click();
  assert.equal(f.pixels.length,MURAL_SIZE);
  assert.deepEqual(f.pixels[0],{x:0,y:0,w:20,h:20,color:MURAL_PALETTE['~'].hex});
  assert.deepEqual(f.pixels.at(-1),{x:860,y:220,w:20,h:20,color:MURAL_PALETTE['~'].hex});
  assert.equal(f.downloads[0].name,'charlestonhacks-mural.png');
  assert.match(f.downloads[0].href,/^data:image\/png/);
  assert.equal(exportMuralPNG(f.doc,['bad']),false);
  f.ui.close();
});

test('a stale canvas clears undo and shows newer pixels; external close discards an unfinished stroke', () => {
  const f = uiFixture(); f.ui.open(MURAL_SEED);
  f.pointer('pointerdown',0); f.pointer('pointerup',0);
  const newer = MURAL_SEED.slice(); setPixel(newer,1,'b'); f.conflict(newer);
  f.pointer('pointerdown',2); f.pointer('pointerup',2);
  assert.equal(f.cell(1).attrs['aria-label'],'Blue');
  assert.equal(f.el('muralUndo').disabled,true);
  assert.match(f.el('muralStatus').textContent,/canvas changed/);
  f.pointer('pointerdown',3); const n = f.commits.length;
  f.ui.close({discard:true}); assert.equal(f.commits.length,n);
  assert.equal(f.ui.isOpen(),false);
});

test('blocked local storage is disclosed; prompts and export do not claim a community upload', () => {
  const f=uiFixture({failStorage:true});f.ui.open(MURAL_SEED);
  const prompt=f.el('muralPrompt').textContent;
  f.el('muralNextPrompt').click();assert.notEqual(f.el('muralPrompt').textContent,prompt);
  f.pointer('pointerdown',0);f.pointer('pointerup',0);
  assert.match(f.el('muralStatus').textContent,/storage is unavailable/);
  f.el('muralExport').click();assert.match(f.el('muralStatus').textContent,/Nothing was posted or uploaded/);
  f.ui.close();
});

test('the live HTML exposes the local studio, export, accessible grid, and HOST entry', () => {
  const html=readFileSync(new URL('../clubhouse/index.html',import.meta.url),'utf8');
  assert.match(html,/<dialog id="muralStudio"[^>]*aria-labelledby="muralTitle"/);
  assert.match(html,/role="grid" aria-label="Mural painting grid" aria-rowcount="12" aria-colcount="44"/);
  for (const id of ['muralErase','muralUndo','muralZoom','muralExport','muralPalette','muralClose','muralStatus']) assert.ok(html.includes('id="'+id+'"'));
  assert.match(html,/data-go="sandbox" data-thing="mural">Paint with Rosa/);
});
