/**
 * clubhouse/social-ui.js
 * Connects social.js to the page: WAVE / WAVE TO / SAY, MUTE, BLOCK, REPORT,
 * the transcript lines, and a ⋯ menu on each member's message (Wave back,
 * Mute, Block, Report) sized for touch.
 *
 * Everything a member wrote is placed with textContent. Lines carry the
 * has-real class, so they're cleared with the presence lines when you hide,
 * sign out or switch accounts. Nothing here is saved.
 */
import { createSocial, parse, reasonText, cleanText, SAY_MAX, FAST_MS, SLOW_MS, RULES } from './social.js?v=20261221c';
import { REAL_MARK } from './presence-story.js?v=20261221c';

/** A real member's name: plain text, green ●, "(real member)" for screen readers. */
export function realNode(doc, name) {
  const s = doc.createElement('span'); s.className = 'realname'; s.textContent = name;
  const m = doc.createElement('span'); m.className = 'realmark'; m.setAttribute('aria-hidden', 'true'); m.textContent = REAL_MARK;
  const sr = doc.createElement('span'); sr.className = 'sr'; sr.textContent = ' (real member)';
  s.append(m, sr); return s;
}

const REPORT_REASONS = [['spam', 'Spam'], ['harassment', 'Harassment'], ['unsafe', 'Unsafe'], ['impersonation', 'Pretending to be someone'], ['other', 'Something else']];

