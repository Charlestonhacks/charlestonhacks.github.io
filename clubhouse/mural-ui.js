/** Interactive local mural editor. The engine owns the saved canvas and scoring. */
import { MURAL_WIDTH, MURAL_HEIGHT, MURAL_SIZE, MURAL_PALETTE, validMural, sameMural, pixel, setPixel, linePixels } from './mural.js?v=20261220o';
const MAX_UNDO = 40;
const PROMPTS = [
  'Paint a symbol of something you would love to build in Charleston.',
  'Make a tiny tile that represents a skill you could share with another maker.',
  'Add a color or pattern inspired by the harbor.',
  'Leave a visual hint about an idea you hope someone else will pick up.',
  'Make a mark for a memorable moment at a CharlestonHacks event.',
];

/** Pixel-perfect export, at an integer scale, using only the local mural colors. */
export function exportMuralPNG(doc, rows) {
  if (!validMural(rows)) return false;
  const size = 20;
  try {
    const canvas = doc.createElement('canvas');
    canvas.width = MURAL_WIDTH * size; canvas.height = MURAL_HEIGHT * size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    rows.forEach((row, y) => [...row].forEach((ch, x) => {
      ctx.fillStyle = MURAL_PALETTE[ch].hex; ctx.fillRect(x * size, y * size, size, size);
    }));
    const a = doc.createElement('a');
    a.href = canvas.toDataURL('image/png');
    if (!a.href.startsWith('data:image/png')) return false;
    a.download = 'charlestonhacks-mural.png';
    doc.body.appendChild(a);
    try { a.click(); } finally { a.remove(); }
    return true;
  } catch (_) { return false; }
}

