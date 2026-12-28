/**
 * clubhouse/real.js
 * Read-only adapters for real CharlestonHacks data. Each one exposes a
 * synchronous snapshot for the game engine and calls onChange when it updates.
 *
 * Reuses:
 *  - events-core.js: the homepage's calendar feed and selection rules
 *  - supabaseClient.js: the site's shared Supabase client and existing sign-in session
 *  - published_community_needs: Innovation Engine's explicitly published public feed
 *
 * Never reads BBS messages or presence, private profiles, relationships or contacts.
 * Never writes anything.
 */

import {
  loadEventFeed,
  createFeedRetrier,
  activeEvents,
  normalizeEvent,
  selectHomepageEvents,
  selectLastCharlestonHacksEvent,
  formatEventWhen,
  eventLinkLabel,
  isOngoing,
  formatCountdown,
} from '/assets/js/events-core.js?v=20261228e';
import { nearifyLabel, nearifyEventAction, safeHttps, validNeed, validNews, identityFrom, isSubstantiveCommunityBuild } from './real-core.js?v=20261228e';

export { safeHttps };

/** Shapes a normalized events-core event for the Member Desk and explicit event handoffs. */
export function boardEvent(event, now) {
  const ongoing = isOngoing(event, now);
  const phase = ongoing ? 'during' : event.endMs <= now ? 'after' : 'before';
  const nearify = event.isCharlestonHacks ? nearifyEventAction(event.nearifyUrl, phase) : null;
  const link = event.link || '';
  return {
    title: event.title,
    // For "Follow up in Innovation Engine" on the Member Desk (desk.js eventContext).
    startDate: Number.isFinite(event.startMs) ? new Date(event.startMs).toISOString() : '',
    when: formatEventWhen(event),
    location: event.location,
    isCharlestonHacks: event.isCharlestonHacks,
    phase,
    badge: ongoing ? 'happening now' : formatCountdown(event.startMs - now),
    link,
    linkLabel: link ? (link.includes('meetup.com') && !ongoing ? 'RSVP on Meetup' : eventLinkLabel(link)) : '',
    nearifyRef: nearify?.ref || null,
    nearifyUrl: event.isCharlestonHacks ? nearify?.url || '' : event.nearifyUrl || '',
    nearifyLabel: event.isCharlestonHacks ? nearify?.label || null : event.nearifyUrl ? nearifyLabel(false, event.startMs, now) : null,
  };
}

