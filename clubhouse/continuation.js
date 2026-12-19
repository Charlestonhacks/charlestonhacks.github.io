/** A short-lived, tab-local continuation for a public capability search. No account data. */
export const CONTINUATION_KEY = 'ch:clubhouse:continuation:v1';
const MAX_AGE_MS = 15 * 60 * 1000;

function normalize(value) {
  if (!value || value.kind !== 'collaborate' || !Array.isArray(value.skills)) return null;
  const seen = new Set();
  const skills = [];
  for (const raw of value.skills) {
    if (typeof raw !== 'string') continue;
    const skill = raw.replace(/\s+/g, ' ').trim();
    if (!/^[\p{L}\p{N} +#./&-]{1,40}$/u.test(skill)) continue;
    const key = skill.toLocaleLowerCase();
    if (!skill || seen.has(key)) continue;
    seen.add(key); skills.push(skill);
    if (skills.length === 5) break;
  }
  return skills.length ? { kind: 'collaborate', skills } : null;
}

function getStorage(win) {
  try { return win && win.sessionStorage ? win.sessionStorage : null; } catch (_) { return null; }
}

export function saveContinuation(value, win = window, now = Date.now()) {
  const clean = normalize(value);
  const storage = getStorage(win);
  if (!clean || !storage) return false;
  try { storage.setItem(CONTINUATION_KEY, JSON.stringify({ version: 1, savedAt: now, ...clean })); return true; }
  catch (_) { return false; }
}

export function readContinuation(win = window, now = Date.now()) {
  const storage = getStorage(win);
  if (!storage) return null;
  try {
    const raw = storage.getItem(CONTINUATION_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    const age = now - Number(saved.savedAt);
    const clean = saved.version === 1 && Number.isFinite(saved.savedAt) && age >= -60_000 && age <= MAX_AGE_MS
      ? normalize(saved) : null;
    if (!clean) storage.removeItem(CONTINUATION_KEY);
    return clean;
  } catch (_) { return null; }
}

export function clearContinuation(win = window) {
  const storage = getStorage(win);
  try { storage && storage.removeItem(CONTINUATION_KEY); } catch (_) { /* unavailable storage */ }
}

export function continuationCommand(value) {
  const clean = normalize(value);
  return clean ? 'collaborate ' + clean.skills.join(', ') : null;
}
