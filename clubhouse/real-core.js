/**
 * clubhouse/real-core.js
 * Pure validation helpers for real data. No imports, no network, testable under Node.
 */

/** Same rule as homepage-events.js, kept local so a stale cached module can't break it. */
export function nearifyLabel(isCharlestonHacks, startMs, now) {
  if (isCharlestonHacks) return 'Check in on Nearify';
  if (!Number.isFinite(startMs)) return null;
  return new Date(startMs).toDateString() === new Date(now).toDateString() ? 'Remember who you meet (Nearify)' : null;
}

const EVENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT_SLUG = /^[a-z0-9][a-z0-9-]{0,127}$/i;
const publicRef = (id, slug) => ({
  id: EVENT_ID.test(id || '') ? id.toLowerCase() : '',
  slug: EVENT_SLUG.test(slug || '') ? slug.toLowerCase() : '',
});

// Only public event identifiers are exchanged. Rebuild links rather than
// carrying query parameters (guest tokens, profile IDs, names, etc.) across apps.
export function nearifyEventRef(value) {
  try {
    const u = new URL(value);
    if (u.origin !== 'https://nearify.org' || u.username || u.password) return null;
    const ref = u.pathname === '/join/' ? publicRef(u.searchParams.get('event'), null)
      : u.pathname === '/events/event.html' ? publicRef(u.searchParams.get('id'), u.searchParams.get('slug')) : null;
    return ref && (ref.id || ref.slug) ? ref : null;
  } catch (_) { return null; }
}

export function nearifyEventAction(value, phase) {
  const ref = nearifyEventRef(value);
  if (!ref || !['before', 'during', 'after'].includes(phase)) return null;
  const join = phase === 'during' && ref.id;
  const u = new URL(join ? '/join/' : '/events/event.html', 'https://nearify.org');
  if (join) u.searchParams.set('event', ref.id);
  else if (ref.id) u.searchParams.set('id', ref.id);
  else u.searchParams.set('slug', ref.slug);
  u.searchParams.set('web', '1');
  return { ref, url: u.href, label: phase === 'before' ? 'Prepare in Nearify' : phase === 'after' ? 'Reconnect in Nearify' : join ? 'Check in on Nearify' : 'Open event in Nearify' };
}

// The fragment is a hint, not trusted event metadata or an attendance claim.
// Resolve it against the public calendar first; the archive adapter can verify older public events.
export function nearifyHandoff(hash) {
  const p = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  if (!p.has('event')) return null;
  const ref = publicRef(p.get('event'), p.get('slug'));
  return ref.id || ref.slug ? ref : null;
}

// Rebuild the public reference at each same-site handoff; never forward an
// arbitrary hash, a guest token, a name, or any other query parameter.
export function eventHandoffFragment(handoff) {
  const ref = publicRef(handoff?.id, handoff?.slug);
  if (!ref.id && !ref.slug) return '';
  const params = new URLSearchParams({ event: ref.id });
  if (ref.slug) params.set('slug', ref.slug);
  return '#' + params.toString();
}

// The IE wrapper uses the existing /hub.html OAuth return, which can't keep
// a fragment. Retain only a public reference in this tab during that explicit
// sign-in; require the matching fresh workspace-return marker and consume it
// once. A canceled or unrelated navigation must not revive event context.
const WORKSPACE_EVENT_KEY = 'ch:clubhouse:workspace-event-return';
const WORKSPACE_TTL = 10 * 60 * 1000;
export function rememberWorkspaceEvent(storage, handoff, now = Date.now()) {
  const fragment = eventHandoffFragment(handoff);
  try {
    if (fragment) storage.setItem(WORKSPACE_EVENT_KEY, JSON.stringify({ fragment, savedAt: now }));
    else storage.removeItem(WORKSPACE_EVENT_KEY);
  } catch (_) {}
}
export function takeWorkspaceEvent(storage, requestedAt, now = Date.now()) {
  try {
    const raw = storage.getItem(WORKSPACE_EVENT_KEY);
    storage.removeItem(WORKSPACE_EVENT_KEY);
    const saved = JSON.parse(raw);
    const requested = Number(requestedAt);
    if (!saved || !Number.isFinite(saved.savedAt) || !Number.isFinite(requested) || requested <= 0
        || now < requested || now - requested >= WORKSPACE_TTL || now < saved.savedAt
        || now - saved.savedAt >= WORKSPACE_TTL || Math.abs(requested - saved.savedAt) > 10000) return null;
    return nearifyHandoff(saved.fragment);
  } catch (_) { return null; }
}

