/**
 * clubhouse/ie-workspace.js
 * The Innovation Engine workspace page of the Member Portal (/clubhouse/innovation-engine.html).
 *
 * The former card portal (/hub.html) showed Innovation Engine inside a card, signed in with the
 * member's CharlestonHacks session. This page keeps that exact handoff and nothing more:
 *  - /assets/js/portal-auth-bridge.js (unchanged) checks the member, answers Innovation Engine's
 *    nonce-bound session request, starts Google/GitHub sign-in through /bbs.html, and signs out;
 *  - this file shows the sign-in gate or the frame, and passes on an event the member chose to
 *    "Follow up in Innovation Engine" (same storage key and message as assets/js/portal.js).
 * The Clubhouse page itself keeps frame-src 'none'; only this page may frame Innovation Engine.
 */

const IE_ORIGIN = 'https://deckerd451.github.io';
const IE_URL = IE_ORIGIN + '/innovation-engine/';
const EVENT_CONTEXT_KEY = 'ch:portal-event-context';
const RETURN_KEY = 'ch:portal-return-to-buildspace';

const $ = (id) => document.getElementById(id);
const frame = $('portal-buildspace-frame');
const gate = $('portal-buildspace-auth-gate');
const status = $('portal-buildspace-auth-status');
const noProfile = $('wsNoProfile');
let ready = false;
let checked = false; // until portal-auth-bridge.js reports, show "checking" rather than a sign-in prompt to members

// Arriving back from sign-in: the return marker has done its job.
try { localStorage.removeItem(RETURN_KEY); } catch (_) {}

export function readEventContext(storage = localStorage, now = Date.now()) {
  try {
    const saved = JSON.parse(storage.getItem(EVENT_CONTEXT_KEY) || 'null');
    if (!saved || !saved.event || typeof saved.event.title !== 'string' || !Number.isFinite(saved.savedAt) || now - saved.savedAt > 24 * 60 * 60 * 1000 || saved.savedAt > now) {
      storage.removeItem(EVENT_CONTEXT_KEY);
      return null;
    }
    return saved.event;
  } catch (_) {
    try { storage.removeItem(EVENT_CONTEXT_KEY); } catch (__) {}
    return null;
  }
}

function sendEventContext() {
  if (!ready || !frame.contentWindow) return;
  const event = readEventContext();
  if (!event) return;
  frame.contentWindow.postMessage({ channel: 'chs-portal-event-v1', type: 'EVENT_CONTEXT', event }, IE_ORIGIN);
  try { localStorage.removeItem(EVENT_CONTEXT_KEY); } catch (_) {}
}

function update() {
  if (!checked) { gate.hidden = true; frame.hidden = true; status.textContent = 'Checking your sign-in…'; status.hidden = false; return; }
  status.textContent = 'Loading your signed-in member workspace…';
  const member = window.__CH_MEMBER_AUTH__ === true;
  const signedIn = !!(window.__CH_SESSION__ && window.__CH_SESSION__.user);
  gate.hidden = member;
  frame.hidden = !member;
  noProfile.hidden = member || !signedIn;
  gate.querySelector('.auth-row').hidden = signedIn;
  if (member && !frame.hasAttribute('src')) frame.src = IE_URL;
  status.hidden = !member || ready;
}

window.addEventListener('message', (event) => {
  if (event.origin !== IE_ORIGIN || event.source !== frame.contentWindow) return;
  if (event.data && event.data.channel === 'chs-portal-event-v1' && event.data.type === 'READY') {
    ready = true;
    status.hidden = true;
    sendEventContext();
  }
});
window.addEventListener('ch:member-auth-changed', () => { checked = true; update(); });
update();