export function createMuralStudio({ doc = document, win = window, commit, onChange = () => {} } = {}) {
  const $ = id => doc.getElementById(id);
  const dialog = $('muralStudio');
  if (!dialog || typeof dialog.showModal !== 'function') return { open: () => false, close() {}, isOpen: () => false };
  const board = $('muralBoard'), palette = $('muralPalette'), scroll = $('muralScroll');
  const status = $('muralStatus'), readout = $('muralReadout'), prompt = $('muralPrompt');
  const undoBtn = $('muralUndo'), eraseBtn = $('muralErase'), zoomBtn = $('muralZoom');
  const leftBtn = $('muralPanLeft'), rightBtn = $('muralPanRight');
  const cells = [], brushes = new Map();
  let active = false, opener = null, base = null, draft = null, history = [];
  let brush = '~', erase = false, cursor = 0, pointer = null, last = null, zoom = false, promptIndex = 0;

  // Build 528 accessible grid cells once. Roving tabindex (one Tab stop); arrow
  // keys focus any cell; Enter/Space paint it. The grid is also a pointer surface.
  for (let y = 0; y < MURAL_HEIGHT; y++) {
    const row = doc.createElement('div'); row.className = 'mural-row'; row.setAttribute('role', 'row');
    for (let x = 0; x < MURAL_WIDTH; x++) {
      const i = y * MURAL_WIDTH + x, cell = doc.createElement('div');
      cell.className = 'mural-cell'; cell.setAttribute('role', 'gridcell');
      cell.setAttribute('aria-rowindex', String(y + 1)); cell.setAttribute('aria-colindex', String(x + 1));
      cell.tabIndex = i === 0 ? 0 : -1;
      cell.dataset.cell = String(i);
      cell.addEventListener('focus', () => select(i));
      cells.push(cell); row.appendChild(cell);
    }
    board.appendChild(row);
  }
  for (const [ch, swatch] of Object.entries(MURAL_PALETTE)) {
    const b = doc.createElement('button'); b.type = 'button'; b.className = 'mural-brush'; b.setAttribute('aria-pressed', 'false');
    const color = doc.createElement('span'); color.className = 'mural-swatch ' + swatch.css; color.setAttribute('aria-hidden', 'true');
    b.append(color, doc.createTextNode(swatch.name));
    b.addEventListener('click', () => { brush = ch; erase = false; tools(); read(); });
    brushes.set(ch, b); palette.appendChild(b);
  }
  function rows() { return draft || base; }
  function read() {
    if (!base) return;
    const at = MURAL_PALETTE[pixel(rows(), cursor)].name;
    readout.textContent = `Row ${Math.floor(cursor / MURAL_WIDTH) + 1}, column ${cursor % MURAL_WIDTH + 1} · ${at} · ${erase ? 'Eraser (night sky)' : 'Brush: ' + MURAL_PALETTE[brush].name}`;
  }
  function drawCell(i) {
    const swatch = MURAL_PALETTE[pixel(rows(), i)], cell = cells[i];
    cell.className = 'mural-cell ' + swatch.css;
    cell.setAttribute('aria-label', swatch.name);
  }
  function draw() { for (let i = 0; i < MURAL_SIZE; i++) drawCell(i); read(); }
  function tools() {
    for (const [ch, b] of brushes) b.setAttribute('aria-pressed', String(!erase && brush === ch));
    eraseBtn.setAttribute('aria-pressed', String(erase));
    undoBtn.disabled = !history.length || !!draft;
    zoomBtn.setAttribute('aria-pressed', String(zoom));
    zoomBtn.textContent = zoom ? 'Fit mural' : 'Zoom in';
    board.classList.toggle('mural-zoom', zoom);
    leftBtn.hidden = rightBtn.hidden = !zoom;
  }
  function select(i, focus = false) {
    cells[cursor].tabIndex = -1;
    cells[cursor].removeAttribute('aria-selected');
    cursor = i;
    cells[cursor].tabIndex = 0; cells[cursor].setAttribute('aria-selected', 'true');
    if (focus && doc.activeElement !== cells[cursor]) cells[cursor].focus();
    read();
  }
  function cancelPointer() {
    if (pointer !== null) {
      const id = pointer; pointer = null; last = null;
      try { if (board.hasPointerCapture(id)) board.releasePointerCapture(id); } catch (_) {}
    }
  }
  function update(next, isUndo = false) {
    if (!active || !base || sameMural(base, next)) { draft = null; tools(); return; }
    const before = base.slice();
    let result;
    try { result = commit(before, next.slice(), isUndo); } catch (_) { result = { status: 'unavailable' }; }
    if (!active) return; // account or external adventure changed during commit
    draft = null;
    if (result?.status === 'ok' && validMural(result.rows)) {
      base = result.rows.slice();
      if (!isUndo) { history.push(before); if (history.length > MAX_UNDO) history.shift(); }
      status.textContent = result.saved ? (isUndo ? 'Stroke undone. Saved in this browser.' : 'Saved in this browser.') : 'Kept in this tab; browser storage is unavailable.';
    } else {
      if (validMural(result?.rows)) base = result.rows.slice();
      history = [];
      status.textContent = 'The canvas changed or could not be saved. Your latest mural is shown.';
    }
    draw(); tools(); onChange();
  }
  function stroke(i) {
    if (!draft) draft = base.slice();
    const ch = erase ? '.' : brush;
    for (const n of linePixels(last ?? i, i)) if (setPixel(draft, n, ch)) drawCell(n);
    last = i; select(i); tools();
  }
  function finishStroke() {
    cancelPointer(); last = null;
    if (!draft) return;
    const next = draft; draft = null;
    if (sameMural(base, next)) { status.textContent = 'Already that color. No change made.'; tools(); return; }
    update(next);
  }
  function single(i) {
    if (!active || pointer !== null) return;
    stroke(i); finishStroke(); if (active) select(i, true);
  }
  function at(e) {
    const r = board.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    // Ignore a dragged pointer outside the board rather than painting its edge.
    if (e.clientX < r.left || e.clientX >= r.left + r.width || e.clientY < r.top || e.clientY >= r.top + r.height) return null;
    const x = Math.floor((e.clientX - r.left) / r.width * MURAL_WIDTH), y = Math.floor((e.clientY - r.top) / r.height * MURAL_HEIGHT);
    return y * MURAL_WIDTH + x;
  }
  board.addEventListener('pointerdown', e => {
    if (!active || pointer !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const i = at(e); if (i === null) return;
    e.preventDefault(); select(i, true);
    pointer = e.pointerId; last = null;
    try { board.setPointerCapture(pointer); } catch (_) {}
    stroke(i);
  });
  board.addEventListener('pointermove', e => {
    if (e.pointerId !== pointer) return;
    const i = at(e); if (i !== null) stroke(i); else last = null;
  });
  const release = e => {
    if (e.pointerId !== pointer) return;
    if (e.type === 'pointerup') {
      const i = at(e); if (i !== null) stroke(i);
    }
    finishStroke();
    if (active && e.type === 'pointerup') select(cursor, true);
  };
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) board.addEventListener(name, release);
  board.addEventListener('pointerleave', e => {
    if (e.pointerId === pointer && !board.hasPointerCapture?.(pointer)) finishStroke();
  });
  board.addEventListener('click', e => {
    // Assistive technology activation. Real pointer clicks have already painted.
    if (e.detail !== 0 || e.pointerType || pointer !== null) return;
    const i = Number(e.target?.dataset?.cell);
    if (Number.isInteger(i) && i >= 0 && i < MURAL_SIZE) single(i);
  });
  board.addEventListener('keydown', e => {
    if (!active || pointer !== null) return;
    let i = cursor;
    if (e.key === 'ArrowLeft' && i % MURAL_WIDTH > 0) i--;
    else if (e.key === 'ArrowRight' && i % MURAL_WIDTH < MURAL_WIDTH - 1) i++;
    else if (e.key === 'ArrowUp' && i >= MURAL_WIDTH) i -= MURAL_WIDTH;
    else if (e.key === 'ArrowDown' && i < MURAL_SIZE - MURAL_WIDTH) i += MURAL_WIDTH;
    else if (e.key === 'Home') i = Math.floor(i / MURAL_WIDTH) * MURAL_WIDTH;
    else if (e.key === 'End') i = Math.floor(i / MURAL_WIDTH) * MURAL_WIDTH + MURAL_WIDTH - 1;
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); single(i); return; }
    else if (!e.key.startsWith('Arrow')) return;
    e.preventDefault(); select(i, true);
    if (e.shiftKey) single(i);
  });
  eraseBtn.addEventListener('click', () => { erase = !erase; tools(); read(); });
  undoBtn.addEventListener('click', () => {
    if (!active || draft || !history.length) return;
    update(history.pop(), true);
  });
  zoomBtn.addEventListener('click', () => { zoom = !zoom; tools(); if (!zoom) scroll.scrollLeft = 0; });
  leftBtn.addEventListener('click', () => { scroll.scrollLeft -= Math.max(100, scroll.clientWidth * .75); });
  rightBtn.addEventListener('click', () => { scroll.scrollLeft += Math.max(100, scroll.clientWidth * .75); });
  $('muralNextPrompt').addEventListener('click', () => { promptIndex = (promptIndex + 1) % PROMPTS.length; prompt.textContent = PROMPTS[promptIndex]; });
  $('muralExport').addEventListener('click', () => {
    if (!active) return;
    finishStroke();
    if (active) status.textContent = exportMuralPNG(doc, base) ? 'PNG prepared. Nothing was posted or uploaded.' : 'Could not export a PNG in this browser.';
  });

  function cleanup() {
    if (!active) return;
    cancelPointer(); active = false; base = draft = null; history = [];
    if (opener && doc.contains(opener)) opener.focus();
    opener = null;
  }
  function close({ discard = false } = {}) {
    if (!active) return;
    if (!discard) finishStroke(); // finish before closing; external state changes discard uncommitted pixels
    if (dialog.open) dialog.close();
    cleanup();
  }
  $('muralClose').addEventListener('click', () => close());
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('close', () => { if (!dialog.open) cleanup(); });
  dialog.addEventListener('click', e => { if (e.target === dialog) close(); });
  doc.addEventListener('visibilitychange', () => { if (doc.hidden && active) finishStroke(); });
  win.addEventListener('blur', () => { if (active) finishStroke(); });
  win.addEventListener('pagehide', () => close());

  return {
    open(rows) {
      if (active) return true;
      if (!validMural(rows)) return false;
      opener = doc.activeElement;
      try { dialog.showModal(); } catch (_) { opener = null; return false; }
      active = true; base = rows.slice(); draft = null; history = [];
      brush = '~'; erase = false; zoom = false; promptIndex = 0; scroll.scrollLeft = 0;
      select(0); draw(); tools(); prompt.textContent = PROMPTS[0];
      status.textContent = 'Your mural is local to this adventure. Paint a pixel to begin.';
      $('muralTitle').focus();
      return true;
    },
    close,
    isOpen: () => active,
  };
}