export function eventConversation(events, handoff = null) {
  if (!['ok', 'partial'].includes(events?.status)) return null;
  const upcoming = [events.featured, ...(events.all || events.others || [])].filter(e => e?.isCharlestonHacks);
  const recent = events.recent?.isCharlestonHacks ? events.recent : null;
  if (handoff) {
    return [recent, ...(events.recentEvents || []), ...upcoming].filter(e => e?.isCharlestonHacks).find(e => {
      const ref = e.nearifyRef;
      return ref && (handoff.id && ref.id ? ref.id === handoff.id : !!handoff.slug && ref.slug === handoff.slug);
    }) || null;
  }
  return upcoming.find(e => e.phase === 'during') || recent || upcoming[0] || null;
}

export function safeHttps(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch (_) { return null; }
}

/** Keep newsletter-production work out of the community build-story feed. */
export function isNewsletterInfrastructureUpdate(title, description = '', metadata = {}) {
  // These three merged changes are known publishing-pipeline work. Keep this
  // explicit regression guard even if their public descriptions are edited.
  const number = Number(metadata && metadata.number);
  if ([636, 637, 638].includes(number)) return true;
  const titleText = String(title || '');
  const text = titleText + '\n' + String(description || '');
  if (/\bnewsletter\b|\bmailchimp\b|\bemail campaign\b/i.test(text)) return true;
  return /\bama\b/i.test(titleText) && /\b(prompt|editorial|writing brief|generate|curat(?:e|ion))\b/i.test(text);
}

/** True only when a merged public change describes a concrete capability people can use. */
export function isSubstantiveCommunityBuild(title, description = '', metadata = {}) {
  if (isNewsletterInfrastructureUpdate(title, description, metadata)) return false;
  const heading = String(title || '').trim();
  const text = heading + '\n' + String(description || '');
  // Internal maintenance is not a community story, even when its PR description is long.
  if (/\b(chore|cleanup|housekeeping|refactor|restructure|schema|migration|database|sql|backup table|drop (?:an? )?table|remove (?:an? )?table|dependency update|bump dependencies|lint|formatting|cache bust|test coverage|ci only|docs only)\b/i.test(heading)) return false;
  const action = /\b(add|build|create|launch|introduce|improve|fix|restore|support|enable|allow|surface|connect|show|simplify|open|publish|share|make)\w*\b/i.test(text);
  const audienceOrThing = /\b(member|user|public|community|project|discover|join|team|event|mobile|accessibility|onboard|volunteer|opportunit(?:y|ies)|search|browse|profile|card|notification|contact|connection|nearify|collaborat|capabilit)\w*\b/i.test(text);
  const concreteOutcome = /\b(can now|now (?:lets|allows|shows|supports|offers)|direct (?:way|link|path)|so members can|so users can|members can|users can|publicly available|available to members|lets members|allows users|enables members|enables users)\b/i.test(text);
  return action && audienceOrThing && concreteOutcome;
}

/** Validates one published community need. Mirrors Innovation Engine's login preview. */
export function validNeed(row) {
  const url = safeHttps(row && row.action_url);
  if (!row || typeof row.need_title !== 'string' || !row.need_title.trim() || typeof row.need_summary !== 'string'
    || !row.need_summary.trim() || !Array.isArray(row.capabilities) || !url) return null;
  return {
    title: row.need_title.trim().slice(0, 120),
    summary: row.need_summary.trim().slice(0, 280),
    organization: typeof row.organization_name === 'string' ? row.organization_name.trim().slice(0, 80) : '',
    capabilities: row.capabilities.filter((v) => typeof v === 'string' && v.trim()).slice(0, 3).map((v) => v.trim().slice(0, 40)),
    actionLabel: typeof row.action_label === 'string' && row.action_label.trim() ? row.action_label.trim().slice(0, 40) : 'Learn more',
    actionUrl: url,
  };
}

/** Classifies a session and community profile the same way the BBS posting check does. */
/** Validates one story from the public CharlestonHacks news archive. */
export function validNews(row) {
  const url = safeHttps(row && row.url);
  if (!row || typeof row.title !== 'string' || !row.title.trim() || !url) return null;
  return {
    title: row.title.trim().slice(0, 180),
    publisher: typeof row.publisher === 'string' ? row.publisher.trim().slice(0, 80) : '',
    date: typeof row.date === 'string' ? row.date.trim().slice(0, 60) : '',
    dateTime: typeof row.dateTime === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.dateTime) ? row.dateTime : '',
    url,
  };
}

export function identityFrom(user, profile) {
  if (!user) return { state: 'visitor', name: '' };
  if (!profile) return { state: 'no-profile', name: '' };
  if (profile.is_disabled) return { state: 'disabled', name: '' };
  const name = typeof profile.name === 'string' && profile.name.trim() ? (profile.name.replace(/[[\]{}()<>]/g, '').trim().slice(0, 60) || 'member') : 'member';
  return { state: 'member', name };
}

