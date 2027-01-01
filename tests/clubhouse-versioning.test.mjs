// One version across the Clubhouse's whole JavaScript dependency chain (scripts/clubhouse-version.mjs).
// GitHub Pages lets browsers cache files for 10 minutes and ignores query strings, so an unversioned
// import can pair a new module with an old cached one. Run: node --test tests/clubhouse-versioning.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, mkdtempSync, cpSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

const ROOT = new URL('..', import.meta.url).pathname;
const DIR = path.join(ROOT, 'clubhouse');
const V = readFileSync(path.join(DIR, 'index.html'), 'utf8').match(/app\.js\?v=([0-9a-z]+)/)[1];
function jsFiles(d = DIR) { return readdirSync(d).flatMap((f) => { const p = path.join(d, f); return statSync(p).isDirectory() ? (f === 'vendor' || f === 'fonts' ? [] : jsFiles(p)) : f.endsWith('.js') ? [p] : []; }); }
const specifiers = (src) => [...src.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*)(['"])((?:\.{1,2}\/|\/|https?:)[^'"\s]+)\1/g)].map((m) => m[2]);

test('the page loads app.js and the stylesheet with the release version', () => {
  assert.match(V, /^[0-9]{8}[a-z][0-9a-z]*$/);
  const html = readFileSync(path.join(DIR, 'index.html'), 'utf8');
  assert.match(html, new RegExp(`/clubhouse/clubhouse\\.css\\?v=${V}"`));
  const mod = readFileSync(path.join(DIR, 'moderate/index.html'), 'utf8');
  assert.match(mod, new RegExp(`moderate\\.js\\?v=${V}"`)); assert.match(mod, new RegExp(`moderate\\.css\\?v=${V}"`));
});

test('every module the Clubhouse imports (static or dynamic, local or shared) carries the same version', () => {
  const bad = [];
  for (const f of jsFiles()) {
    for (const s of specifiers(readFileSync(f, 'utf8'))) {
      if (/^https:\/\//.test(s)) continue; // pinned third-party (esm.sh) is versioned in its own URL
      if (!s.endsWith(`?v=${V}`)) bad.push(`${path.relative(ROOT, f)}: ${s}`);
    }
  }
  assert.deepEqual(bad, [], 'unversioned or out-of-step imports');
});

test('a shared module is always loaded by one URL (one instance per page)', () => {
  const seen = new Map();
  for (const f of jsFiles()) for (const s of specifiers(readFileSync(f, 'utf8'))) {
    if (!s.startsWith('/assets/js/')) continue;
    const base = s.split('?')[0];
    if (seen.has(base)) assert.equal(seen.get(base), s, `${base} imported by two different URLs`); else seen.set(base, s);
  }
  assert.ok(seen.has('/assets/js/supabaseClient.js'));
});

test('the version script stamps everything in one go and is idempotent', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'chv-'));
  cpSync(path.join(DIR), path.join(tmp, 'clubhouse'), { recursive: true });
  cpSync(path.join(ROOT, 'scripts'), path.join(tmp, 'scripts'), { recursive: true });
  execFileSync('node', [path.join(tmp, 'scripts/clubhouse-version.mjs'), '20991231a'], { encoding: 'utf8' });
  const left = jsFiles(path.join(tmp, 'clubhouse')).flatMap((f) => specifiers(readFileSync(f, 'utf8')).filter((s) => !/^https:/.test(s) && !s.endsWith('?v=20991231a')));
  assert.deepEqual(left, []);
  assert.match(readFileSync(path.join(tmp, 'clubhouse/index.html'), 'utf8'), /app\.js\?v=20991231a/);
  const again = execFileSync('node', [path.join(tmp, 'scripts/clubhouse-version.mjs'), '20991231a'], { encoding: 'utf8' });
  assert.match(again, /\(0 files\)/, 'running it twice changes nothing');
  // The deploy workflow stamps a version made from the commit over whatever is committed.
  execFileSync('node', [path.join(tmp, 'scripts/clubhouse-version.mjs'), '20991231d4631c34abc'], { encoding: 'utf8' });
  assert.deepEqual(jsFiles(path.join(tmp, 'clubhouse')).flatMap((f) => specifiers(readFileSync(f, 'utf8')).filter((s) => !/^https:/.test(s) && !s.endsWith('?v=20991231d4631c34abc'))), []);
});
