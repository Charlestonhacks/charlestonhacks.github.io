/**
 * clubhouse/desk.js
 * The Member Desk: every CharlestonHacks member service, one tap away, and where
 * each one lives inside the Clubhouse. No DOM, no network: data and small helpers.
 *
 * The Clubhouse replaced the swipeable card portal at /hub.html (docs/clubhouse/MEMBER_PORTAL.md).
 * Every card and control of that portal is listed in HUB_MAP with the place it moved to,
 * so nothing is dropped without saying so. tests/clubhouse.test.mjs checks the map, the
 * catalog and the desk in index.html against each other.
 */

/** Where the services live. Same-site pages get ?returnTo=clubhouse, so their home link comes back here. */
export const SERVICE_DOORS = {
  ieWorkspace: { href: '/clubhouse/innovation-engine.html', label: 'Innovation Engine (member workspace)', sameTab: true },
  bbs: { href: '/bbs.html', label: 'Community Chat (BBS)', sameTab: true },
  discord: { href: 'https://e.widgetbot.io/channels/1365587542975713320/1365587543696867384', label: 'CharlestonHacks Discord' },
  nearify: { href: 'https://nearify.org/', label: 'Nearify' },
  posters: { href: '/Poster.html?returnTo=clubhouse', label: 'Event poster archive', sameTab: true },
  meetup: { href: 'https://www.meetup.com/charlestonhacks/', label: 'All events on Meetup' },
  lab: { href: '/experimental.html?returnTo=clubhouse', label: 'Sandbox experiments', sameTab: true },
  hackathon: { href: 'https://hackathon-chs-git-main-maxs-projects-ff8c32db.vercel.app/', label: 'IE Hackathon' },
  theater: { href: '/hackertheater/', label: 'Hacker Theater', sameTab: true },
  news: { href: '/news.html?returnTo=clubhouse', label: 'News', sameTab: true },
  swag: { href: '/swag.html?returnTo=clubhouse', label: 'Swag Vote', sameTab: true },
  avatarGame: { href: '/cardmatchgame.html?returnTo=clubhouse', label: 'Avatar Matching Game', sameTab: true },
  donate: { href: '/donations.html', label: 'Sponsorship and donations', sameTab: true },
  newsletter: { href: '/subscribe.html', label: 'Newsletter signup', sameTab: true },
  linkedin: { href: 'https://www.linkedin.com/company/charlestonhacks', label: 'LinkedIn' },
  instagram: { href: 'https://www.instagram.com/charlestonhacks/', label: 'Instagram' },
  facebook: { href: 'https://www.facebook.com/charlestonhacks', label: 'Facebook' },
  email: { href: 'mailto:hello@charlestonhacks.com', label: 'hello@charlestonhacks.com' },
};

/**
 * The desk, in order. `place` is where the service lives in the building (room id and the thing to
 * examine there); `cmd` opens it inside the Clubhouse when it lives here (no new page).
 */
export const SERVICES = [
  { id: 'events', group: 'happening', name: 'Events & posters', door: 'posters', blurb: 'Upcoming community events on this desk, the dated poster archive, and every event on Meetup.', place: { room: 'lobby', thing: 'bulletin board' } },
  { id: 'innovation', group: 'build', name: 'Innovation Engine', door: 'ieWorkspace', blurb: 'Projects, connections and collaboration, signed in with your member account.', place: { room: 'workshop', thing: 'pneumatic tube' } },
  { id: 'sandbox', group: 'build', name: 'Sandbox experiments', door: 'lab', blurb: 'Experimental projects and prototypes.', place: { room: 'sandbox', thing: 'lab shelf' } },
  { id: 'ie-hackathon', group: 'build', name: 'IE Hackathon', door: 'hackathon', blurb: 'The Innovation Engine hackathon project.', place: { room: 'workshop', thing: 'hackathon banner' } },
  { id: 'hacker-theater', group: 'build', name: 'Hacker Theater', door: 'theater', blurb: 'The interactive presentation demo.', place: { room: 'sandbox', thing: 'projector' } },
  { id: 'chat', group: 'talk', name: 'Community Chat', door: 'bbs', blurb: 'The CharlestonHacks BBS. Its general board is also the Guestbook, readable right here.', place: { room: 'lounge', thing: 'terminal' }, cmd: 'guestbook' },
  { id: 'discord', group: 'talk', name: 'Discord', door: 'discord', blurb: 'The CharlestonHacks Discord community.', place: { room: 'lounge', thing: 'speaker' } },
  { id: 'nearify', group: 'talk', name: 'Nearify', door: 'nearify', blurb: 'Meet people at events and follow up with context.', place: { room: 'roof', thing: 'pocket radio' } },
  { id: 'news', group: 'community', name: 'News', door: 'news', blurb: 'CharlestonHacks updates and community stories.', place: { room: 'porch', thing: 'newspaper' } },
  { id: 'swag', group: 'community', name: 'Swag Vote', door: 'swag', blurb: 'Browse and vote on CharlestonHacks swag.', place: { room: 'lobby', thing: 'swag rack' } },
  { id: 'game', group: 'community', name: 'Avatar Matching Game', door: 'avatarGame', blurb: 'The community avatar matching game.', place: { room: 'sandbox', thing: 'card table' } },
  { id: 'newsletter', group: 'support', name: 'Newsletter', door: 'newsletter', blurb: 'Event news by email.', place: { room: 'porch', thing: 'mailbox' } },
  { id: 'donations', group: 'support', name: 'Sponsorship & donations', door: 'donate', blurb: 'Back CharlestonHacks events.', place: { room: 'porch', thing: 'mailbox' } },
];

