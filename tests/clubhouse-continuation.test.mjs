import test from 'node:test';
import assert from 'node:assert/strict';
import { saveContinuation, readContinuation, clearContinuation, continuationCommand, CONTINUATION_KEY } from '../clubhouse/continuation.js';

function browser() {
  const values = new Map();
  return { sessionStorage: {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  }, values };
}

test('continuation is tab-local, short-lived and contains only public capability labels', () => {
  const win = browser();
  assert.equal(saveContinuation({ kind: 'collaborate', skills: ['community engagement', 'Mapping'] }, win, 1000), true);
  assert.deepEqual(readContinuation(win, 2000), { kind: 'collaborate', skills: ['community engagement', 'Mapping'] });
  assert.equal(continuationCommand(readContinuation(win, 2000)), 'collaborate community engagement, Mapping');
  assert.ok(win.values.get(CONTINUATION_KEY).includes('community engagement'));
  assert.ok(!win.values.get(CONTINUATION_KEY).includes('userId'));
});

test('continuation expires and rejects unsupported or unsafe payloads', () => {
  const win = browser();
  saveContinuation({ kind: 'collaborate', skills: ['React'] }, win, 1000);
  assert.equal(readContinuation(win, 1000 + 15 * 60 * 1000 + 1), null);
  assert.equal(win.values.has(CONTINUATION_KEY), false);
  assert.equal(saveContinuation({ kind: 'join', projectId: 'secret' }, win, 1000), false);
  assert.equal(saveContinuation({ kind: 'collaborate', skills: ['<script>'] }, win, 1000), true);
  assert.equal(readContinuation(win, 1000), null, 'unsafe skill text is stripped to empty');
});

test('clear and unavailable session storage fail safely', () => {
  const win = browser();
  saveContinuation({ kind: 'collaborate', skills: ['Design'] }, win, 1000);
  clearContinuation(win);
  assert.equal(readContinuation(win, 1000), null);
  const blocked = {};
  assert.equal(saveContinuation({ kind: 'collaborate', skills: ['Design'] }, blocked), false);
  assert.equal(readContinuation(blocked), null);
  clearContinuation(blocked);
});