export function createSocialUI({
  doc = document,
  out, // the transcript element
  append, // (node) => void, adds a line to the transcript and scrolls
  note, // (text) => void, a quiet game line
  presence, // () => presenceUI
  identity, // () => real.identity()
  onChange = () => {},
}) {
  const social = createSocial();
  let hinted = false;
  let introduced = false;
  function rules() {
    RULES.forEach((text, i) => { const p = doc.createElement('p'); p.className = i ? 'rules' : 'room'; p.textContent = text; append(p); });
  }

  const snap = () => presence().snapshot();
  const others = () => { const s = snap(); return s.available && s.status === 'visible' ? (s.people || []).filter((p) => !p.you).map((p) => p.name) : []; };
  const available = () => { const s = snap(); return s.available && s.status === 'visible' && social.on; };

  function line(parts, { id = null, cls = '', menu = false, name = '' } = {}) {
    const p = doc.createElement('p');
    p.className = `rich real-say has-real ${cls}`.trim();
    if (id !== null) p.dataset.msg = String(id);
    parts.forEach((x) => p.appendChild(typeof x === 'string' ? doc.createTextNode(x) : realNode(doc, x.text)));
    if (menu) {
      const b = doc.createElement('button');
      b.type = 'button'; b.className = 'msg-more'; b.textContent = '⋯';
      b.setAttribute('aria-label', `Actions for ${name}'s message`);
      b.setAttribute('aria-expanded', 'false');
      b.addEventListener('click', () => toggleMenu(p, id, name, b));
      p.appendChild(b);
    }
    append(p);
    return p;
  }
  const say = (text) => line([text], { cls: 'amb' });

  function toggleMenu(p, id, name, btn) {
    const open = p.querySelector('.msg-menu');
    if (open) { open.remove(); btn.setAttribute('aria-expanded', 'false'); return; }
    const box = doc.createElement('span'); box.className = 'msg-menu';
    const add = (label, fn) => { const b = doc.createElement('button'); b.type = 'button'; b.textContent = label; b.addEventListener('click', fn); box.appendChild(b); return b; };
    add('Wave back', () => { box.remove(); send('wave', null, name); });
    add(social.isMuted(name) ? 'Unmute' : 'Mute', () => { box.remove(); social.isMuted(name) ? unmute(name) : mute(name); });
    add('Block', () => { box.remove(); blockMessage(id, name); });
    add('Report', () => { reportMenu(box, id, name); });
    p.appendChild(box);
    btn.setAttribute('aria-expanded', 'true');
    box.querySelector('button').focus();
  }
  function reportMenu(box, id, name) {
    box.replaceChildren();
    const q = doc.createElement('span');
    q.textContent = `Why are you reporting ${name}'s message? A copy of it goes to the CharlestonHacks moderators and is deleted within 90 days. ${name} isn't told who reported it. `;
    box.appendChild(q);
    REPORT_REASONS.forEach(([r, label]) => {
      const b = doc.createElement('button'); b.type = 'button'; b.textContent = label;
      b.addEventListener('click', () => {
        box.replaceChildren();
        const t = doc.createElement('span'); t.textContent = `Report as “${label}”. `; box.appendChild(t);
        const go = (block) => { box.remove(); report(id, name, r, block); };
        const b1 = doc.createElement('button'); b1.type = 'button'; b1.textContent = 'Report'; b1.addEventListener('click', () => go(false));
        const b2 = doc.createElement('button'); b2.type = 'button'; b2.textContent = 'Report and block'; b2.addEventListener('click', () => go(true));
        const b3 = doc.createElement('button'); b3.type = 'button'; b3.textContent = 'Cancel'; b3.addEventListener('click', () => box.remove());
        box.append(b1, b2, b3); b1.focus();
      });
      box.appendChild(b);
    });
  }

  async function call(fn, args) {
    const r = await presence().call(fn, args);
    if (r.error) return { ok: false, reason: r.error.code === '42501' || r.error.status === 401 || r.error.status === 403 ? 'not_visible' : 'network' };
    return r.data || { ok: false };
  }

  // Resolves { ok, reason } once the server has answered, so callers never claim delivery early.
  async function send(kind, text, target) {
    if (!available()) { say(whyNot()); return { ok: false, reason: 'not_available' }; }
    let r;
    try { r = await call('clubhouse_social_send', { p_kind: kind, p_text: kind === 'say' ? text : null, p_target: target || null }); } catch (_) { r = { ok: false, reason: 'network' }; }
    if (!r.ok) { say(reasonText(r.reason)); return { ok: false, reason: r.reason || 'refused' }; }
    social.sent();
    presence().syncNow(); // your line appears when the server confirms it
    return { ok: true };
  }

  function whyNot() {
    const id = identity(); const s = snap();
    if (id.state !== 'member') return 'Only signed-in members can talk to other members here. SIGN IN to join them.';
    if (!s.available) return 'Talking to other members isn\'t available right now.';
    if (s.status !== 'visible') return 'Real members can only hear you while you\'re visible. Press Appear to members here in the panel first.';
    return reasonText('social_off');
  }

  // Match a typed name to someone here (exact, then a unique start).
  function resolveHere(typed) {
    const t = cleanText(typed).toLowerCase(); if (!t) return null;
    const ppl = others();
    const exact = ppl.filter((n) => n.toLowerCase() === t);
    if (exact.length === 1) return exact[0];
    const start = ppl.filter((n) => n.toLowerCase().startsWith(t));
    return start.length === 1 ? start[0] : null;
  }

  function mute(typed) {
    const name = resolveHere(typed) || cleanText(typed);
    if (!name) return;
    social.mute(name);
    say(`Muted ${name} for this visit. You won't see their messages in this tab. UNMUTE ${name} to undo. (To stop them reaching you anywhere, BLOCK ${name}.)`);
    hideFrom(name);
  }
  function unmute(typed) {
    const n = social.unmute(resolveHere(typed) || typed);
    say(n ? 'Unmuted. New messages will show again.' : 'You haven\'t muted anyone by that name.');
  }
  function hideFrom(name) {
    out.querySelectorAll('p.real-say[data-msg]').forEach((p) => {
      const m = social.message(Number(p.dataset.msg));
      if (m && !m.you && m.name.toLowerCase() === name.toLowerCase()) p.remove();
    });
  }
  async function blockMessage(id, name) {
    const m = social.message(id);
    const r = m && m.receipt ? await call('clubhouse_social_block', { p_message: id, p_receipt: m.receipt, p_name: null }) : { ok: false, reason: 'not_found' };
    if (!r.ok) { say(reasonText(r.reason)); return; }
    blocked(r.name || name);
  }
  async function blockName(typed) {
    const r = await call('clubhouse_social_block', { p_message: null, p_receipt: null, p_name: typed });
    if (!r.ok) { say(reasonText(r.reason)); return; }
    blocked(r.name || typed);
  }
  function blocked(name) {
    say(`Blocked ${name}. Neither of you will see the other's messages or waves in the Clubhouse, and they aren't told. UNBLOCK ${name} to undo.`);
    hideFrom(name);
  }
  async function listBlocks() {
    const r = await presence().call('clubhouse_social_blocks', {});
    if (r.error) { say(reasonText('network')); return null; }
    return Array.isArray(r.data) ? r.data : [];
  }
  async function unblock(typed) {
    const list = await listBlocks(); if (!list) return;
    const t = cleanText(typed).toLowerCase();
    const hits = list.filter((b) => String(b.name).toLowerCase() === t);
    const pick = hits.length ? hits : list.filter((b) => String(b.name).toLowerCase().startsWith(t));
    if (pick.length !== 1) { say(pick.length ? 'More than one blocked person matches. Use more of their name.' : 'You haven\'t blocked anyone by that name.'); return; }
    const r = await presence().call('clubhouse_social_unblock', { p_handle: pick[0].handle });
    say(r.data && r.data.ok ? `Unblocked ${pick[0].name}.` : reasonText('network'));
  }
  async function showBlocks() {
    const list = await listBlocks(); if (!list) return;
    if (!list.length) { say('You haven\'t blocked anyone.'); return; }
    line(['Blocked (only you can see this list): ', ...list.flatMap((b, i) => [...(i ? [', '] : []), { text: String(b.name) }]), '. UNBLOCK name to undo.'], { cls: 'amb' });
  }
  async function report(id, name, reason, block) {
    const m = social.message(id);
    if (!m || !m.receipt) { say(reasonText('not_found')); return; }
    const r = await call('clubhouse_social_report', { p_message: id, p_receipt: m.receipt, p_reason: reason, p_note: null, p_block: !!block });
    if (r.ok) say(`Thanks. ${name}'s message was reported to the CharlestonHacks moderators. They aren't told who reported it.${block ? ' You\'ve also blocked them.' : ''}`);
    else say(reasonText(r.reason) + (r.blocked ? ` ${name} is blocked.` : ''));
    if (r.blocked || (r.ok && block)) hideFrom(name);
  }
  function reportByName(typed) {
    const hit = social.lastFrom(cleanText(typed));
    if (!hit) { say('There\'s no recent message from anyone by that name to report. Use the ⋯ next to a message.'); return; }
    if (hit.ambiguous) { say(reasonText('ambiguous')); return; }
    const p = out.querySelector(`p.real-say[data-msg="${hit.id}"]`);
    if (p) { const btn = p.querySelector('.msg-more'); if (!p.querySelector('.msg-menu')) toggleMenu(p, hit.id, hit.name, btn); reportMenu(p.querySelector('.msg-menu'), hit.id, hit.name); p.scrollIntoView({ block: 'nearest' }); }
    else say('That message is no longer on screen.');
  }

  return {
    /** For presence.js: extra sync arguments, answers, and the refresh interval. */
    args: () => ({ p_after: social.cursor }),
    interval: () => (social.active() && others().length ? FAST_MS : SLOW_MS),
    onData(data) {
      const { lines, removed } = social.ingest(data && data.social);
      for (const l of lines) line(l.parts, { id: l.id, menu: !l.you, name: l.name, cls: l.toYou ? 'to-you' : '' });
      removed.forEach((id) => { const p = out.querySelector(`p.real-say[data-msg="${id}"]`); if (p) p.remove(); });
      if (lines.length || removed.length) onChange();
      // Once per visit, the first time talking is possible: how it works.
      if (!introduced && social.on && others().length) {
        introduced = true;
        note('(You can talk with the real members here: SAY words, or WAVE. Messages disappear after 10 minutes and aren\'t saved. TALK RULES explains muting, blocking and reporting.)');
      }
    },
    rules,
    reset: () => social.reset(),
    available,
    canTalk: () => available() && others().length > 0,
    /** SAY, awaited: resolves { ok, reason } after the server answers (the Workshop's PITCH). */
    sayNow: (text) => {
      const t = cleanText(text);
      if (!t || t.length > SAY_MAX) return Promise.resolve({ ok: false, reason: 'invalid_text' });
      return send('say', t, null);
    },

    /**
     * Game hook. Returns 'handled' (done), 'continue' (also let the game
     * react, e.g. characters wave back) or null (not ours).
     */
    command(t, src, { isCharacterHere = () => false } = {}) {
      const c = parse(t, src);
      if (!c) return null;
      // The echo of what you typed ("> say …") is part of the conversation: cleared with it.
      if (['say', 'wave', 'mute', 'block', 'unblock', 'report'].includes(c.cmd) && available()) {
        const echo = out.lastElementChild;
        if (echo && echo.classList.contains('cmd')) echo.classList.add('has-real');
      }
      switch (c.cmd) {
        case 'say': {
          if (!available()) {
            if (!hinted && identity().state === 'member' && snap().available) { hinted = true; note('(Only the characters heard that. Real members hear you while you\'re visible: press Appear to members here.)'); }
            return null; // the characters still answer
          }
          if (!c.text) { say('Say what? For example: SAY hello'); return 'handled'; }
          if (c.text.length > SAY_MAX) { say(reasonText('invalid_text')); return 'handled'; }
          send('say', c.text, null); return 'handled';
        }
        case 'wave':
          if (c.target && isCharacterHere(c.target)) return null;
          if (!available()) return null;
          if (!c.target) { if (others().length) send('wave', null, null); return 'continue'; }
          send('wave', null, c.target); return 'handled';
        case 'mute': mute(c.name); return 'handled';
        case 'unmute': unmute(c.name); return 'handled';
        case 'rules': rules(); return 'handled';
        case 'mutes': say(social.mutes().length ? `Muted this visit: ${social.mutes().join(', ')}.` : 'You haven\'t muted anyone.'); return 'handled';
        case 'block': if (!available()) { say(whyNot()); return 'handled'; } blockName(c.name); return 'handled';
        case 'unblock': if (identity().state !== 'member') { say(whyNot()); return 'handled'; } unblock(c.name); return 'handled';
        case 'blocks': if (identity().state !== 'member') { say(whyNot()); return 'handled'; } showBlocks(); return 'handled';
        case 'report': if (!social.on) { say(whyNot()); return 'handled'; } reportByName(c.name); return 'handled';
        default: return null;
      }
    },
  };
}
