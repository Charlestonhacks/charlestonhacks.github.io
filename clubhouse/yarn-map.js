/**
 * clubhouse/yarn-map.js
 * Your people as yarn on a corkboard, for the Your people card: you in the middle, a strand to each person.
 * A picture of the list beside it, which screen readers get (yarnwall.js reads the people), with no ranking: everyone is in
 * the list's alphabetical order and every strand of a kind looks the same.
 */
export const ON_MAP = 24;
export const NAMED = 10; // up to this many, everyone's first name is on the map itself
const NS = 'http://www.w3.org/2000/svg';

/** Where each person goes: one ring of up to ten, then an outer one. */
export function places(count) {
  const n = Math.min(count, ON_MAP); const inner = n <= 10 ? n : Math.min(9, Math.floor(n * 0.4)); const outer = n - inner;
  const ring = (size, rx, ry, turn) => Array.from({ length: size }, (_, i) => { const a = (i / size) * Math.PI * 2 + turn; return { x: 150 + Math.cos(a) * rx, y: 165 + Math.sin(a) * ry }; });
  return [...ring(inner, outer ? 58 : 94, outer ? 66 : 104, n < 3 ? -0.7 : -Math.PI / 2), ...ring(outer, 112, 125, -Math.PI / 2 + 0.16)];
}

export function yarnMap(doc, people, { initials, onPick = () => {} }) {
  const s = (tag, attrs, ...kids) => { const n = doc.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); n.append(...kids); return n; };
  const shown = people.slice(0, ON_MAP); const at = places(people.length); const r = shown.length > 10 ? 13 : 20;
  const svg = s('svg', { viewBox: '0 0 300 330', preserveAspectRatio: 'xMidYMid slice', class: 'yarn-map', role: 'img', 'aria-label': people.length ? `You, joined by yarn to ${people.length} ${people.length === 1 ? 'person' : 'people'}, listed below` : 'You, on an empty corkboard' });
  const face = (x, y, size, label, kind) => s('g', { class: 'pin ' + kind }, s('circle', { cx: x, cy: y, r: size }), s('text', { x, y: y + 6, 'text-anchor': 'middle' }, label));
  shown.forEach((p, i) => { const { x, y } = at[i]; svg.append(s('path', { class: p.connected ? 'yarn' : 'yarn team', d: `M150 165Q${((150 + x) / 2).toFixed(1)} ${((165 + y) / 2 + 16).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}` })); });
  const first = (name) => { const n = name.split(' ')[0]; return n.length > 11 ? n.slice(0, 10) + '…' : n; };
  shown.forEach((p, i) => { const g = face(at[i].x.toFixed(1), Number(at[i].y.toFixed(1)), r, initials(p.name), p.connected ? 'friend' : 'team'); if (people.length <= NAMED) g.append(s('text', { x: at[i].x.toFixed(1), y: (at[i].y + r + 17).toFixed(1), 'text-anchor': 'middle', class: 'name' }, first(p.name))); g.addEventListener('click', () => onPick(i)); svg.append(g); });
  svg.append(face(150, 165, 24, 'You', 'you'));
  return svg;
}
