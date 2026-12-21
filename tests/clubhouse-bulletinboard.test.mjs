import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const engine = readFileSync(new URL('../clubhouse/engine.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../clubhouse/app.js', import.meta.url), 'utf8');
const view = readFileSync(new URL('../clubhouse/bulletinboard-view.js', import.meta.url), 'utf8');
const archive = readFileSync(new URL('../newsletter-archive.html', import.meta.url), 'utf8');

test('the lobby bulletin board is a newsletter destination, not a second event calendar', () => {
  assert.match(engine, /THE BULLETIN BOARD · CharlestonHacks newsletters/);
  assert.match(engine, /io\.bulletinboard\?\.open/);
  assert.doesNotMatch(engine, /function readEvents\(/);
  assert.doesNotMatch(engine, /bulletin board[^\n]*calendar/i);
  assert.match(app, /createBulletinBoardView/);
});

test('the visual board uses the archive as its source of truth and links each issue', () => {
  assert.match(view, /newsletter-archive\.html/);
  assert.match(view, /article\.issue/);
  assert.match(view, /#issue-/);
  assert.match(view, /bb-paper-feature/);
  assert.match(archive, /id="issue-2026-12-21"/);
  assert.match(archive, /id="issue-2026-12-18"/);
});