export function createReal({ onChange = () => {}, now = () => Date.now(), loadClient = () => import('/assets/js/supabaseClient.js?v=20261228e'), fetchPage = (...args) => fetch(...args) } = {}) {
  let feed;
  let expiryTimer;
  let events = { status: 'loading', featured: null, others: [] };
  let identity = { state: 'checking', name: '' };
  let needs = { status: 'loading', items: [] };
  let news = { status: 'loading', items: [] };
  let github = { status: 'loading', items: [] };
  let client = null;
  let identityRun = 0;

  function acceptFeed(result) {
    feed = result;
    updateCalendar();
    onChange('events');
  }
  // The homepage already uses this bounded, jittered recovery policy. A
  // failed initial request must not leave an otherwise healthy visit stuck.
  const eventRetrier = createFeedRetrier({
    load: loadEventFeed,
    onResult: acceptFeed,
    isPaused: () => document.hidden || navigator.onLine === false,
  });
  async function refreshEvents() {
    const result = await loadEventFeed();
    acceptFeed(result);
    eventRetrier.start(result);
  }

  // Reuse the public feed when returning from Nearify. No attendance lookup.
  function updateCalendar() {
    if (!feed) return;
    const t = now();
    const { featured, others } = selectHomepageEvents(feed.events, t);
    const last = selectLastCharlestonHacksEvent(feed.events, t);
    const active = activeEvents(feed.events, t);
    const lastWeek = (feed.events || []).map(normalizeEvent).filter(e => e?.isCharlestonHacks
      && e.endMs <= t && t < e.endMs + 7 * 86400000).sort((a, b) => b.endMs - a.endMs).slice(0, 60);
    const recentCard = e => ({ ...boardEvent(e, t), badge: '', linkLabel: 'Event details', recent: true });
    // A continuously visible tab gets no visibilitychange at the start/end
    // or seven-day cutoff. Recompute from the same feed, without polling.
    clearTimeout(expiryTimer);
    const changes = [...active.filter(e => e.isCharlestonHacks).flatMap(e => [e.startMs, e.endMs]), ...lastWeek.map(e => e.endMs + 7 * 86400000)].filter(ms => Number.isFinite(ms) && ms > t);
    if (changes.length) {
      expiryTimer = setTimeout(() => {
        updateCalendar();
        onChange('events');
      }, Math.min(2147483647, Math.min(...changes) - t));
    }
    events = {
      // An ended event is for follow-up only, never RSVP or check-in.
      recent: last ? recentCard(last) : null,
      recentEvents: lastWeek.map(recentCard),
      status: feed.status,
      featured: featured ? boardEvent(featured, t) : null,
      others: others.slice(0, 6).map((e) => boardEvent(e, t)),
      // Every upcoming and ongoing event, in date order (the Member Desk lists them all, with a source filter,
      // as the former card portal did). The bulletin board keeps its short list above.
      all: active.slice(0, 60).map((e) => boardEvent(e, t)),
    };
  }

  // Read the existing public news page as the source of truth. No copied story data,
  // external article scraping, account lookup or new backend.
  async function refreshNews() {
    try {
      const response = await fetchPage('/news.html', { credentials: 'same-origin', cache: 'no-cache', headers: { Accept: 'text/html' } });
      if (!response || !response.ok) throw new Error('News archive unavailable');
      const html = await response.text();
      const page = new DOMParser().parseFromString(html, 'text/html');
      const items = [...page.querySelectorAll('#gallery > a.gallery-item')].map((card) => {
        const meta = card.querySelector('.news-story-caption p');
        const time = meta && meta.querySelector('time');
        const publisher = meta ? [...meta.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join(' ').replace(/[·\s]+$/g, '').trim() : '';
        return validNews({
          title: card.querySelector('.news-story-caption h2')?.textContent || '',
          url: card.getAttribute('href'),
          publisher,
          date: time?.textContent || '',
          dateTime: time?.getAttribute('datetime') || '',
        });
      }).filter(Boolean).slice(0, 8);
      news = { status: 'ok', items };
    } catch (_) {
      news = { status: 'unavailable', items: [] };
    }
    onChange('news');
  }

  async function refreshGithub() {
    const headers = { Accept: 'application/vnd.github+json' };
    const repos = [
      { owner: 'Charlestonhacks', name: 'charlestonhacks.github.io', label: 'CharlestonHacks site' },
      { owner: 'deckerd451', name: 'innovation-engine', label: 'Innovation Engine' },
    ];
    const results = await Promise.all(repos.map(async (repo) => {
      try {
        const base = 'https://api.github.com/repos/' + repo.owner + '/' + repo.name;
        const [rr, pr] = await Promise.all([
          fetchPage(base + '/releases?per_page=4', { headers, cache: 'no-cache' }),
          fetchPage(base + '/pulls?state=closed&sort=updated&direction=desc&per_page=16', { headers, cache: 'no-cache' }),
        ]);
        if (!rr?.ok || !pr?.ok) throw new Error('GitHub activity unavailable');
        const [releases, pulls] = await Promise.all([rr.json(), pr.json()]);
        const items = [];
        (Array.isArray(releases) ? releases : []).slice(0, 3).forEach((r) => {
          const url = safeHttps(r.html_url);
          if (url && r.name) { const notes = String(r.body || '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1').replace(/[\x60*_>#]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 850); if (notes.length >= 100 && isSubstantiveCommunityBuild(r.name, notes)) items.push({ type: 'Release', title: String(r.name).slice(0, 180), detail: [repo.label, r.tag_name, r.published_at?.slice(0, 10), notes].filter(Boolean).join(' · '), url }); }
        });
        (Array.isArray(pulls) ? pulls : []).filter((p) => p.merged_at && isSubstantiveCommunityBuild(p.title, p.body, { number: p.number })).slice(0, 7).forEach((p) => {
          const url = safeHttps(p.html_url);
          if (!url || !p.title) return;
          // Public PR descriptions explain what changed; omit author identity and cap the source text.
          const summary = String(p.body || '')
            .replace(/<!--[\s\S]*?-->/g, ' ')
            .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
            .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
            .replace(/[\x60*_>#]/g, ' ')
            .replace(/\s+/g, ' ').trim().slice(0, 850);
          items.push({ type: 'Build update', number: Number(p.number) || null, title: String(p.title).slice(0, 180), detail: [repo.label, 'merged ' + p.merged_at.slice(0, 10), summary].filter(Boolean).join(' · '), url });
        });
        return { ok: true, items };
      } catch (_) {
        return { ok: false, items: [] };
      }
    }));
    const available = results.filter((result) => result.ok).length;
    github = {
      status: available === repos.length ? 'ok' : available ? 'partial' : 'unavailable',
      items: results.flatMap((result) => result.items).slice(0, 20),
    };
    onChange('github');
  }

  async function getClient() {
    if (client) return client;
    const mod = await loadClient();
    client = mod.supabase;
    return client;
  }

  async function refreshIdentity(userOverride) {
    const run = ++identityRun;
    // Suppress analytics during any account/profile lookup, including account switches.
    identity = { state: 'checking', name: '' };
    onChange('identity-checking');
    try {
      const sb = await getClient();
      let user = userOverride;
      if (user === undefined) {
        const { data, error } = await sb.auth.getSession();
        if (error) throw error;
        user = (data && data.session && data.session.user) || null;
      }
      let profile = null;
      if (user) {
        const { data, error } = await sb.from('community').select('name, is_disabled, role, user_role').eq('user_id', user.id).maybeSingle();
        if (error) throw error;
        profile = data || null;
      }
      if (run !== identityRun) return; // a newer session change won
      // userId only chooses which saved adventure this browser shows (progress.js); it is never displayed or sent.
      identity = { ...identityFrom(user, profile), userId: (user && user.id) || null, isAdmin: !!profile && (String(profile.role || '').toLowerCase() === 'admin' || String(profile.user_role || '').toLowerCase() === 'admin') };
    } catch (_) {
      if (run !== identityRun) return;
      identity = { state: 'unknown', name: '' };
    }
    onChange('identity');
  }

  let needsRequest = null;
  function refreshNeeds() {
    if (!needsRequest) needsRequest = fetchNeeds().finally(() => { needsRequest = null; });
    return needsRequest;
  }
  async function fetchNeeds() {
    try {
      const sb = await getClient();
      const { data, error } = await sb.from('published_community_needs')
        .select('id,need_title,need_summary,organization_name,capabilities,action_label,action_url,published_at,expires_at')
        .gt('expires_at', new Date(now()).toISOString())
        .order('published_at', { ascending: false })
        .limit(12);
      if (error) throw error;
      needs = { status: 'ok', items: (Array.isArray(data) ? data : []).map(validNeed).filter(Boolean) };
    } catch (_) {
      needs = { status: 'unavailable', items: [] };
    }
    onChange('needs');
    return needs;
  }

  async function refreshNewsletterSources() {
    // The Editor's Desk must be able to request a fresh snapshot instead of
    // repeatedly rendering the one captured when the Clubhouse first opened.
    await Promise.all([refreshEvents(), refreshNews(), refreshGithub(), refreshNeeds()]);
    return { events, news, needs, github };
  }

  async function start() {
    refreshEvents();
    refreshNews();
    refreshGithub();
    await refreshIdentity();
    refreshNeeds();
    try {
      const sb = await getClient();
      sb.auth.onAuthStateChange((_event, session) => {
        // Defer queries until Supabase releases its auth callback lock (same pattern as the BBS).
        // Invalidate older pending reads before deferring the query.
        ++identityRun;
        identity = { state: 'checking', name: '' };
        onChange('identity-checking');
        setTimeout(() => refreshIdentity((session && session.user) || null), 0);
      });
    } catch (_) {}
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        updateCalendar();
        onChange('events');
        eventRetrier.resume();
        refreshIdentity();
      }
    });
    window.addEventListener('online', () => eventRetrier.resume());
  }

  return {
    start,
    events: () => events,
    identity: () => identity,
    needs: () => needs,
    refreshNeeds,
    refreshNewsletterSources,
    news: () => news,
    github: () => github,
  };
}
