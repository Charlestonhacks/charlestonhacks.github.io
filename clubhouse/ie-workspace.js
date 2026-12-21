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

import { nearifyHandoff, eventHandoffFragment, rememberWorkspaceEvent, takeWorkspaceEvent } from './real-core.js?v=20261221m';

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

// Preserve the originating public event when returning through the visible
// back link. This stays in the wrapper URL (not the iframe, account or
// IE event-context message). A normal workspace visit has no event fragment.
const directEvent = nearifyHandoff(window.location.hash);
let oauthEvent = null;
try {
  oauthEvent = takeWorkspaceEvent(window.sessionStorage, localStorage.getItem(RETURN_KEY));
  localStorage.removeItem(RETURN_KEY);
} catch (_) {}
const returnEvent = directEvent || oauthEvent;
const returnFragment = eventHandoffFragment(returnEvent);
if (returnFragment) {
  document.querySelector('.ws-back').href = '/clubhouse/' + returnFragment;
  if (!directEvent) {
    try {
      const url = new URL(window.location.href);
      url.hash = returnFragment;
      window.history.replaceState(window.history.state, '', url.href);
    } catch (_) {}
  }
}
// Capture only an explicit existing sign-in button press, before the bridge
// performs its unchanged allowlisted OAuth redirect.
gate.addEventListener('click', e => {
  if (!e.target.closest('[data-portal-provider]')) return;
  try { rememberWorkspaceEvent(window.sessionStorage, returnEvent); } catch (_) {}
}, true);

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

// Who the frame was loaded for. Hiding a frame is not an authorization control, so when that changes the
// frame is unloaded (navigated to about:blank, which portal-auth-bridge.js never sends tokens to), and
// reloaded only for a current member.
let loadedFor = null;
let unloadTimer = null;
// Time for portal-auth-bridge.js to tell Innovation Engine AUTH_REQUIRED (sign-out, loss of membership) or
// to hand over the new account's session (account switch), so it clears or replaces the session it keeps
// in its own storage before the page goes. The frame is hidden and inert meanwhile.
export const HANDOFF_MS = 1500;

function unload(reason) {
  ready = false;
  loadedFor = null;
  frame.hidden = true;
  frame.setAttribute('inert', '');
  if (unloadTimer) clearTimeout(unloadTimer);
  const go = () => { unloadTimer = null; frame.src = 'about:blank'; frame.dataset.unloaded = reason; update(); };
  if (frame.getAttribute('src') && frame.getAttribute('src') !== 'about:blank') unloadTimer = setTimeout(go, HANDOFF_MS); else go();
}

function update() {
  if (!checked) { gate.hidden = true; frame.hidden = true; status.textContent = 'Checking your sign-in…'; status.hidden = false; return; }
  status.textContent = 'Loading your signed-in member workspace…';
  const member = window.__CH_MEMBER_AUTH__ === true;
  const session = window.__CH_SESSION__;
  const userId = (session && session.user && session.user.id) || null;
  const signedIn = !!userId;
  // Revocation: signed out, no longer a member, or a different account. Unload; never just hide.
  if (loadedFor && (!member || loadedFor !== userId)) { unload(!member ? (signedIn ? 'membership' : 'signed-out') : 'account-switch'); }
  gate.hidden = member;
  noProfile.hidden = member || !signedIn;
  gate.querySelector('.auth-row').hidden = signedIn;
  if (member && !loadedFor && !unloadTimer) {
    loadedFor = userId;
    frame.removeAttribute('inert');
    delete frame.dataset.unloaded;
    frame.src = IE_URL;
  }
  frame.hidden = !member || !loadedFor;
  status.hidden = !member || ready;
}

window.addEventListener('message', (event) => {
  if (event.origin !== IE_ORIGIN || event.source !== frame.contentWindow || !loadedFor) return;
  if (event.data && event.data.channel === 'chs-portal-event-v1' && event.data.type === 'READY') {
    ready = true;
    status.hidden = true;
    sendEventContext();
  }
});
window.addEventListener('ch:member-auth-changed', () => { checked = true; update(); });
update();
