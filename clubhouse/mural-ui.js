/** Interactive local mural editor. The engine owns the saved canvas and scoring. */
import { MURAL_WIDTH, MURAL_HEIGHT, MURAL_SIZE, MURAL_PALETTE, MURAL_TEMPLATES, PALETTE_GROUPS, STAMPS, validMural, sameMural, pixel, setPixel, linePixels, brushCells, stampChanges, fillCells } from './mural.js?v=20261221n';
const MAX_UNDO = 40;
const PROMPTS = [
  'Paint a symbol of something you would love to build in Charleston.',
  'Make a tiny tile that represents a skill you could share with another maker.',
  'Add a color or pattern inspired by the harbor.',
  'Leave a visual hint about an idea you hope someone else will pick up.',
  'Make a mark for a memorable moment at a CharlestonHacks event.',
];

/** Draw exact pixels for the gallery preview, transcript and local PNG. */
export function renderMuralCanvas(canvas,rows,size=1) {
  if(!validMural(rows))return false;
  try {
    canvas.width=MURAL_WIDTH*size;canvas.height=MURAL_HEIGHT*size;
    const ctx=canvas.getContext('2d');if(!ctx)return false;
    rows.forEach((row,y)=>[...row].forEach((ch,x)=>{
      ctx.fillStyle=MURAL_PALETTE[ch].hex;ctx.fillRect(x*size,y*size,size,size);
    }));
    return true;
  } catch (_) {return false;}
}
/** Pixel-perfect export at an integer scale using only the local mural colors. */
export function exportMuralPNG(doc, rows) {
  if (!validMural(rows)) return false;
  try {
    const canvas = doc.createElement('canvas');
    if (!renderMuralCanvas(canvas,rows,20)) return false;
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
  const editBtn=$('muralEdit'), editPanel=$('muralEditor'), galleryPanel=$('muralGallery');
  const modeInput=$('muralTool'), sizeInput=$('muralBrushSize'), stampInput=$('muralStamp'), paletteInput=$('muralPaletteChoice'), gridBtn=$('muralGrid');
  const templateInput=$('muralTemplate'), preview=$('muralTemplatePreview'), applyBtn=$('muralApplyTemplate'), confirmPanel=$('muralConfirmTemplate');
  const templateConfirm=$('muralConfirmYes'), templateCancel=$('muralConfirmNo');
  const stampPreview=$('muralStampPreview');
  const cells = [], brushes = new Map();
  let active = false, opener = null, base = null, draft = null, history = [];
  let brush = '~', erase = false, cursor = 0, pointer = null, last = null, zoom = false, promptIndex = 0;
  let editing=false, tool='brush', brushSize=1, stamp='spark', paletteGroup='coastal', grid=true, pendingTemplate=null;
  let singleApplied=false;
  function selection(input,values){for(const [value,label] of values){const option=doc.createElement('option');option.value=value;option.textContent=label;input.appendChild(option);}}
  selection(templateInput,Object.entries(MURAL_TEMPLATES).map(([k,v])=>[k,v.name]));
  selection(stampInput,Object.entries(STAMPS).map(([k,v])=>[k,v.name]));

  // Build the accessible grid cells once. Roving tabindex (one Tab stop); arrow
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
    b.append(color, doc.createTextNode(swatch.name)); b.setAttribute('aria-label',swatch.name); b.title=swatch.name;
    b.addEventListener('click', () => { if(!editing)return; brush = ch; erase = false; if(tool==='stamp')tool='brush'; tools(); read(); });
    brushes.set(ch, b); palette.appendChild(b);
  }
  function rows() { return draft || base; }
  function read() {
    if (!base) return;
    const at = MURAL_PALETTE[pixel(rows(), cursor)].name;
    readout.textContent = `Row ${Math.floor(cursor / MURAL_WIDTH) + 1}, column ${cursor % MURAL_WIDTH + 1} · ${at} · ${erase ? 'Eraser (night sky)' : tool==='stamp' ? 'Stamp: '+STAMPS[stamp].name : (tool==='fill'?'Fill: ':'Brush: ')+MURAL_PALETTE[brush].name}`;
  }
  function drawCell(i) {
    const swatch = MURAL_PALETTE[pixel(rows(), i)], cell = cells[i];
    cell.className = 'mural-cell ' + swatch.css;
    cell.setAttribute('aria-label', swatch.name);
  }
  function draw() { for (let i = 0; i < MURAL_SIZE; i++) drawCell(i); read(); }
  function tools() {
    for (const [ch,b] of brushes) {
      b.setAttribute('aria-pressed',String(!erase&&tool!=='stamp'&&brush===ch));
      b.hidden=!PALETTE_GROUPS[paletteGroup].includes(ch);
    }
    eraseBtn.setAttribute('aria-pressed',String(erase));
    undoBtn.disabled=!history.length||!!draft;
    zoomBtn.setAttribute('aria-pressed',String(zoom));
    zoomBtn.textContent=zoom?'Fit mural':'Zoom in';
    board.classList.toggle('mural-gallery-view',!editing);
    board.classList.toggle('mural-no-grid',!editing||!grid);
    board.classList.toggle('mural-zoom',editing&&zoom);
    leftBtn.hidden=rightBtn.hidden=!editing||!zoom;
    editBtn.textContent=editing?'View artwork':'Paint mural';
    editBtn.setAttribute('aria-pressed',String(editing));
    editPanel.hidden=!editing; galleryPanel.hidden=editing;
    board.setAttribute('role',editing?'grid':'img');
    board.setAttribute('aria-label',editing?'Mural painting grid':'Your local 64 by 32 pixel artwork');
    if(editing) { board.setAttribute('aria-rowcount',String(MURAL_HEIGHT));board.setAttribute('aria-colcount',String(MURAL_WIDTH));board.setAttribute('aria-describedby','muralInstructions'); }
    else { board.removeAttribute('aria-rowcount');board.removeAttribute('aria-colcount');board.removeAttribute('aria-describedby'); }
    cells[cursor].tabIndex=editing?0:-1;
    if(editing) cells[cursor].setAttribute('aria-selected','true'); else cells[cursor].removeAttribute('aria-selected');
    modeInput.value=tool; sizeInput.value=String(brushSize); stampInput.value=stamp; paletteInput.value=paletteGroup;
    sizeInput.disabled=tool!=='brush';stampInput.disabled=tool!=='stamp';stampPreview.hidden=tool!=='stamp';
    eraseBtn.disabled=tool==='stamp';
    gridBtn.setAttribute('aria-pressed',String(grid));gridBtn.textContent=grid?'Hide grid':'Show grid';
  }
  function showTemplate() {
    const template=MURAL_TEMPLATES[templateInput.value];
    if(!template||!Object.hasOwn(MURAL_TEMPLATES,templateInput.value))return;
    renderMuralCanvas(preview,template.rows);
    preview.setAttribute('aria-label',template.name+' starter artwork');
  }
  function showStamp(){
    try {
      const rows=STAMPS[stamp].rows,w=Math.max(...rows.map(r=>r.length));
      stampPreview.width=w;stampPreview.height=rows.length;
      const c=stampPreview.getContext('2d');if(!c)return;
      rows.forEach((r,y)=>[...r].forEach((ch,x)=>{if(MURAL_PALETTE[ch]){c.fillStyle=MURAL_PALETTE[ch].hex;c.fillRect(x,y,1,1);}}));
    } catch (_) {}
  }
  function cancelTemplate(){pendingTemplate=null;confirmPanel.hidden=true;}
  function setEditing(value){
    if(!active)return;
    finishStroke();if(!active)return;
    editing=value;cancelTemplate();if(editing){showTemplate();showStamp();}
    if(!editing){zoom=false;scroll.scrollLeft=0;}
    tools();
    if(editing)status.textContent='Paint, fill or place a stamp. Each completed action saves locally.';
    else status.textContent='Your artwork stays in this browser.';
    editBtn.focus();
  }
  function select(i, focus = false) {
    cells[cursor].tabIndex = -1;
    cells[cursor].removeAttribute('aria-selected');
    cursor = i;
    cells[cursor].tabIndex = editing ? 0 : -1; if(editing) cells[cursor].setAttribute('aria-selected', 'true');
    if (editing && focus && doc.activeElement !== cells[cursor]) cells[cursor].focus();
    read();
  }
  function cancelPointer() {
    if (pointer !== null) {
      const id = pointer; pointer = null; last = null;
      try { if (board.hasPointerCapture(id)) board.releasePointerCapture(id); } catch (_) {}
    }
  }
  function update(next, isUndo = false, isTemplate = false) {
    if (!active || !base || sameMural(base, next)) { draft = null; tools(); return; }
    const before = base.slice();
    let result;
    try { result = commit(before, next.slice(), isUndo || isTemplate); } catch (_) { result = { status: 'unavailable' }; }
    if (!active) return; // account or external adventure changed during commit
    draft = null;
    if (result?.status === 'ok' && validMural(result.rows)) {
      base = result.rows.slice();
      if (!isUndo) { history.push(before); if (history.length > MAX_UNDO) history.shift(); }
      status.textContent = result.saved ? (isUndo ? 'Change undone. Saved in this browser.' : isTemplate ? 'Starter artwork applied. Undo restores your previous canvas.' : 'Saved in this browser.') : 'Kept in this tab; browser storage is unavailable.';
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
    if(tool==='stamp'||tool==='fill'){
      if(singleApplied)return;
      singleApplied=true;
      const changes=tool==='stamp'?stampChanges(i,stamp):fillCells(draft,i).map(n=>[n,ch]);
      for(const [n,color] of changes)if(setPixel(draft,n,color))drawCell(n);
    }else{
      for(const n of linePixels(last??i,i))for(const cell of brushCells(n,brushSize))if(setPixel(draft,cell,ch))drawCell(cell);
    }
    last=i;select(i);tools();
  }
  function finishStroke() {
    cancelPointer(); last = null; singleApplied=false;
    if (!draft) return;
    const next = draft; draft = null;
    if (sameMural(base, next)) { status.textContent = 'Already that color. No change made.'; tools(); return; }
    update(next);
  }
  function single(i) {
    if (!active || !editing || pointer !== null) return;
    singleApplied=false; stroke(i); finishStroke(); if (active) select(i, true);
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
    if (!active || !editing || pointer !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const i = at(e); if (i === null) return;
    e.preventDefault(); select(i, true);
    pointer = e.pointerId; last = null; singleApplied=false;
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
    if (!active || !editing || pointer !== null) return;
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
    if (e.shiftKey && tool==='brush') single(i);
  });
  editBtn.addEventListener('click',()=>setEditing(!editing));
  modeInput.addEventListener('change',()=>{if(!editing||!['brush','fill','stamp'].includes(modeInput.value))return;finishStroke();tool=modeInput.value;erase=false;tools();read();});
  sizeInput.addEventListener('change',()=>{if(!editing)return;finishStroke();brushSize=sizeInput.value==='3'?3:1;tools();});
  stampInput.addEventListener('change',()=>{if(!editing||!Object.hasOwn(STAMPS,stampInput.value))return;stamp=stampInput.value;tool='stamp';erase=false;showStamp();tools();read();});
  paletteInput.addEventListener('change',()=>{if(!editing||!Object.hasOwn(PALETTE_GROUPS,paletteInput.value))return;paletteGroup=paletteInput.value;if(!PALETTE_GROUPS[paletteGroup].includes(brush))brush=PALETTE_GROUPS[paletteGroup][0];tools();read();});
  gridBtn.addEventListener('click',()=>{if(!editing)return;grid=!grid;tools();});
  templateInput.addEventListener('change',()=>{cancelTemplate();showTemplate();});
  applyBtn.addEventListener('click',()=>{
    if(!active||!editing||!Object.hasOwn(MURAL_TEMPLATES,templateInput.value))return;
    finishStroke();if(!active)return;
    pendingTemplate=templateInput.value;confirmPanel.hidden=false;templateConfirm.focus();
  });
  templateCancel.addEventListener('click',()=>{cancelTemplate();applyBtn.focus();});
  templateConfirm.addEventListener('click',()=>{
    if(!active||!editing||!pendingTemplate)return;
    const next=MURAL_TEMPLATES[pendingTemplate].rows.slice();cancelTemplate();update(next,false,true);if(active)applyBtn.focus();
  });
  eraseBtn.addEventListener('click', () => { if(!editing||tool==='stamp')return;erase = !erase; tools(); read(); });
  undoBtn.addEventListener('click', () => {
    if (!active || !editing || draft || !history.length) return;
    update(history.pop(), true);
  });
  zoomBtn.addEventListener('click', () => { if(!editing)return; zoom = !zoom; tools(); if (!zoom) scroll.scrollLeft = 0; });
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
    cancelPointer(); cancelTemplate(); active = false; base = draft = null; history = [];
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
      editing=false;tool='brush';brushSize=1;stamp='spark';paletteGroup='coastal';grid=true;cancelTemplate();
      templateInput.value='harbor';
      select(0); draw(); tools(); prompt.textContent = PROMPTS[0];
      status.textContent = 'Your mural is local to this adventure. Select Paint mural to make it your own.';
      $('muralTitle').focus();
      return true;
    },
    close,
    isOpen: () => active,
  };
}
