#!/usr/bin/env node
// Stamps ONE version on the Clubhouse's whole JavaScript dependency chain, so a release can
// never mix old and new modules (GitHub Pages lets browsers cache files for 10 minutes):
//   clubhouse/index.html          -> app.js?v=V, clubhouse.css?v=V
//   clubhouse/**/*.js             -> every relative import, dynamic import, and the shared
//                                    /assets/js/ modules the Clubhouse loads, all ?v=V
//   clubhouse/moderate/index.html -> moderate.js?v=V, moderate.css?v=V
// Usage: node scripts/clubhouse-version.mjs [VERSION]   (default: today, e.g. 20261215a, next letter)
// .github/workflows/deploy-site.yml runs it on every deploy with a version made from the commit,
// e.g. 20270101d4631c34ab, once Pages is published by GitHub Actions (see CONTRIBUTING.md).
// tests/clubhouse-versioning.test.mjs fails if anything is left unversioned or out of step.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIR = path.join(ROOT, 'clubhouse');
const html = path.join(DIR, 'index.html');
const current = (readFileSync(html, 'utf8').match(/app\.js\?v=([0-9a-z]+)/) || [])[1];
function next() {
  const d = new Date(); const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  if (current && current.startsWith(day)) return day + String.fromCharCode(current.charCodeAt(8) + 1);
  if (current && current.slice(0, 8) > day) return current.slice(0, 8) + String.fromCharCode(current.charCodeAt(8) + 1); // never go backwards
  return day + 'a';
}
const V = process.argv[2] || next();
if (!/^[0-9]{8}[a-z][0-9a-z]*$/.test(V)) throw new Error(`version must look like 20261215a or 20270101d4631c34ab: ${V}`);

const files = [];
(function walk(d) { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) { if (f !== 'vendor' && f !== 'fonts') walk(p); } else if (/\.(js|html)$/.test(f)) files.push(p); } })(DIR);
// Module specifiers: './x.js', '../x.js', '/clubhouse/x.js', '/assets/js/x.js', optionally already ?v=...
const SPEC = /(['"])((?:\.{1,2}\/|\/clubhouse\/|\/assets\/js\/)[^'"?]+\.(?:js|css))(?:\?v=[^'"]*)?\1/g;
let changed = 0;
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const isHtml = f.endsWith('.html');
  const out = isHtml
    ? src.replace(/((?:src|href)=")((?:\/clubhouse\/)[^"?]+\.(?:js|css))(?:\?v=[^"]*)?"/g, (m, a, p) => `${a}${p}?v=${V}"`)
    : src.replace(/(\bfrom\s+|\bimport\s*\(\s*)(['"])((?:\.{1,2}\/|\/clubhouse\/|\/assets\/js\/)[^'"?]+\.js)(?:\?v=[^'"]*)?\2/g, (m, pre, q, p) => `${pre}${q}${p}?v=${V}${q}`);
  if (out !== src) { writeFileSync(f, out); changed += 1; }
}
console.log(`Clubhouse version ${current || '(none)'} -> ${V} (${changed} files)`);
void SPEC;
