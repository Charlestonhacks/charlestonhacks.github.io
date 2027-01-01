// Local fixtures: no production data, network, or real browser download.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGame } from '../clubhouse/engine.js';
import { MURAL_WIDTH, MURAL_HEIGHT, MURAL_SIZE, MURAL_SEED, MURAL_PALETTE, LEGACY_SEED, MURAL_TEMPLATES, PALETTE_GROUPS, STAMPS, migrateTouches, brushCells, stampChanges, fillCells, normalizeMural, validMural, ink, changedPixels, setPixel, pixel, linePixels, sameMural } from '../clubhouse/mural.js';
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

test('64×32 originals are valid and legacy paintings migrate pixel-for-pixel, including damaged rows', () => {
  assert.equal(MURAL_SIZE,2048);assert.ok(validMural(MURAL_SEED));
  assert.deepEqual(normalizeMural(LEGACY_SEED),MURAL_SEED,'pristine legacy defaults get new artwork');
  const prior=LEGACY_SEED.slice();
  prior[0]='r'+prior[0].slice(1);prior[1]=prior[1].slice(0,6)+'g'+prior[1].slice(7);
  prior[2]='bad width';prior[3]='?'+prior[3].slice(1);prior[4]=5;
  const repaired=normalizeMural(prior);
  assert.ok(validMural(repaired));assert.equal(repaired[10][10],'r');assert.equal(repaired[11][16],'g');
  for(const row of [2,3,4])assert.equal(repaired[row+10].slice(10,54),LEGACY_SEED[row]);
  const {game}=gameFixture({mural:prior,paint:100,pts:{mural:1},muralTouched:[0,50]});
  assert.deepEqual(game.state.mural,repaired);assert.equal(game.state.pts.mural,1);
  assert.deepEqual(game.state.muralTouched,[650,720]);assert.equal(game.state.paint,3);
  assert.equal(ink('constructor'),null);assert.equal(ink('banana'),null);
  const damaged=MURAL_SEED.slice();damaged[0]='r'+damaged[0].slice(1);damaged[2]='bad';assert.equal(normalizeMural(damaged)[0][0],'r');
  assert.equal(normalizeMural(damaged)[2],MURAL_SEED[2]);
});

test('valid coordinate commands repaint and show the updated mural; invalid or identical colors do nothing', () => {
  const { game, prints } = gameFixture();
  const original = game.state.mural.slice(), moves = game.state.moves;
  for (const c of ['paint mural constructor', 'paint mural banana', 'paint mural red 33 2', 'paint mural blue 1 65', 'paint mural blue 0 1', 'paint mural midnight 1 1']) game.run(c);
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
  assert.deepEqual(linePixels(0, 195), [0, 65, 130, 195]);
  assert.deepEqual(linePixels(195, 0), [195, 130, 65, 0]);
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
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 320 }),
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
  const edit=()=>el('muralEdit').click();
  return { doc, win, ui, el, cell, board, pointer, edit, commits, pixels, downloads, opener, rows: () => current.slice(), conflict: rows => { current = rows; conflict = true; } };
}

test('touch drag paints a continuous line, saves once on release, and undo restores the whole stroke', () => {
  const f = uiFixture(); assert.equal(f.ui.open(MURAL_SEED), true); f.edit();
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
  const f = uiFixture(); f.ui.open(MURAL_SEED); f.edit();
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
  const f = uiFixture(); f.ui.open(MURAL_SEED); f.edit();
  f.pointer('pointerdown',0); f.pointer('pointerup',0);
  f.el('muralExport').click();
  assert.equal(f.pixels.length,MURAL_SIZE);
  assert.deepEqual(f.pixels[0],{x:0,y:0,w:20,h:20,color:MURAL_PALETTE['~'].hex});
  assert.deepEqual(f.pixels.at(-1),{x:1260,y:620,w:20,h:20,color:MURAL_PALETTE[MURAL_SEED.at(-1).at(-1)].hex});
  assert.equal(f.downloads[0].name,'charlestonhacks-mural.png');
  assert.match(f.downloads[0].href,/^data:image\/png/);
  assert.equal(exportMuralPNG(f.doc,['bad']),false);
  f.ui.close();
});

test('a stale canvas clears undo and shows newer pixels; external close discards an unfinished stroke', () => {
  const f = uiFixture(); f.ui.open(MURAL_SEED); f.edit();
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
  const f=uiFixture({failStorage:true});f.ui.open(MURAL_SEED); f.edit();
  const prompt=f.el('muralPrompt').textContent;
  f.el('muralNextPrompt').click();assert.notEqual(f.el('muralPrompt').textContent,prompt);
  f.pointer('pointerdown',0);f.pointer('pointerup',0);
  assert.match(f.el('muralStatus').textContent,/storage is unavailable/);
  f.el('muralExport').click();assert.match(f.el('muralStatus').textContent,/Nothing was posted or uploaded/);
  f.ui.close();
});

test('the live HTML exposes the local studio, export, accessible grid, and its way in from the Sandbox', () => {
  const html=readFileSync(new URL('../clubhouse/index.html',import.meta.url),'utf8');
  assert.match(html,/<dialog id="muralStudio"[^>]*aria-labelledby="muralTitle"/);
  assert.match(html,/role="grid" aria-label="Mural painting grid" aria-rowcount="32" aria-colcount="64"/);
  for (const id of ['muralErase','muralUndo','muralZoom','muralExport','muralPalette','muralClose','muralStatus']) assert.ok(html.includes('id="'+id+'"'));
  assert.match(html,/data-home-play="mural studio" data-home-room="sandbox"/);
});

