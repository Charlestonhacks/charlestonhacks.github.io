/** Rosa's local 44×12 mural: shared palette, validation and drawing helpers. */
export const MURAL_WIDTH = 44;
export const MURAL_HEIGHT = 12;
export const MURAL_SIZE = MURAL_WIDTH * MURAL_HEIGHT;
export const MURAL_SEED = Object.freeze(['.....oo....*..........*...........*.........', '....oo..............#.#.#.....*.............', '....oo.....*.......#.#|#.#.......*..........', '.....oo.......*.....##|##...................', '..................#..||..#....pppp..........', '...*.................||......pppp.yyyy......', '.....................||......p.pp.yyyy.bbbb.', '.....................||....*.pppp.y.yy.bbbb.', '~~~~.~~~~~...........||......p.pp.yyyy.b.bb.', '~~~~~~~~~~~~~~~~~~~~~||~~~~~~pppp.y.yy.bbbb.', '~~~~~~~~~~~~~~~~~~~~~~~~~~~~~pppp.yyyy.bbbb.', '~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~']);
export const MURAL_PALETTE = Object.freeze({
  '.': { name: 'Night sky', hex: '#26304d', css: 'm-sky' },
  o: { name: 'White', hex: '#f4f1e8', css: 'm-moon' },
  '*': { name: 'Gold', hex: '#ffd166', css: 'm-star' },
  '~': { name: 'Teal', hex: '#4fe0c8', css: 'm-teal' },
  '#': { name: 'Leaf', hex: '#3a8d4a', css: 'm-leaf' },
  '|': { name: 'Brown', hex: '#8a5a33', css: 'm-trunk' },
  p: { name: 'Pink', hex: '#ff9ed2', css: 'm-pink' },
  y: { name: 'Yellow', hex: '#ffe09a', css: 'm-yellow' },
  b: { name: 'Blue', hex: '#6fd3ff', css: 'm-blue' },
  g: { name: 'Green', hex: '#8ef0b5', css: 'm-green' },
  r: { name: 'Red', hex: '#ff8a65', css: 'm-red' },
  v: { name: 'Violet', hex: '#b39dff', css: 'm-violet' },
});
const NAMES = Object.freeze({ sky: '.', 'night sky': '.', white: 'o', gold: '*', teal: '~', leaf: '#', brown: '|', pink: 'p', yellow: 'y', blue: 'b', green: 'g', red: 'r', orange: 'r', violet: 'v', purple: 'v' });
export const ink = name => typeof name === 'string' && Object.hasOwn(NAMES, name) ? NAMES[name] : null;
export const validIndex = i => Number.isInteger(i) && i >= 0 && i < MURAL_SIZE;
export const validInk = ch => typeof ch === 'string' && Object.hasOwn(MURAL_PALETTE, ch);
export const validMural = rows => Array.isArray(rows) && rows.length === MURAL_HEIGHT &&
  rows.every(row => typeof row === 'string' && row.length === MURAL_WIDTH && [...row].every(validInk));
export const sameMural = (a, b) => validMural(a) && validMural(b) && a.every((row, i) => row === b[i]);

/** Recover damaged cells/rows without throwing out the rest of a player's art. */
export function normalizeMural(rows) {
  return MURAL_SEED.map((seed, y) => {
    const row = Array.isArray(rows) ? rows[y] : null;
    if (typeof row !== 'string' || row.length !== MURAL_WIDTH) return seed;
    return [...row].map((ch, x) => validInk(ch) ? ch : seed[x]).join('');
  });
}
export function pixel(rows, i) { return rows[Math.floor(i / MURAL_WIDTH)][i % MURAL_WIDTH]; }
export function setPixel(rows, i, ch) {
  if (!validIndex(i) || !validInk(ch)) return false;
  const y = Math.floor(i / MURAL_WIDTH), x = i % MURAL_WIDTH;
  if (rows[y][x] === ch) return false;
  rows[y] = rows[y].slice(0, x) + ch + rows[y].slice(x + 1);
  return true;
}
export function changedPixels(a, b) {
  const changes = [];
  for (let i = 0; i < MURAL_SIZE; i++) if (pixel(a, i) !== pixel(b, i)) changes.push(i);
  return changes;
}
/** Bresenham line between sampled pointer cells, so a quick drag leaves no holes. */
export function linePixels(from, to) {
  if (!validIndex(from) || !validIndex(to)) return [];
  let x = from % MURAL_WIDTH, y = Math.floor(from / MURAL_WIDTH);
  const tx = to % MURAL_WIDTH, ty = Math.floor(to / MURAL_WIDTH);
  const dx = Math.abs(tx - x), dy = -Math.abs(ty - y), sx = x < tx ? 1 : -1, sy = y < ty ? 1 : -1;
  let err = dx + dy;
  const cells = [];
  while (true) {
    cells.push(y * MURAL_WIDTH + x);
    if (x === tx && y === ty) return cells;
    const e = 2 * err;
    if (e >= dy) { err += dy; x += sx; }
    if (e <= dx) { err += dx; y += sy; }
  }
}
