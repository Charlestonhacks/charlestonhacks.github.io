/**
 * clubhouse/moderate/moderate.js
 * Clubhouse moderation panel. Shows nothing unless the server says the
 * signed-in member is a designated moderator (an active admin listed in
 * private.clubhouse_social_moderators); every call below is refused by the
 * server for anyone else. Report content is placed with textContent only.
 *
 * Calls (innovation-engine 20261216_clubhouse_social.sql):
 *   clubhouse_social_moderation, clubhouse_social_mod_reports,
 *   clubhouse_social_mod_act, clubhouse_social_mod_lift
 */
const CALLS = new Set(['clubhouse_social_moderation', 'clubhouse_social_mod_reports', 'clubhouse_social_mod_act', 'clubhouse_social_mod_lift']);
const REASONS = { spam: 'Spam', harassment: 'Harassment', unsafe: 'Unsafe', impersonation: 'Pretending to be someone', other: 'Something else' };
const ACTIONS = { dismiss: 'Dismissed', remove: 'Message removed', silence_1d: 'Removed, silenced 1 day', silence_7d: 'Removed, silenced 7 days' };
const ROOMS = { porch: 'Front Porch', lobby: 'Lobby', lounge: 'Lounge', workshop: 'Workshop', sandbox: 'Sandbox', roof: 'Roof', cellar: 'Archive' };

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); kids.forEach((k) => n.append(k)); return n; };
const when = (t) => (t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
const state = (text) => { $('state').textContent = text; $('state').hidden = !text; };
const notice = (text) => { $('notice').textContent = text; $('notice').hidden = !text; };

let sb = null;
async function rpc(fn, args = {}) {
  if (!CALLS.has(fn)) throw new Error('not a moderation call');
  if (!sb) sb = (await import('/assets/js/supabaseClient.js?v=20261220e')).supabase;
  try { return await sb.rpc(fn, args); } catch (e) { return { data: null, error: e }; }
}

async function load() {
  $('refresh').disabled = true;
  const st = await rpc('clubhouse_social_moderation');
  $('refresh').disabled = false;
  if (st.error) {
    $('panel').hidden = true;
    state(st.error.code === '42501' || st.error.status === 401 ? 'Sign in at the Clubhouse first, then come back to this page.' : 'Couldn\'t reach the server. Try Refresh in a moment.');
    return;
  }
  if (!st.data || st.data.moderator !== true) {
    $('panel').hidden = true;
    let signedIn = false;
    try { signedIn = !!(await sb.auth.getSession()).data.session; } catch (_) { /* no session */ }
    state(signedIn ? 'This page is for designated Clubhouse moderators. Your account isn\'t one.' : 'Sign in at the Clubhouse first, then come back to this page.');
    return;
  }
  state('');
  $('panel').hidden = false;
  const s = st.data;
  $('switches').replaceChildren(
    'Talk: ', el('strong', { className: s.social_enabled ? 'on' : 'off', textContent: s.social_enabled ? 'on' : 'off' }),
    ' · Reports: ', el('strong', { className: s.reports_enabled ? 'on' : 'off', textContent: s.reports_enabled ? 'on' : 'off' }),
    ` · ${s.open} open${s.oldest_open ? `, oldest ${when(s.oldest_open)}` : ''}`,
  );
  $('moderators').textContent = `Moderators: ${(s.moderators || []).join(', ') || 'none'}.`;
  $('silences').replaceChildren(...(s.silences || []).length ? s.silences.map(silenceCard) : [el('p', { className: 'dim', textContent: 'Nobody is silenced.' })]);

  const open = await rpc('clubhouse_social_mod_reports', { p_status: 'open' });
  const list = Array.isArray(open.data) ? open.data : [];
  $('openTitle').textContent = `Open reports (${list.length})`;
  $('open').replaceChildren(...list.length ? list.map((r) => reportCard(r, true)) : [el('p', { className: 'dim', textContent: open.error ? 'Couldn\'t load reports. Try Refresh.' : 'Nothing to review.' })]);
  if ($('recentBox').open) loadRecent();
}

async function loadRecent() {
  const r = await rpc('clubhouse_social_mod_reports', { p_status: 'recent' });
  const list = Array.isArray(r.data) ? r.data : [];
  $('recent').replaceChildren(...list.length ? list.slice().reverse().map((x) => reportCard(x, false)) : [el('p', { className: 'dim', textContent: 'None.' })]);
}

function reportCard(r, actionable) {
  const card = el('article', { className: 'card' });
  card.dataset.report = r.id;
  const what = r.kind === 'wave' ? (r.to ? `waved to ${r.to}` : 'waved') : 'said';
  card.append(
    el('p', { className: 'meta' }, `${REASONS[r.reason] || r.reason} · reported ${when(r.reported_at)} by `, el('span', { textContent: r.reporter })),
    el('p', {}, el('strong', { textContent: r.sender }), ` ${what} in the ${ROOMS[r.room] || r.room}, ${when(r.sent_at)} `,
      el('span', { className: `tag ${r.still_live ? 'live' : 'gone'}`, textContent: r.still_live ? 'still on screens' : 'already expired' })),
  );
  if (r.kind === 'say') card.append(el('blockquote', { textContent: r.text || '' }));
  if (r.note) card.append(el('p', { className: 'meta' }, 'Reporter\'s note: ', el('span', { textContent: r.note })));
  card.append(el('p', { className: 'meta', textContent:
    `${r.reports_about_sender_30d} report${r.reports_about_sender_30d === 1 ? '' : 's'} about ${r.sender} in 30 days` +
    (r.silenced_until ? ` · silenced until ${when(r.silenced_until)}` : '') + ` · deleted automatically by ${when(r.delete_after)}` }));
  if (!actionable) {
    card.append(el('p', { className: 'meta', textContent: `${ACTIONS[r.action] || r.action} by ${r.resolved_by || 'a moderator'}, ${when(r.resolved_at)}${r.resolution_note ? ` · note: ${r.resolution_note}` : ''}` }));
    return card;
  }
  const note = el('input', { type: 'text', maxLength: 500, placeholder: 'Note for the record (optional)' });
  note.setAttribute('aria-label', `Note about ${r.sender}'s message`);
  const row = el('div', { className: 'actions' }, note);
  const act = (action, label, danger, confirmText) => {
    const b = el('button', { type: 'button', textContent: label, className: danger ? 'danger' : '' });
    b.addEventListener('click', async () => {
      if (confirmText && !window.confirm(confirmText)) return;
      row.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      const res = await rpc('clubhouse_social_mod_act', { p_report: r.id, p_action: action, p_note: note.value || null });
      if (res.error || !res.data || !res.data.ok) {
        notice(res.data && res.data.reason === 'already_resolved' ? 'Another moderator already resolved that report.' : 'That didn\'t go through. Try again.');
        row.querySelectorAll('button').forEach((x) => { x.disabled = false; });
      } else notice(`${ACTIONS[action]}.`);
      load();
    });
    row.append(b);
  };
  act('dismiss', 'Dismiss', false);
  act('remove', 'Remove message', true);
  act('silence_1d', 'Remove + silence 1 day', true, `Remove the message and stop ${r.sender} sending in the Clubhouse for 1 day?`);
  act('silence_7d', 'Remove + silence 7 days', true, `Remove the message and stop ${r.sender} sending in the Clubhouse for 7 days?`);
  card.append(row);
  return card;
}

function silenceCard(s) {
  const b = el('button', { type: 'button', textContent: 'Lift now' });
  b.addEventListener('click', async () => {
    if (!window.confirm(`Let ${s.name} send messages again now?`)) return;
    b.disabled = true;
    const res = await rpc('clubhouse_social_mod_lift', { p_member: s.member });
    notice(res.data && res.data.ok ? `${s.name} can send again.` : 'That didn\'t go through. Try again.');
    load();
  });
  return el('div', { className: 'card' }, el('strong', { textContent: s.name }), ` until ${when(s.until)} (${REASONS[s.reason] || s.reason || 'no reason'}) `, b);
}

// Never inside someone else's frame (a meta CSP can't say frame-ancestors on GitHub Pages).
if (window.top !== window.self) {
  state('Open this page directly: https://charlestonhacks.com/clubhouse/moderate/');
  throw new Error('framed');
}
$('refresh').addEventListener('click', () => { notice(''); load(); });
$('recentBox').addEventListener('toggle', () => { if ($('recentBox').open) loadRecent(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('panel').hidden) load(); });
load();
