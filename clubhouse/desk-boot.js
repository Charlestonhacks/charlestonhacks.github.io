/**
 * clubhouse/desk-boot.js
 * Starts the Member Desk on its own, before the adventure and independently of it. index.html loads
 * this as its own module script, so the desk opens (status-bar button, /clubhouse/#desk) and its links
 * work even if the game's modules fail to load or start. app.js imports the same instance and connects
 * the live parts. If the adventure hasn't connected after a script error, or after STARTUP_MS, the desk
 * says so plainly instead of waiting for "Checking sign-in…" forever.
 */
import { createDeskUI } from './desk-ui.js?v=20261220u';

export const STARTUP_MS = 8000;
export const desk = createDeskUI();

const giveUp = () => { if (!desk.connected()) desk.fail(); };
// A script that failed to load (error on a <script> element), or an error thrown while starting.
window.addEventListener('error', (e) => {
  if (desk.connected()) return;
  const t = e && e.target;
  if ((t && t.tagName === 'SCRIPT') || (typeof ErrorEvent !== 'undefined' && e instanceof ErrorEvent)) giveUp();
}, true);
setTimeout(giveUp, STARTUP_MS);
desk.openFromAddress();