test('gallery prevents accidental painting, exposes artwork, and editing restores a single tab stop',()=>{
  const f=uiFixture();f.ui.open(MURAL_SEED);
  assert.equal(f.board.attrs.role,'img');assert.equal(f.el('muralEditor').hidden,true);assert.equal(f.cell(0).tabIndex,-1);
  f.pointer('pointerdown',0);f.pointer('pointerup',0);assert.equal(f.commits.length,0);
  f.edit();assert.equal(f.board.attrs.role,'grid');assert.equal(f.el('muralEditor').hidden,false);assert.equal(f.cell(0).tabIndex,0);
  f.el('muralGrid').click();assert.equal(f.el('muralGrid').attrs['aria-pressed'],'false');
  f.pointer('pointerdown',0);f.pointer('pointerup',0);f.edit();
  assert.equal(f.commits.length,1);assert.equal(f.board.attrs.role,'img');assert.equal(f.cell(0).tabIndex,-1);
  f.ui.close();
});
test('paint tools clip at the edges, fill only contiguous same-color regions and stamps use valid palette colors',()=>{
  assert.equal(brushCells(0,3).length,4);assert.equal(brushCells(65,3).length,9);
  for(const [key,stamp] of Object.entries(STAMPS)){
    assert.ok(stamp.rows.length>0);assert.ok(stamp.rows.every(row=>[...row].every(c=>c===' '||Object.hasOwn(MURAL_PALETTE,c))));
    const clipped=stampChanges(MURAL_SIZE-1,key);assert.ok(clipped.length);assert.ok(clipped.every(([i,c])=>i>=0&&i<MURAL_SIZE&&Object.hasOwn(MURAL_PALETTE,c)));
  }
  const rows=Array.from({length:MURAL_HEIGHT},()=>'.'.repeat(MURAL_WIDTH));setPixel(rows,0,'b');setPixel(rows,1,'b');setPixel(rows,3,'b');
  assert.deepEqual(fillCells(rows,0),[0,1]);
  const f=uiFixture();f.ui.open(MURAL_SEED);f.edit();
  f.el('muralBrushSize').value='3';f.el('muralBrushSize').fire('change');
  f.pointer('pointerdown',0);f.pointer('pointerup',0);assert.equal(changedPixels(MURAL_SEED,f.rows()).length,4);
  f.el('muralTool').value='stamp';f.el('muralTool').fire('change');f.el('muralStamp').value='heart';f.el('muralStamp').fire('change');
  const before=f.rows();f.pointer('pointerdown',10,3);f.pointer('pointermove',45,22);f.pointer('pointerup',45,22);
  assert.ok(changedPixels(before,f.rows()).length>5);assert.ok(changedPixels(before,f.rows()).every(i=>Math.floor(i/MURAL_WIDTH)<8),'stamp placed once, not dragged');
  f.el('muralTool').value='fill';f.el('muralTool').fire('change');
  f.el('muralPaletteChoice').value='neon';f.el('muralPaletteChoice').fire('change');
  assert.ok(PALETTE_GROUPS.neon.length>0);
  f.ui.close();
});
test('starter compositions require explicit confirmation and never count toward adventure rewards, including after reload',()=>{
  assert.equal(new Set(Object.values(MURAL_TEMPLATES).map(t=>t.rows.join(''))).size,3);
  const f=uiFixture();f.ui.open(MURAL_SEED);f.edit();
  f.el('muralTemplate').value='future';f.el('muralTemplate').fire('change');
  f.el('muralApplyTemplate').click();assert.equal(f.el('muralConfirmTemplate').hidden,false);assert.equal(f.commits.length,0);
  f.el('muralConfirmNo').click();assert.equal(f.commits.length,0);
  f.el('muralApplyTemplate').click();f.el('muralConfirmYes').click();
  assert.equal(f.commits.length,1);assert.equal(f.commits[0].undo,true);assert.deepEqual(f.rows(),MURAL_TEMPLATES.future.rows);
  f.el('muralUndo').click();assert.deepEqual(f.rows(),MURAL_SEED);
  const h=gameFixture();
  assert.equal(h.game.editMural(MURAL_SEED,MURAL_TEMPLATES.future.rows,true).status,'ok');
  assert.equal(h.game.state.paint,0);assert.equal(h.game.state.pts.mural,undefined);
  const reload=gameFixture(h.writes.at(-1));assert.equal(reload.game.state.paint,0);assert.deepEqual(reload.game.state.mural,MURAL_TEMPLATES.future.rows);
  f.ui.close();
});

test('fill commits a single bounded region; palette swatches match actual PNG colors',()=>{
  const f=uiFixture();f.ui.open(MURAL_SEED);f.edit();
  f.el('muralTool').value='fill';f.el('muralTool').fire('change');
  f.el('muralPalette').children.find(b=>b.attrs['aria-label']==='Red').click();
  const region=fillCells(MURAL_SEED,0);
  f.pointer('pointerdown',0);f.pointer('pointermove',63,31);f.pointer('pointerup',63,31);
  assert.equal(f.commits.length,1);
  assert.deepEqual(changedPixels(MURAL_SEED,f.rows()),region.slice().sort((a,b)=>a-b));
  f.el('muralUndo').click();assert.deepEqual(f.rows(),MURAL_SEED);
  const css=readFileSync(new URL('../clubhouse/clubhouse.css',import.meta.url),'utf8');
  for(const color of Object.values(MURAL_PALETTE))assert.ok(new RegExp('\\.'+color.css+'\\s*\\{\\s*color:\\s*'+color.hex,'i').test(css),color.name);
  f.ui.close();
});