export const GROUPS = [
  ['happening', 'Happening'], ['build', 'Build'], ['talk', 'Talk'], ['community', 'Community'], ['support', 'Support and follow'],
];

/** Social links and email, from the portal's Quick Access rail. */
export const FOLLOW = ['linkedin', 'instagram', 'facebook', 'email'];

/**
 * Every card and control of the former card portal (/hub.html), and where it is now.
 * 'service:<id>' is a desk entry; 'follow:<door>' a link under Support and follow; anything
 * else is explained in words (docs/clubhouse/MEMBER_PORTAL.md has the full audit).
 */
export const HUB_MAP = {
  // the eleven swipe cards (assets/js/portal.js `features`)
  events: 'service:events', innovation: 'service:innovation', chat: 'service:chat', discord: 'service:discord',
  nearify: 'service:nearify', sandbox: 'service:sandbox', 'ie-hackathon': 'service:ie-hackathon',
  'hacker-theater': 'service:hacker-theater', news: 'service:news', swag: 'service:swag', game: 'service:game',
  // the Quick Access rail
  'quick:donations': 'service:donations', 'quick:newsletter': 'service:newsletter', 'quick:linkedin': 'follow:linkedin',
  'quick:instagram': 'follow:instagram', 'quick:email': 'follow:email', 'quick:facebook': 'follow:facebook',
  // controls
  'next-event-countdown': 'desk:next event, with a countdown (also in the panel)',
  'sign-in': 'desk:account (and the panel): Google or GitHub, the same accounts',
  'sign-out': 'desk:account (and the panel)',
  'account-name': 'desk:account (and the status line in the panel)',
  'event-follow-up': 'desk:next event → Follow up in Innovation Engine (carries the event into the workspace)',
  'innovation-sign-in-return': 'kept: sign-in from the workspace returns to the workspace',
  'neuron-redirect': 'kept: /hub.html?source=neuron still goes to /neural.html',
  'deck-manager': 'retired: there is no deck to reorder. Your saved card order is left untouched in your account',
  'reveal-intro': 'retired: the card-flip intro video',
  'desktop-notice': 'retired: the Clubhouse works on desktop and mobile',
};

const BY_ID = new Map(SERVICES.map((s) => [s.id, s]));
export const service = (id) => BY_ID.get(id) || null;

/** Services that live in a room, so the engine can describe and open them from there. */
export function servicesIn(room) { return SERVICES.filter((s) => s.place && s.place.room === room); }

/** The words that open the desk from the command line. */
export const DESK_WORDS = /^(desk|member desk|the desk|open desk|open the desk|portal|member portal|members|menu|services|hub|member services|go to desk|use desk|ring bell|ring the bell)$/;

/**
 * The event context the former portal handed to Innovation Engine ("Follow up in Innovation Engine").
 * Same storage key and shape as assets/js/portal.js, so the workspace page reads either.
 */
export const EVENT_CONTEXT_KEY = 'ch:portal-event-context';
export function eventContext(e, now = Date.now()) {
  if (!e || typeof e.title !== 'string' || !e.title.trim()) return null;
  const s = (v, n) => String(v == null ? '' : v).slice(0, n);
  return {
    savedAt: now,
    event: {
      title: s(e.title, 200),
      startDate: s(e.startDate, 40),
      link: /^https:\/\//.test(e.link || '') ? s(e.link, 500) : '',
      source: e.isCharlestonHacks ? 'CharlestonHacks' : 'Community',
      nearifyJoinUrl: /^https:\/\//.test(e.nearifyUrl || '') ? s(e.nearifyUrl, 500) : '',
    },
  };
}
