/**
 * clubhouse/engine.js
 * The Clubhouse text adventure: world, parser and rules. No DOM, no network.
 *
 * Output goes through io.print(item). Item kinds:
 *   { kind: 'text', text, cls }   text may contain [[label|command]] buttons,
 *                                 {noun} examine buttons and ((label|door)) links
 *   { kind: 'rich', parts, cls }  external content; parts are strings or
 *                                 { text, href } / { text, action, value }. Rendered with textContent only.
 *                                 { text, real: true } is a real member's name (green ●).
 *   { kind: 'mural', rows }       mural rows (characters map to CSS classes)
 *   { kind: 'pre', text, cls }    preformatted plain text
 *
 * Real community data arrives through `real`, a read-only snapshot provider.
 * The engine never invents real events, people, messages or relationships.
 */

import { lookLines, others, nameList } from './presence-story.js?v=20261220y';
import { createSolo } from './lantern.js?v=20261220y';
import { DESK_WORDS, HOST_WORDS, hostIntent, SERVICE_DOORS } from './desk.js?v=20261220y';
import { MURAL_SEED, MURAL_WIDTH, MURAL_HEIGHT, MURAL_SIZE, MURAL_PALETTE, normalizeMural, migrateTouches, validMural, sameMural, changedPixels, validIndex, ink, setPixel, pixel } from './mural.js?v=20261220y';

export const STORAGE_KEY = 'ch:clubhouse:v1';
export const CHARACTER_MARK = '◇';

/* Fixed destinations. The engine only links to these and to validated
 * https URLs supplied by the real-data adapters. */
export const DOORS = {
  bbs: { href: '/bbs.html', label: 'CharlestonHacks BBS' },
  ie: { href: 'https://deckerd451.github.io/innovation-engine/', label: 'Innovation Engine' },
  ieProjects: { href: 'https://deckerd451.github.io/innovation-engine/?explorer=projects&ch_origin=clubhouse', label: 'Innovation Engine projects' },
  ieOpportunities: { href: 'https://deckerd451.github.io/innovation-engine/opportunities.html', label: 'Innovation Engine opportunities' },
  nearify: { href: 'https://nearify.org/', label: 'Nearify' },
  // These are Nearify's own public navigation destinations, not a Clubhouse
  // API or proxy. The QR queries match Nearify's own web and card links.
  nearifyCard: { href: 'https://nearify.org/handshake/', label: 'Make or edit your card' },
  nearifyScan: { href: 'https://nearify.org/scan/?web=1', label: 'Scan a Nearify QR' },
  nearifyShowQR: { href: 'https://nearify.org/handshake/?show=qr', label: 'Show your Nearify QR' },
  nearifyMet: { href: 'https://nearify.org/connections/', label: 'People you saved at events' },
  nearifyConnections: { href: 'https://nearify.org/people/connections/', label: 'Your accepted connections' },
  meetup: { href: 'https://www.meetup.com/charlestonhacks/', label: 'CharlestonHacks on Meetup' },
  feedbackEmail: { href: 'mailto:hello@charlestonhacks.com?subject=Clubhouse%20early%20access%20feedback', label: 'hello@charlestonhacks.com' },
  feedbackIssue: { href: 'https://github.com/Charlestonhacks/charlestonhacks.github.io/issues/new?title=Clubhouse%20feedback%3A%20', label: 'open a GitHub issue' },
  // Member services (desk.js): the former card portal's destinations, each with a place in the building.
  ...Object.fromEntries(['ieWorkspace', 'discord', 'posters', 'lab', 'hackathon', 'theater', 'news', 'swag', 'avatarGame', 'donate', 'newsletter', 'linkedin', 'instagram', 'facebook', 'email']
    .map((k) => [k, { href: SERVICE_DOORS[k].href, label: SERVICE_DOORS[k].label }])),
};
export const FEEDBACK_ADDRESS = 'hello@charlestonhacks.com';

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/* ---------------------------------------------------------------- world */

const TAGS = {
  hardware: 'hardware', radio: 'radio & mesh', ai: 'AI / ML', web: 'React & web', art: 'art',
  design: 'design', music: 'music & synths', startups: 'startups', games: 'games', retro: 'retro computing',
  climate: 'climate & water', civic: 'civic tech', writing: 'writing', food: 'food', print3d: '3D printing',
};
export const TAG_KEYS = Object.keys(TAGS);

/** Fictional regulars. They are characters, never community members. */
export const CHARACTERS = [
  { id: 'maya', name: 'Maya', role: 'hardware tinkerer', home: 'workshop', tags: ['hardware', 'radio', 'climate'], now: 'wrestling a 915 MHz antenna',
    hi: 'Careful, that cable is load-bearing. Emotionally.',
    proj: 'I\'m putting pretend flood sensors in pretend storm drains. Salt air eats everything and old brick eats radio. Bench one, Tide Line.',
    ask: { antenna: 'A quarter-wave whip works great until you put it behind brick. Then it works great as a decorative stick.', cutters: 'The GOOD flush cutters. Someone borrowed them. If you find them I will owe you forever.', flood: 'King tides flood the lower peninsula a lot now. That part is real. My sensors are just a story.' },
    lines: ['If this antenna works through brick I will cry.', 'Who keeps borrowing the good flush cutters?', 'Flood sensors are just very anxious thermometers.'] },
  { id: 'dev', name: 'Dev', role: 'bot wrangler', home: 'workshop', tags: ['ai', 'web', 'climate'], now: 'teaching a bot to read tide tables',
    hi: 'Want to pair for twenty minutes? Or forty. Or, realistically, three hours.',
    proj: 'A bot that worries about the tide for you. It currently believes every tide is a king tide. We\'re working on its anxiety.',
    ask: { bot: 'It\'s mostly if-statements wearing a trench coat.', cat: 'Pixel walked on my keyboard and pushed to main. The commit message was "jjjjjjjjj".' },
    lines: ['The tide bot thinks every day is a king tide.', 'Pretty sure the cat pushed to main.', 'Regex is a love language. A toxic one.'] },
  { id: 'rosa', name: 'Rosa', role: 'generative artist', home: 'sandbox', tags: ['art', 'design', 'music'], now: 'adding more teal to the mural',
    hi: 'Make a mark on the mural. What do you want the next person to notice?',
    proj: 'I weave copper thread into a basket so it plays like an instrument. Leo◇ does the sound. I do the arguing about color.',
    ask: { mural: 'It is your local canvas. Paint a tile for something you care about, then bring your artwork to the next CharlestonHacks event.', teal: 'Teal is the harbor at 7am in October. I will not be taking questions.' },
    lines: ['The mural needs more teal. It always needs more teal.', 'Color is just feelings with hex codes.'] },
  { id: 'theo', name: 'Theo', role: 'serial founder', home: 'lounge', tags: ['startups', 'food', 'design'], now: 'rewriting pitch number fourteen', away: true,
    hi: 'Quick question, would you use an app that... no. Sorry. Hi.',
    proj: 'Porch: you set your porch hours and neighbors know when to swing by. Low-tech hospitality, high-tech excuse.',
    ask: { pitch: 'Fourteen has zero slides. I sit on a porch swing and talk.' },
    lines: ['Pitch fourteen is the good one. I can feel it.', 'What if the porch is the platform?'] },
  { id: 'june', name: 'June', role: 'learning React', home: 'lounge', tags: ['web', 'games', 'writing'], now: 'finally understanding useEffect',
    hi: 'I made a button today. It clicks. I am unstoppable.',
    proj: 'A door game for a pretend BBS, with a React client. Mostly I\'m doing useEffect therapy.',
    ask: { react: 'useEffect ran twice and I took it personally.', shoe: 'I lost a sneaker here last week. It has an NFC tag in the laces. Don\'t ask.' },
    lines: ['useEffect ran twice and I took it personally.', 'Lost a shoe here last week. Long story.'] },
  { id: 'bit', name: 'Bit', role: 'retro sysop', home: 'sandbox', tags: ['retro', 'games', 'radio'], now: 'humming a modem handshake',
    hi: 'Welcome, caller. Wipe your modem on the mat.',
    proj: 'I keep the old machines alive. Have you been down to the Archive? Under the lounge rug. Bring a light.',
    ask: { grue: 'Gary? Reformed. Runs the soldering station in the Archive now. Bring him a coffee.', games: 'The cabinet in the sandbox holds games made right here. More slots open as people build them.', light: 'There\'s a work light on the workshop pegboard.' },
    lines: ['Back in my day the modem sang to you.', 'The Archive is under the lounge rug. Bring a light.'] },
  { id: 'ama', name: 'Ama', role: 'greeter', home: 'lobby', tags: ['design', 'civic', 'writing'], now: 'asking newcomers what brought them in',
    hi: 'First time? Everyone in here is made up except you. In a good way.',
    proj: 'I ask people why they come back to places. The answer is usually: someone said hi.',
    ask: { clubhouse: 'A third place. Not home, not work. Somewhere you go just because.', nearify: 'Nearify is real and lives at its own address. I\'m a character, so I can\'t introduce you to anyone real. Type [[NEARIFY|nearify]].' },
    lines: ['Users don\'t read. Users scan. Users pet the cat.', 'What would make you come back tomorrow?'] },
  { id: 'leo', name: 'Leo', role: 'synth builder', home: 'lounge', tags: ['music', 'hardware', 'print3d'], now: 'looking for a drummer who codes', away: true,
    hi: 'You don\'t happen to drum, do you? And code?',
    proj: 'The jukebox is mine. Four original electronic soundtracks from the Sandbox Sound Lab.',
    ask: { jukebox: 'Generative. It knows what time it is. Late nights get slower.', theremin: 'Out of tune on purpose.' },
    lines: ['This jukebox is generative. Nobody hears the same song twice.', 'The theremin is out of tune on purpose.'] },
];
const byId = (id) => CHARACTERS.find((p) => p.id === id);
const N = (p) => p.name + CHARACTER_MARK;

const DRINKS = [
  ['lowcountry latte', 'honey, oat milk, porch energy'],
  ['segfault espresso', 'one shot, core dumped'],
  ['rainbow row cold brew', 'layered, pastel, unreasonably photogenic'],
  ['pluff mud mocha', 'dark and rich, smells faintly of low tide (affectionately)'],
  ['sweet tea', 'it is Charleston. obviously.'],
];
const LOST = [
  ['red sneaker', 'one red sneaker with an NFC tag in the laces', 'june'],
  ['bag of resistors', 'a sandwich bag of resistors labelled "DO NOT"', 'maya'],
  ['cassette', 'a cassette tape: "modem sounds vol. 2"', 'bit'],
  ['sketchbook', 'a sketchbook of tide charts drawn as flowers', 'rosa'],
  ['notebook', 'a notebook titled "Pitch #14 (the good one)"', 'theo'],
  ['guitar pick', 'a guitar pick printed with "git push --force"', 'leo'],
];
const LOST_STORIES = {
  lost0: { topic: 'sneaker', returned: 'June◇ turns the sneaker over. The NFC tag still points to a tiny modem recording Bit◇ gave her. "I was going to make it play when someone came through the door."', followup: 'June◇ grins. "Bit◇ says the recording is from the first night this place opened. I think he made that up, but I like the story."' },
  lost1: { topic: 'resistors', returned: 'Maya◇ checks the bag. "These are the parts for the tide sensor. Dev◇ sorted them with me, then labelled half of them as possibly capacitors. We are not letting the bot near the soldering iron."', followup: 'Maya◇ lays out a little circuit sketch. "The sensor is still pretend, but the problem is real: salt water and old brick make radio difficult. Dev◇ is helping me think it through."' },
  lost2: { topic: 'cassette', returned: 'Bit◇ holds the cassette up to the light. "That squeal at the start? Rosa◇ sampled it for the copper-thread instrument. She said it sounded like the harbor at night."', followup: 'Bit◇ taps the cassette case. "Rosa◇ has the musical version. I keep the original because every place should remember how it sounded when it began."' },
  lost3: { topic: 'sketchbook', returned: 'Rosa◇ opens the sketchbook to a page of tide-chart flowers. In the margin, Leo◇ has drawn a tiny melody. "He said it was a joke. Then he played it for three hours."', followup: 'Rosa◇ points to the margin. "Leo◇ turned that little scribble into a melody for the copper-thread basket. We still disagree about whether it sounds like water or a modem."' },
  lost4: { topic: 'notebook', returned: 'Theo◇ flips to the last page. It is not a pitch. It is a list of people he owes coffee. "I think I was trying to build a company when what I really wanted was a reason to invite people over."', followup: 'Theo◇ laughs. "Pitch fourteen was the first one with no slides. Just a porch, a question, and someone willing to listen. Still my favorite."' },
  lost5: { topic: 'pick', returned: 'Leo◇ turns the guitar pick over. A tiny wave is carved into the back. "Rosa◇ did that before our first jam. She claims it is a waveform. I say it is the harbor. We have not settled it."', followup: 'Leo◇ plucks a quiet chord. "Rosa◇ carved that wave before we made the copper-thread instrument. I think she was already hearing the song before either of us knew it."' },
};
export const TREASURES = ['lanyard', 'bridge', 'pineapple', 'modem', 'coil'];
export const AWARDS = {
  lanyard_f: 5, bridge_f: 5, pineapple_f: 5, modem_f: 5, coil_f: 5,
  lanyard_c: 10, bridge_c: 10, pineapple_c: 10, modem_c: 10, coil_c: 10,
  coffee: 5, gift: 10, return: 10, spark: 5, idea: 5, stool: 5, sign: 3, cat: 3, rug: 5, cellar: 5, roof: 3,
  mural: 5, wave: 2, talk: 3, answer: 3, grue: 10, cutters: 5, duck: 2, button: 2, hammock: 3, host: 2, theremin: 2,
  board: 3, needs: 3, doors: 2, feedback: 2, rainbow: 10, tides: 10,
};
export const MAX_POINTS = Object.values(AWARDS).reduce((a, b) => a + b, 0);
const PRINT_MS = 150000;


export function freshState(now) {
  return { v: 1, name: null, tags: [], room: 'porch', moves: 0, pts: {}, yarn: {}, flags: {}, loc: {}, npc: {}, paint: 0,
    guest: [], answers: [], ideas: [], returned: [], mural: MURAL_SEED.slice(), muralTouched: [], t0: now, verbose: true, cat: 'lounge' };
}

/* ---------------------------------------------------------------- game */

export function createGame({ io, store, real, random = Math.random, now = () => Date.now(), clockHour }) {
  const pick = (a) => a[Math.floor(random() * a.length)];
  const hourET = clockHour || (() => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date(now()))) % 24);
  const dayPart = () => { const h = hourET(); return h >= 18 || h < 6 ? 'night' : h >= 16 ? 'dusk' : 'day'; };

  // A saved adventure, made safe to play: unknown or damaged parts fall back to a fresh game's.
  function normalize(saved) {
    const base = freshState(now());
    const st = Object.assign(base, saved && typeof saved === 'object' && saved.v === 1 ? saved : {});
    for (const k of ['pts', 'yarn', 'flags', 'loc', 'npc']) if (!st[k] || typeof st[k] !== 'object' || Array.isArray(st[k])) st[k] = {};
    for (const k of ['tags', 'guest', 'answers', 'ideas', 'returned', 'postcards']) if (!Array.isArray(st[k])) st[k] = [];
    if (!st.backroom || typeof st.backroom !== 'object' || st.backroom.v !== 1 || !Array.isArray(st.backroom.seats)) st.backroom = null;
    st.postcards = st.postcards.filter((c) => c && typeof c.room === 'string' && typeof c.month === 'string' && Array.isArray(c.with)).slice(-12);
    if (!ROOMS[st.room]) st.room = 'porch';
    if (!Number.isFinite(st.moves)) st.moves = 0;
    if (typeof st.name !== 'string' || !st.name) st.name = null;
    // Map legacy coordinates and count only real painted cells, not migrated
    // borders or Rosa's starter artwork. New template selection is unscored.
    st.muralTouched = migrateTouches(st.mural, saved?.v === 1 ? saved.muralTouched : []);
    st.mural = normalizeMural(st.mural);
    st.paint = Math.max(st.muralTouched.length, st.pts.mural || st.flags.coil ? 3 : 0);
    CHARACTERS.forEach((p) => { if (!st.npc[p.id] || !(st.npc[p.id].room === 'away' || ROOMS[st.npc[p.id].room])) st.npc[p.id] = { room: p.away ? 'away' : p.home }; });
    if (!ROOMS[st.cat]) st.cat = 'lounge';
    return st;
  }
  let S; // the adventure; set once the rooms below exist
  let mode = 'name';
  let last = '';
  let commandSerial = 0; // late character discoveries must not interrupt a newer conversation

  const out = (text, cls) => io.print({ kind: 'text', text, cls });
  const rich = (parts, cls) => io.print({ kind: 'rich', parts, cls });
  // Save after every action. If another tab saved a newer adventure meanwhile, take that one instead of overwriting it.
  function save() {
    const r = store.save(S);
    if (r && r.newer) adopt(r.newer, 'Your adventure moved on in another tab, so this one caught up.');
    return r;
  }
  function adopt(saved, message) {
    commandSerial++;
    S = normalize(saved);
    last = '';
    mode = S.name ? 'normal' : 'name';
    if (message) out(message, 'amb');
    if (S.name) { out(`Welcome back, ${S.name}. Score: ${score()} of ${MAX_POINTS}. Rank: ${rank()}.`); arrival(); } else boot();
  }
  const rOf = (p) => S.npc[p.id].room;
  const here = () => CHARACTERS.filter((p) => rOf(p) === S.room);
  const score = () => Object.keys(S.pts).reduce((a, k) => a + (AWARDS[k] || 0), 0);
  const rank = () => { const p = score() / MAX_POINTS; return p >= 1 ? 'Legend of the Lowcountry' : p > 0.8 ? 'Sysop' : p > 0.6 ? 'Hacker' : p > 0.4 ? 'Tinkerer' : p > 0.2 ? 'Regular' : p > 0.05 ? 'Doorway Dweller' : 'Lurker'; };
  function award(k) { if (S.pts[k] || !AWARDS[k]) return; S.pts[k] = 1; out(`[Your score went up by ${AWARDS[k]}.]`, 'amb'); io.sound && io.sound('ding'); }
  function yarn(id, amt, note) {
    const t = S.yarn[id] || (S.yarn[id] = { w: 0, n: [] });
    t.w += amt; t.n.unshift(note); t.n = t.n.slice(0, 4);
  }
  const printPct = () => Math.min(1, (now() - (S.flags.print0 || (S.flags.print0 = S.t0 - 60000))) / PRINT_MS);
  const lit = () => !ROOMS[S.room].dark || (S.flags.lit && where('worklight') === 'me');

  /* ---- rooms */
  const ROOMS = {
    porch: { name: 'Front Porch', exits: { n: 'lobby', in: 'lobby' },
      d: () => 'You are on the front porch of an old brick warehouse on a side street in Charleston. The porch {ceiling} is painted haint blue, the way porch ceilings here always are. A {swing} creaks in a breeze off the harbor. A worn {doormat} says HI, HACKER. The {door} to the north is propped open with a brick. Today\'s {newspaper} sticks out of a green {mailbox} by the steps.' },
    lobby: { name: 'The Lobby', exits: { s: 'porch', out: 'porch', w: 'lounge', e: 'workshop', n: 'sandbox' },
      d: () => 'A checkerboard-tiled lobby with a long red runner. At the {member desk} sits {HOST}, a beige CRT with a pixel face, beside a brass bell. Ask HOST where to begin, or ring the bell for every member service. A leather {guestbook} lies open on a lectern. The cork {bulletin board} carries the real CharlestonHacks calendar. A cardboard {box} labelled LOST + FOUND sits in a corner, and a glass {trophy case} celebrates real member milestones. A small {souvenir shelf} holds fictional artifacts. A {swag rack} holds sample tees up for a vote. The lounge is west, the workshop east, the sandbox north, the porch south.' },
    lounge: { name: 'The Lounge', exits: { e: 'lobby', n: 'sandbox', d: () => (S.flags.trap ? 'cellar' : null) },
      d: () => `Pine floorboards, two teal {couches} facing each other, and a big oval {rug} that has seen things. Behind a counter, {Kettle}, a slightly sentient espresso machine, sighs steam. A {jukebox} glows in the corner, and a little wall {speaker} crackles with the Discord. On the wall is a cork {yarn wall}, and a {question card} sits on the table. In the corner, a green {terminal} ${io.guestbook ? 'glows with the community Guestbook.' : 'is labelled "CharlestonHacks BBS: the real one."'} A tall {bookshelf} leans against the back wall${S.backroom && S.backroom.done ? '; behind it, the Back Room is open now' : ', and a cool draft comes from behind it'}. [[THE LANTERN HOUR →|lantern hour]]${S.flags.rug ? ' The rug is rolled back, revealing a ' + (S.flags.trap ? 'open {trap door} with a ladder leading down into darkness.' : 'closed {trap door}.') : ''} The lobby is east, the sandbox north.` },
    workshop: { name: 'The Workshop', exits: { w: 'lobby', n: 'sandbox' },
      d: () => 'Concrete floor, hazard tape, the smell of flux. Four {workbenches} hold the characters\' half-finished things under a {hackathon banner}. A {3D printer} whirs inside a taped-off square. The {Spark Machine}, a 1950s slot machine with opinions, squats in the corner. A {pegboard} holds tools and real index cards pinned up from Innovation Engine. Beside it, a cork {project board} waits for whatever the brass {pneumatic tube} (labelled INNOVATION ENGINE) delivers. West is the lobby; north is the sandbox.' },
    sandbox: { name: 'The Sandbox', exits: { s: 'lobby', sw: 'lounge', se: 'workshop', u: 'roof' },
      d: () => 'A long, dim playroom under a neon grid. One whole wall is a glowing pixel {mural} with Rosa◇’s painting tools. A wood-panelled {game cabinet} glows with the words MADE IN THE CLUBHOUSE. There\'s a {theremin}, a {ball pit} with a rubber {duck} in it, and on a pedestal a big red {button} with no label. A {lab shelf} holds the real experiments, an old {projector} points at a sheet, and avatar cards lie face down on a {card table}. An iron {ladder} leads up to the roof. South is the lobby, southwest the lounge, southeast the workshop.' },
    roof: { name: 'The Roof', exits: { d: 'sandbox' },
      d: () => { const t = dayPart(); return `You climb out onto a flat tar roof. ${t === 'night' ? 'The steeples are lit against a deep blue sky, and far off the Ravenel Bridge glows like a harp.' : t === 'dusk' ? 'The sun is going down behind the steeples, turning the harbor pink and gold.' : 'Below, the harbor glitters, and the Ravenel Bridge stretches pale across the Cooper.'} A {hammock} hangs between two vent pipes. A copper {weathervane} spins on the peak${where('pineapple') === 'vane' ? ', topped with a golden pineapple' : ''}. A {pocket radio} sits on the ledge. The ladder leads down.`; } },
    cellar: { name: 'The Archive', dark: true, exits: { u: 'lounge' },
      d: () => 'A low brick cellar lit by your work light: a hackerspace from 1994, preserved. Beige {towers} hum on folding tables. At a soldering station sits a {grue} in reading glasses. It appears to have been reformed. A ladder leads up.' },
  };
  const ROOM_ORDER = ['sandbox', 'roof', 'lounge', 'lobby', 'workshop', 'cellar', 'porch'];
  S = normalize(store.load());
  mode = S.name ? 'normal' : 'name';

  /* ---- objects (fixed: part of the building) */
  const O = {
    ceiling: { n: ['ceiling'], at: 'porch', fixed: 1, x: 'Haint blue: a pale blue-green meant to fool spirits into thinking it\'s water or sky. It also fools wasps.' },
    swing: { n: ['swing', 'porch swing'], at: 'porch', fixed: 1, x: 'A slatted porch swing. People have decided big things on this swing. [[SIT ON SWING|sit on swing]].' },
    doormat: { n: ['doormat', 'mat'], at: 'porch', fixed: 1, x: () => 'A bristly doormat reading HI, HACKER.' + (S.flags.mat ? '' : ' One corner is lumpy.') },
    mailbox: { n: ['mailbox', 'green mailbox', 'letters'], at: 'porch', fixed: 1, x: () => { serviceDoor('mailbox'); return null; } },
    newspaper: { n: ['newspaper', 'paper', 'news'], at: 'porch', fixed: 1, x: () => { readNews(); return null; } },
    door: { n: ['door', 'front door'], at: 'porch', fixed: 1, x: 'A heavy door propped open with a brick. Nobody remembers it ever being closed.' },
    lanyard: { n: ['lanyard', 'badge'], at: 'hidden', treasure: 1, x: 'A faded conference lanyard: CHARLESTON HACKER MEET 1989. A prop, but a lovely one.' },
    host: { n: ['host', 'crt', 'desk'], at: 'lobby', fixed: 1, x: 'HOST is the lobby terminal and the personality behind the Member Desk. [[TALK TO HOST|talk to host]] for guidance or [[MEMBER SERVICES|desk]] for direct access.' },
    memberdesk: { n: ['member desk', 'front desk', 'bell', 'brass bell'], at: 'lobby', fixed: 1, x: () => { openDesk(); return null; } },
    swagrack: { n: ['swag rack', 'rack', 'tees', 'swag'], at: 'lobby', fixed: 1, x: () => { serviceDoor('swag'); return null; } },
    guestbook: { n: ['guestbook', 'book', 'lectern'], at: 'lobby', fixed: 1, x: () => (io.guestbook
      ? 'A coffee-ringed leather guestbook. The front pages are the real community Guestbook: what members write here is kept for the community. [[OPEN THE GUESTBOOK|guestbook]] [[SIGN IT|sign guestbook]]\nThe back pages hold the characters\' old entries and margin doodles from this browser: [[READ THE OLD PAGES|old pages]]'
      : 'A coffee-ringed leather guestbook. [[READ GUESTBOOK|read guestbook]] or [[SIGN GUESTBOOK|sign guestbook]]. What you write stays in this browser.') },
    board: { n: ['bulletin board', 'board', 'calendar', 'flyers', 'events'], at: 'lobby', fixed: 1, x: () => { readEvents(); return null; } },
    box: { n: ['box', 'lost and found', 'lost + found'], at: 'lobby', fixed: 1, x: () => { const waiting = LOST.filter((_, i) => where('lost' + i) === 'hidden').length; const outThere = LOST.filter((_, i) => where('lost' + i) !== 'hidden' && where('lost' + i) !== 'gone').length; return `A cardboard box labelled LOST + FOUND. ${waiting ? `${waiting} ${waiting === 1 ? 'item is' : 'items are'} still waiting here. ` : ''}${outThere ? `${outThere} ${outThere === 1 ? 'item is' : 'items are'} out in the Clubhouse, waiting to find its owner. ` : ''}${!waiting && !outThere ? 'The old objects have all found their owners. ' : ''}Under them is a shallow wooden tray with four compartments: a folded note, a brass key, an unfinished piece and a glass marble. [[SEARCH BOX|search box]] or [[LOOK FOR SOMETHING UNCLAIMED|unclaimed]].`; } },
    case: { n: ['trophy case', 'case', 'trophies'], at: 'lobby', fixed: 1, x: () => { showTrophies(); return null; } },
    souvenirs: { n: ['souvenir shelf', 'shelf', 'souvenirs', 'prop shelf'], at: 'lobby', fixed: 1, x: () => { const t = TREASURES.filter((id) => where(id) === 'case'); return `A shelf of fictional souvenirs. ${t.length ? 'On it: ' + t.map((id) => O[id].n[0]).join(', ') + '.' : 'Empty, waiting.'} Use PUT (thing) ON SHELF. These are game objects, not real trophies.`; } },
    couches: { n: ['couch', 'couches', 'sofa'], at: 'lounge', fixed: 1, x: 'Two teal couches, deeply comfortable. [[SIT ON COUCH|sit on couch]].' },
    rug: { n: ['rug', 'carpet'], at: 'lounge', fixed: 1, x: () => (S.flags.rug ? 'The rug is rolled back against a couch.' : 'A big oval rug, red with a gold border. One edge curls up, as if it has been lifted many times.') },
    trapdoor: { n: ['trap door', 'trapdoor', 'hatch'], at: 'lounge', fixed: 1, hide: () => !S.flags.rug, x: () => (S.flags.trap ? 'Open. A ladder leads down into the dark.' : 'A wooden trap door with an iron ring. Closed.') },
    kettle: { n: ['kettle', 'espresso machine', 'counter', 'menu'], at: 'lounge', fixed: 1, x: 'A chrome espresso machine with two pressure gauges like eyes. Everything is free, and imaginary. [[ORDER|order]].' },
    jukebox: { n: ['jukebox', 'music'], at: 'lounge', fixed: 1, x: 'Four original electronic soundtracks from the Sandbox Sound Lab. [[PLAY JUKEBOX|play jukebox]].' },
    speaker: { n: ['speaker', 'wall speaker', 'discord'], at: 'lounge', fixed: 1, x: () => { serviceDoor('discord'); return null; } },
    yarnwall: { n: ['yarn wall', 'yarn', 'polaroids'], at: 'lounge', fixed: 1, x: () => { if (io.yarnwall) { io.yarnwall.open('object'); return 'You step up to the corkboard.'; } return yarnText(); } },
    card: { n: ['question card', 'card', 'question', 'table'], at: 'lounge', fixed: 1, x: () => cardText() },
    terminal: { n: ['terminal', 'bbs', 'green terminal'], at: 'lounge', fixed: 1, x: () => { bbsDoor(); return null; } },
    bookshelf: { n: ['bookshelf', 'shelf of books', 'books', 'draft'], at: 'lounge', fixed: 1, x: () => { lanternInvite(); return null; } },
    benches: { n: ['workbench', 'workbenches', 'bench', 'benches'], at: 'workshop', fixed: 1, x: () => benchText() },
    printer: { n: ['3d printer', 'printer'], at: 'workshop', fixed: 1, x: () => { const p = printPct(); return p < 1 ? `Printing a tiny Ravenel Bridge, one layer at a time. ${Math.round(p * 100)}% done. Soothing to [[WAIT|wait]] and watch.` : (where('bridge') === 'printer' ? 'Finished. A tiny Ravenel Bridge sits on the bed, still warm.' : 'The bed is empty. The next job is queued.'); } },
    bridge: { n: ['tiny bridge', 'bridge', 'ravenel bridge'], at: 'printer', treasure: 1, x: 'A palm-sized Ravenel Bridge in pale grey plastic, every cable printed.' },
    spark: { n: ['spark machine', 'slot machine', 'lever', 'spark'], at: 'workshop', fixed: 1, x: 'Three reels and a lever. PULL FOR AN IDEA. The ideas are random; what you do with them is real. [[PULL LEVER|pull lever]].' },
    pegboard: { n: ['pegboard', 'index cards', 'cards', 'needs'], at: 'workshop', fixed: 1, x: () => { readNeeds(); return where('screwdriver') === 'workshop' || where('worklight') === 'workshop' ? `Among the tools hang ${[where('screwdriver') === 'workshop' ? 'a yellow {screwdriver}' : '', where('worklight') === 'workshop' ? 'a rechargeable {work light}' : ''].filter(Boolean).join(' and ')}.` : null; } },
    tube: { n: ['pneumatic tube', 'tube', 'innovation engine', 'engine'], at: 'workshop', fixed: 1, x: () => { engineDoor(); return null; } },
    banner: { n: ['hackathon banner', 'banner', 'hackathon'], at: 'workshop', fixed: 1, x: () => { serviceDoor('hackathon'); return null; } },
    projectboard: { n: ['project board', 'cork board', 'corkboard'], at: 'workshop', fixed: 1, x: () => { if (io.workshop) io.workshop.command('projects', 'projects'); else engineDoor(); return null; } },
    screwdriver: { n: ['screwdriver'], at: 'workshop', quiet: 1, x: 'A yellow-handled flathead.' },
    worklight: { n: ['work light', 'light', 'lamp', 'flashlight'], at: 'workshop', quiet: 1, x: () => 'A chunky rechargeable work light, currently ' + (S.flags.lit ? 'on.' : 'off.') },
    mural: { n: ['mural', 'wall', 'pixels', 'mural studio'], at: 'sandbox', fixed: 1, x: () => { openMural(); return null; } },
    cabinet: { n: ['game cabinet', 'cabinet', 'arcade', 'games', 'shelf'], at: 'sandbox', fixed: 1, x: () => { cabinetMenu(); return null; } },
    labshelf: { n: ['lab shelf', 'experiments', 'sandbox experiments'], at: 'sandbox', fixed: 1, x: () => { serviceDoor('lab'); return null; } },
    projector: { n: ['projector', 'sheet', 'hacker theater', 'theater'], at: 'sandbox', fixed: 1, x: () => { serviceDoor('theater'); return null; } },
    cardtable: { n: ['card table', 'avatar cards', 'avatar game', 'matching game'], at: 'sandbox', fixed: 1, x: () => { serviceDoor('avatarGame'); return null; } },
    theremin: { n: ['theremin', 'theramin', 'sound lab', 'rhythm machine'], at: 'sandbox', fixed: 1, x: 'A wooden theremin with two antennas. You control pitch and volume, without touching a string. A synth and backing-track machine turn it into the Sandbox Sound Lab. [[PLAY THEREMIN|play theremin]].' },
    pit: { n: ['ball pit', 'pit', 'balls'], at: 'sandbox', fixed: 1, x: 'Chest-deep plastic balls in every color. Things get lost in here. [[SEARCH PIT|search pit]].' },
    duck: { n: ['duck', 'rubber duck'], at: 'sandbox', fixed: 1, x: 'A rubber duck. It has debugged more code than anyone. [[TALK TO DUCK|talk to duck]].' },
    button: { n: ['button', 'red button', 'pedestal'], at: 'sandbox', fixed: 1, x: 'A big red button. No label. [[PUSH BUTTON|push button]].' },
    ladder: { n: ['ladder'], at: 'sandbox', fixed: 1, x: 'An iron ladder [[up|u]] to a roof hatch.' },
    hammock: { n: ['hammock'], at: 'roof', fixed: 1, x: 'A striped hammock. A very good place to do nothing. [[LIE IN HAMMOCK|lie in hammock]].' },
    vane: { n: ['weathervane', 'vane'], at: 'roof', fixed: 1, x: () => (where('pineapple') === 'vane' ? 'A copper weathervane topped with a golden pineapple, the old Southern sign of welcome. Held on by a single screw.' : 'A copper weathervane, now pointing nowhere in particular.') },
    radio: { n: ['pocket radio', 'radio'], at: 'roof', fixed: 1, x: () => { nearifyDoor(); return null; } },
    pineapple: { n: ['golden pineapple', 'pineapple'], at: 'vane', treasure: 1, x: 'A heavy golden pineapple. A pineapple by the door means you\'re welcome.' },
    towers: { n: ['towers', 'computers'], at: 'cellar', fixed: 1, x: 'Beige towers and a shelf of modems from every decade.' },
    grue: { n: ['grue', 'gary'], at: 'cellar', fixed: 1, x: 'Large, dark, mostly teeth, holding a soldering iron delicately. Name tag: HELLO MY NAME IS GARY. A character, like everyone down here.' },
    modem: { n: ['jeweled modem', 'modem'], at: 'cellar', treasure: 1, x: 'An acoustic-coupler modem set with sea glass and mother-of-pearl.' },
    coil: { n: ['copper coil', 'coil'], at: 'hidden', treasure: 1, x: 'A coil of grass woven with copper thread. It hums when you touch it.' },
    cutters: { n: ['flush cutters', 'cutters'], at: 'hidden', x: 'The good flush cutters. Maya◇ has been looking for these.' },
  };
  LOST.forEach(([n, d, o], i) => {
    const aliases = { cassette: ['cassette tape'], sketchbook: ['sketch book'], notebook: ['note book'] };
    O['lost' + i] = { n: [n, ...(aliases[n] || [])], at: 'hidden', owner: o, x: cap(d) + '.' };
  });
  DRINKS.forEach(([n, d], i) => { O['drink' + i] = { n: [n, 'drink', ...['coffee', 'tea', 'latte', 'espresso', 'mocha', 'brew'].filter((w) => n.includes(w))], at: 'gone', drink: 1, x: cap(n) + ': ' + d + '.' }; });
  function where(id) { return S.loc[id] || O[id].at; }
  const put = (id, l) => { S.loc[id] = l; };
  function visible() {
    const v = [];
    for (const id in O) {
      if (O[id].hide && O[id].hide()) continue;
      const w = where(id);
      if (w === S.room || w === 'me') v.push(id);
      else if (w === 'printer' && S.room === 'workshop' && printPct() >= 1) v.push(id);
      else if (w === 'vane' && S.room === 'roof') v.push(id);
    }
    return v;
  }
  function findObj(words, pool = visible()) {
    words = words.trim(); if (!words) return null;
    let best = null; let bl = 0;
    for (const id of pool) for (const n of O[id].n) {
      if ((words === n || new RegExp('(^|\\s)' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|\\s)').test(words)) && n.length > bl) { best = id; bl = n.length; }
    }
    return best;
  }
  function findChar(words) { const w = words.toLowerCase(); return CHARACTERS.find((p) => new RegExp('(^|\\s)' + p.id + '($|\\s)').test(w)) || null; }

  // Lost objects are fictional story items. Expose the next valid action
  // rather than requiring visitors to guess a verb or decipher a single initial.
  function lostNamed(name) {
    return Object.keys(O).find(id => O[id].owner && O[id].n.includes(name)) || null;
  }
  function lostActions(id) {
    const name = O[id].n[0], owner = byId(O[id].owner), room = rOf(owner);
    if (where(id) !== 'me') {
      out(`[[Take ${name}|take ${name}]] and return it to ${N(owner)}.`, 'amb');
    } else if (room === S.room) {
      out(`${N(owner)} is here. [[Return ${name} to ${owner.name}|give ${name} to ${owner.id}]].`, 'amb');
    } else if (room === 'away') {
      out(`${N(owner)} is out for now. Keep the ${name} safe and check [[who is here|who]] later.`, 'amb');
    } else {
      out(`${N(owner)} was last seen in ${ROOMS[room].name.toLowerCase()}. [[Find ${owner.name}|follow ${owner.id}]].`, 'amb');
    }
  }
  function inspectLost(id) {
    if (!lit()) { out("It's too dark to see."); return false; }
    if (!visible().includes(id)) { out("You don't see that here."); return false; }
    const owner = byId(O[id].owner);
    out(O[id].x + (id === 'lost3' ? ' The pages turn rising and falling tides into flower petals. A few penciled musical notes curl around one stem.' : ''));
    out(`A tag marked ${owner.name[0]} points to ${N(owner)}. This is a misplaced item from Lost + Found.`);
    lostActions(id);
    return false;
  }
  function returnLost(id) {
    if (where(id) !== 'me') {
      if (S.returned.includes(id) && where(id) === 'gone') { out(`You already returned the ${O[id].n[0]}.`); return false; }
      if (lit() && visible().includes(id)) { out(`Pick up the ${O[id].n[0]} first.`); lostActions(id); return false; }
      out("You don't have that."); return false;
    }
    if (rOf(byId(O[id].owner)) !== S.room) { lostActions(id); return false; }
    return give(O[id].n[0], O[id].owner);
  }
  function nearbyLostReturns() {
    if (!lit()) return;
    Object.keys(O).filter(id => O[id].owner && where(id) === 'me' && rOf(byId(O[id].owner)) === S.room).forEach(lostActions);
  }

  /* ---- real-world doors (links only, never data reads) */
  function door(id, label) { return `((${label || DOORS[id].label}|${id}))`; }
  function bbsDoor() {
    if (io.guestbook) { // the terminal (and BBS, from anywhere) opens the Guestbook here: the community's kept conversation
      out('The terminal hums and opens the Guestbook: the community\'s kept conversation.', 'amb');
      io.guestbook.command('guestbook', 'guestbook');
    } else {
      if (S.room !== 'lounge') { out('The BBS terminal is in the lounge.', 'amb'); enter('lounge'); }
      out('The terminal is a door to the real CharlestonHacks BBS. Everyone you meet there is a real community member, and the BBS keeps its own rules: sign-in, membership, moderation and who can read history. The Clubhouse doesn\'t read or show any of its messages.');
      out('Open ' + door('bbs') + ' in a new tab.');
    }
    award('doors');
  }
  /* ---- member services (desk.js): each one also has a place in the building, and works from anywhere */
  const SERVICE_TEXT = {
    news: () => readNews(),
    mailbox: () => out(`The mailbox takes real letters. ${door('newsletter', 'Get the newsletter')} · ${door('donate', 'Sponsor or donate')} · ${door('email', 'Email hello@charlestonhacks.com')}\nFollow along: ${door('linkedin', 'LinkedIn')} · ${door('instagram', 'Instagram')} · ${door('facebook', 'Facebook')}`),
    swag: () => out(`Sample tees on hangers, each with a tally card. The vote is real: ${door('swag', 'Open Swag Vote')}.`),
    discord: () => out(`The speaker carries the real CharlestonHacks Discord, with its own sign-in and rules. The Clubhouse doesn't read it. ${door('discord', 'Open Discord')}.`),
    hackathon: () => out(`The banner says IE HACKATHON in iron-on letters, left over from a MedTech hackathon with MUSC. Its project page is real but run outside CharlestonHacks: ${door('hackathon', 'Open the Hackathon Innovation Engine')}.`),
    lab: () => out(`Jars of half-finished ideas, labelled by hand. These are CharlestonHacks' real experiments and prototypes: ${door('lab', 'Open Sandbox experiments')}.`),
    theater: () => out(`The projector clicks on and throws a title card onto the sheet: HACKER THEATER. It's the real control room from that night's show, kept for the record: ${door('theater', 'Open the Hacker Theater control room')}.`),
    avatarGame: () => out(`Avatar cards, face down, in pairs somewhere. The real game is on the site: ${door('avatarGame', 'Play the Avatar Matching Game')}.`),
    posters: () => out(`Every CharlestonHacks event poster, dated: ${door('posters', 'Open the poster archive')} · ${door('meetup', 'All events on Meetup')}.`),
  };
  function serviceDoor(id) { SERVICE_TEXT[id](); award('doors'); }
  const SERVICE_WORDS = {
    news: /^(news|read news|read newspaper|newspaper)$/, mailbox: /^(newsletter|subscribe|donate|donations|sponsor|sponsorship|support|contact|email|social|follow)$/,
    swag: /^(swag|swag vote|vote swag)$/, discord: /^discord$/, hackathon: /^(hackathon|ie hackathon)$/, lab: /^(experiments|sandbox experiments|lab)$/,
    theater: /^(theater|theatre|hacker theater|hacker theatre)$/, avatarGame: /^(avatar game|matching game|avatar matching game|card game)$/, posters: /^(posters|poster archive|poster)$/,
  };
  function openDesk(view = 'services', intent = null) {
    if (io.desk) {
      io.desk.open(view, intent);
      out(view === 'guide' ? 'HOST’s pixel face brightens. "What brings you to the Clubhouse today?"' : 'You ring the brass bell. HOST slides the member desk across: every member service, one tap each. (Close it to come back here.)', 'amb');
    }
    else out(`Member services: ${door('ieWorkspace', 'Innovation Engine')} · ${door('bbs', 'Community Chat')} · ${door('discord', 'Discord')} · ${door('nearify', 'Nearify')} · ${door('news', 'News')} · ${door('posters', 'Posters')}`);
  }

  function feedback() {
    out('EARLY ACCESS', 'room');
    out('The Clubhouse is new and still changing. Tell us what delighted you, what confused you, or what you wish were here. Your adventure state is not sent with it.');
    out(`Email ${door('feedbackEmail')} or ${door('feedbackIssue')}. Email shows your address to CharlestonHacks; an issue is public on GitHub.`);
    award('feedback');
    return false;
  }
  function engineDoor() {
    out('The brass tube hisses. It runs straight to the real Innovation Engine, where projects, collaborators and team formation live under their own sign-in and permissions.');
    out(`Work in it with your member sign-in: ${door('ieWorkspace', 'Open your Innovation Engine workspace')}.`);
    if (io.workshop) io.workshop.menu();
    else out(`${door('ieProjects', 'Browse projects')} · ${door('ieOpportunities', 'Opportunities')} · ${door('ie', 'Open Innovation Engine')}`);
    out('Got an idea? NEW PROJECT starts an idea card, or pull the Spark Machine lever. Nothing reaches Innovation Engine until you confirm.', 'amb');
    award('doors');
  }
  function nearifyDoor() {
    out('POCKET RADIO · NEARIFY', 'room');
    out('You turn the dial. Three frequencies, each a way to carry a real-world encounter forward.');
    out(`INTRODUCE YOURSELF — ${door('nearifyCard')}. Prepare your own card before meeting someone.`);
    out(`MAKE A CONNECTION — ${door('nearifyScan')} or ${door('nearifyShowQR')}. When you meet someone in person, exchange a QR code and choose whether to connect.`);
    out(`RECONNECT — ${door('nearifyMet')} · ${door('nearifyConnections')}. Remember where you met and follow up in Nearify.`);
    out('All three frequencies open the real Nearify web app. Nearify handles any sign-in, QR permissions and consent. If you choose to show your private trophies, the Clubhouse checks only whether an accepted connection exists in your authorized Nearify context. It never retrieves contacts or relationship details.', 'amb');
    award('doors');
  }
  function signIn() {
    const id = real.identity();
    if (id.state === 'member') { out(`You're signed in to CharlestonHacks as ${id.name}. The Clubhouse only shows this to you; your adventure still saves in this browser. [[SIGN OUT|sign out]]`); return; }
    if (id.state === 'checking') { out('HOST is still checking your sign-in. Try again in a moment.'); return; }
    if (id.state === 'visitor' || id.state === 'unknown') {
      out('The Clubhouse uses your existing CharlestonHacks account. There\'s nothing new to register. Sign in with the account you already use: [[GOOGLE|sign in google]] · [[GITHUB|sign in github]]. You\'ll come straight back to this room, with your progress.');
      return;
    }
    out('You\'re signed in to CharlestonHacks. [[SIGN OUT|sign out]]');
    if (id.state === 'no-profile') out('This account has no active CharlestonHacks member profile yet. Finish your profile in ' + door('ie', 'Innovation Engine') + '.', 'amb');
    if (id.state === 'disabled') out('This account can\'t use member features. Contact CharlestonHacks if that seems wrong.', 'amb');
  }

  /* ---- real data readers */
  function readEvents() {
    if (S.room !== 'lobby') { out('The bulletin board is in the lobby.'); return false; }
    const ev = real.events();
    out('THE BULLETIN BOARD · live from the CharlestonHacks calendar', 'room');
    if (ev.status === 'loading') { out('A volunteer is still pinning up today\'s flyers. Give it a few seconds, then [[READ BOARD|read board]] again.'); return false; }
    if (ev.status === 'unavailable' || (!ev.featured && !ev.others.length)) {
      out(ev.status === 'unavailable' ? 'The calendar couldn\'t be reached just now, so the board is blank rather than guessed.' : 'Nothing is scheduled right now.');
      out('See everything on ' + door('meetup', 'Meetup') + '.');
      return false;
    }
    const list = [ev.featured, ...ev.others].filter(Boolean).slice(0, 5);
    list.forEach((e) => {
      const parts = [`${e.isCharlestonHacks ? '★ ' : ''}${e.title}\n  ${e.when}${e.location ? ' · ' + e.location : ''}${e.badge ? ' · ' + e.badge : ''}\n  `];
      if (e.link) parts.push({ text: e.linkLabel + ' ↗', href: e.link });
      if (e.nearifyUrl && e.nearifyLabel) parts.push('  ', { text: e.nearifyLabel + ' ↗', href: e.nearifyUrl });
      rich(parts);
    });
    if (ev.status === 'partial') out('Some calendars couldn\'t be reached, so this list may be incomplete.', 'amb');
    out('★ marks CharlestonHacks events. These are real; RSVP happens on Meetup.', 'amb');
    award('board');
    return false;
  }
  function readNews() {
    const paper = real.news ? real.news() : { status: 'unavailable', items: [] };
    out('THE NEWSPAPER · from the CharlestonHacks news archive', 'room');
    if (paper.status === 'loading') { out('The ink is still drying. Try [[READ NEWSPAPER|read newspaper]] again in a moment.'); return; }
    if (paper.status === 'unavailable') {
      out('The archive couldn\'t be reached just now. Nothing has been guessed or filled in.');
      out('Open the ' + door('news', 'full news archive') + ' when you need it.');
      return;
    }
    if (!paper.items.length) {
      out('No stories are listed in the archive right now.');
      out('Open the ' + door('news', 'full news archive') + ' to browse.');
      return;
    }
    paper.items.slice(0, 5).forEach((story) => {
      const metadata = [story.publisher, story.date].filter(Boolean).join(' · ');
      rich([story.title + (metadata ? ' · ' + metadata + ' · ' : ' · '), { text: 'Read story ↗', href: story.url }]);
    });
    out('The full archive is still there: ' + door('news', 'CharlestonHacks News') + '.', 'amb');
    award('doors');
  }

  function showTrophies() {
    out('THE TROPHY CASE · real milestones', 'room');
    out('A glass display for real things you have done: a project created, a teammate accepted, a contribution completed, a mutual connection. Your own milestones are private; fictional souvenirs go on the shelf.', 'amb');
    if (io.trophies?.open) io.trophies.open();
    else out('Sign in and open your private Trophy Case in the side panel.');
    return false;
  }
  function pegboardPaths() {
    out('HAVE A PROBLEM TO SOLVE?', 'room');
    out('Publish a community need using ' + door('ieProjects', 'Innovation Engine Projects') + ' → Publish a community need. Your request can appear here once published.');
    out('Need a team? [[Open your Yarn Wall|yarn wall]] to reconnect with people you know, or [[find people by skill|skills]] to discover visible profiles.', 'amb');
  }
  function readNeeds() {
    out('THE PEGBOARD · real community problems looking for help', 'room');
    const render = (nd) => {
      if (nd.status === 'loading') { out('The cards are still arriving. Try reading the pegboard again in a moment.'); pegboardPaths(); return; }
      if (nd.status === 'unavailable') { out('Published needs could not be checked just now. [[Try again|read pegboard]].'); pegboardPaths(); return; }
      if (!nd.items.length) { out('No needs are published right now. Organizations publish them on Innovation Engine when they want help.'); pegboardPaths(); return; }
      nd.items.forEach((n) => {
        const parts = [`${n.title}${n.organization ? ' · ' + n.organization : ''}\n  ${n.summary}\n  ${n.capabilities.length ? 'Could use: ' + n.capabilities.join(', ') + '\n  ' : ''}`];
        parts.push({ text: n.actionLabel + ' ↗', href: n.actionUrl });
        if (n.capabilities.length) parts.push(' · ', { text: 'Find collaborators for these skills', skills: n.capabilities });
        rich(parts);
      });
      out('These are live, explicitly published requests. Respond on the publisher’s page; skill search is optional.', 'amb');
      award('needs');
      pegboardPaths();
    };
    if (!real.refreshNeeds) { render(real.needs()); return; }
    const serial = commandSerial;
    out('Checking for newly published and still-open needs…', 'amb');
    Promise.resolve().then(() => real.refreshNeeds()).then(() => {
      if (serial !== commandSerial || S.room !== 'workshop' || mode !== 'normal') return;
      render(real.needs());
      save();
    }, () => {
      if (serial === commandSerial && S.room === 'workshop' && mode === 'normal') render({ status: 'unavailable', items: [] });
    });
  }

  /* ---- describing */
  // Arrival is a short invitation; explicit LOOK remains the complete room inventory.
  function arrival() {
    if (!['porch', 'lounge'].includes(S.room) || S.flags.discoveryVerbose) { look(true); return; }
    out(ROOMS[S.room].name, 'room');
    if (S.room === 'porch') {
      out('A harbor breeze stirs the {swing} beneath a haint-blue ceiling. The {door} is propped open.');
    } else {
      out('Steam sighs from the espresso machine. Two teal {couches} face each other. A cool draft comes from the {bookshelf}.');
      if (S.flags.rug) out(S.flags.trap ? 'The rolled-back rug reveals an open {trap door}.' : 'The rolled-back rug reveals a closed {trap door}.');
    }
    realHere();
    out('[[Look around|look]] for the whole room.', 'amb');
    nearbyLostReturns(); exits();
  }
  function look(full = true) {
    const r = ROOMS[S.room];
    out(r.name, 'room');
    if (!lit()) { out('It is very dark. Somewhere close by, something hums a dial-up handshake. A grue would prefer you came back with a light.'); realHere(); return; }
    if (full || S.verbose) out(r.d());
    if (S.room !== 'lobby') out('The Member Desk is in the lobby. Type DESK to open it from anywhere in the Clubhouse.', 'amb');
    visible().filter((id) => !O[id].fixed && !O[id].quiet && where(id) === S.room).forEach((id) => out(`You see the {${O[id].n[0]}} here.`));
    visible().filter((id) => O[id].quiet && where(id) === S.room && S.room !== 'workshop').forEach((id) => out(`You see the {${O[id].n[0]}} here.`));
    here().forEach((p) => out(`[[${N(p)}|talk to ${p.id}]] is here, ${p.now}.`));
    nearbyLostReturns();
    realHere();
    if (S.cat === S.room) out(`Pixel${CHARACTER_MARK}, the clubhouse cat, is ${pick(['asleep on something warm', 'washing one paw with great focus', 'sitting exactly where you were about to put something'])}. [[Pet Pixel|pet cat]]?`);
    exits();
  }
  // Real members the server shows in this same room (opt-in, never saved). No invented activity.
  function realHere() { lookLines(presence(), S.room).forEach((parts) => rich(parts)); }
  const DIRNAME = { n: 'north', s: 'south', e: 'east', w: 'west', u: 'up', d: 'down', sw: 'southwest', se: 'southeast' };
  function exitList() { const ex = ROOMS[S.room].exits; return Object.keys(ex).filter((k) => DIRNAME[k] && (typeof ex[k] === 'function' ? ex[k]() : ex[k])); }
  function exits() { out('Exits: ' + exitList().map((k) => `[[${DIRNAME[k]}|${k}]]`).join(', '), 'amb'); }
  function yarnText() {
    const mine = Object.entries(S.yarn).sort((a, b) => N(byId(a[0])).localeCompare(N(byId(b[0]))));
    return 'Fictional character memories, kept in this browser. Open the Yarn Wall (YARN) for your real collaborators.\n' +
      (mine.length ? mine.map(([id, t]) => `  ${N(byId(id)).padEnd(6)} ${t.n.length ? '·' : ''}  last: ${t.n[0]}`).join('\n') : '  No red yarn yet.');
  }
  const TOPICS = [
    { q: 'What\'s the most cursed thing you\'ve ever plugged into a USB port?', a: [['maya', 'A soil moisture sensor. Inside a potato.'], ['bit', 'A 1989 modem through four adapters. It worked.']] },
    { q: 'If the clubhouse had a mascot that wasn\'t the cat, what would it be?', a: [['rosa', 'A heron. Patient, dramatic, excellent posture.'], ['leo', 'A pelican wearing headphones.']] },
    { q: 'What\'s something small you built that you\'re weirdly proud of?', a: [['june', 'A to-do app that deletes tasks you ignore for a week.'], ['dev', 'A doorbell that tells me the tide.']] },
  ];
  function cardText() {
    const t = TOPICS[(S.flags.topic || 0) % TOPICS.length];
    return `The card asks: "${t.q}"\nCharacters' answers, in pencil:\n${t.a.map(([id, x]) => '  ' + N(byId(id)) + ': ' + x).join('\n')}${S.answers.length ? '\n' + S.answers.slice(-3).map((x) => '  You: ' + x).join('\n') : ''}\n[[ANSWER|answer]] it, or [[FLIP CARD|flip card]].`;
  }
  const BENCH = [
    { name: 'Tide Line', crew: ['maya', 'dev'], d: 'pretend flood sensors that text before the water shows up' },
    { name: 'Copper Basket', crew: ['rosa', 'leo'], d: 'a woven basket that plays like an instrument' },
    { name: 'Porch', crew: ['theo', 'ama'], d: 'porch hours for neighbors' },
    { name: 'Door Game', crew: ['bit', 'june'], d: 'a text game for a pretend BBS' },
  ];
  function benchText() {
    return 'The characters\' benches (fictional projects):\n' + BENCH.map((b, i) => `  ${b.name.padEnd(14)} ${b.crew.map((id) => N(byId(id))).join(' & ')}: ${b.d}${S.flags['bench' + i] ? ' (you pulled up a stool)' : ''}`).join('\n') +
      '\n[[JOIN TIDE LINE|join tide line]] to pull up a stool. For real projects, use the {pneumatic tube}.';
  }

  /* ---- parser */
  const DIRS = { n: 'n', north: 'n', s: 's', south: 's', e: 'e', east: 'e', w: 'w', west: 'w', u: 'u', up: 'u', d: 'd', down: 'd', sw: 'sw', southwest: 'sw', se: 'se', southeast: 'se', in: 'in', inside: 'in', enter: 'in', out: 'out', outside: 'out', exit: 'out' };

  function run(input) {
    const raw = String(input || '').replace(/[[\]{}()<>]/g, '').trim().slice(0, 240);
    if (!raw) return;
    commandSerial++;
    out('> ' + raw, 'cmd');
    // The Guestbook needs no gameplay: GUESTBOOK / SIGN GUESTBOOK work even at the name and interest prompts.
    if (io.guestbook && (mode === 'name' || mode === 'tags' || mode === 'sign')) {
      const gt = raw.toLowerCase().replace(/[.!?,]+$/, '').replace(/\s+/g, ' ').trim();
      if (/^(guestbook|read guestbook|open guestbook|sign guestbook\b|write in (the )?guestbook\b|post it$)/.test(gt)
        && io.guestbook.command(gt, String(input || '').trim().slice(0, 400)) === 'handled') {
        if (mode !== 'sign') out('(The question above is still waiting for your answer.)', 'amb');
        return;
      }
    }
    // The Member Desk opens from anywhere, in any mode: it is never taken as a name or a game move.
    const deskWord = raw.toLowerCase().replace(/[.!?,]+$/, '').replace(/\s+/g, ' ').trim();
    if (DESK_WORDS.test(deskWord) || HOST_WORDS.test(deskWord)) {
      openDesk(HOST_WORDS.test(deskWord) ? 'guide' : 'services');
      if (mode === 'name') out('(The question above is still waiting for your answer.)', 'amb');
      return;
    }
    // The Lantern Hour needs no gameplay either: LANTERN HOUR at the name or interest questions opens it, never becomes a name.
    if ((mode === 'name' || mode === 'tags') && LANTERN_WORDS.test(raw.toLowerCase().replace(/[.!?,]+$/, '').replace(/\s+/g, ' ').trim())) { startLantern(false); save(); return; }
    // POSTCARDS inside the Back Room lists your postcards (it isn't a move in the room, alone or with others).
    if ((mode === 'lantern' || mode === 'lantern-shared') && /^(postcards|my postcards|read postcards|list postcards|show postcards)$/.test(raw.toLowerCase().replace(/[.!?,]+$/, '').replace(/\s+/g, ' ').trim())) { postcards(); out('(Still in the Back Room. Carry on, or QUIT to step out.)', 'amb'); return; }
    if (mode === 'cabinet') { cabinetInput(raw); save(); return; }
    if (mode === 'lantern') { lanternInput(raw); save(); return; }
    if (mode === 'lantern-shared') {
      if (io.coop && io.coop.inRound()) { sharedInput(raw); save(); return; }
      mode = lanternFrom; lanternFrom = 'normal'; // the shared round ended meanwhile (the reason was already printed)
      if (mode !== 'normal') { modeInput(raw); save(); return; }
    }
    if (mode !== 'normal') { modeInput(raw); save(); return; }
    let t = raw.toLowerCase().replace(/[.!?,]+$/, '').replace(/\b(the|a|an|some|my)\b/g, ' ').replace(/\s+/g, ' ').trim();
    if (t === 'g' || t === 'again') { if (!last) { out('Nothing to do again yet.'); return; } t = last; }
    last = t;
    const took = exec(t, raw, String(input || '').trim().slice(0, 400));
    if (took !== false) { S.moves++; tick(); }
    save();
  }

  function exec(t, orig, src = orig) {
    let m;
    // The Guestbook (guestbook-view.js): the BBS's general board, kept. Not the room's passing talk (SAY).
    if (io.guestbook && io.guestbook.command(t, src) === 'handled') return false;
    if (io.guestbook && /^(old pages|read old pages|margin|read margin|old guestbook|characters' pages|character pages)$/.test(t)) return readGuest();
    if (io.guestbook && (m = src.match(/^\s*doodle\s*:?\s+([\s\S]+)$/i))) return sign(m[1]);
    // The Workshop (workshop-ui.js): real Innovation Engine projects, opportunities, skills, collaborators, idea cards.
    if (io.workshop && io.workshop.command(t, src) === 'handled') return false;
    // Real members (social-ui.js): SAY, WAVE (TO), MUTE/BLOCK/REPORT name. 'continue' lets the characters react too.
    if (io.social) {
      const r = io.social.command(t, src, { isCharacterHere: (w) => { const p = findChar(w); return !!(p && rOf(p) === S.room); } });
      if (r === 'handled') return false;
    }
    if (DIRS[t]) return go(DIRS[t]);
    if ((m = t.match(/^(go|walk|head|run) (to )?(.+)$/))) { if (DIRS[m[3]]) return go(DIRS[m[3]]); return travel(m[3]); }
    if (t === 'climb ladder' || t === 'climb up' || t === 'climb') return go('u');
    if (t === 'climb down') return go('d');
    if (['l', 'look', 'look around'].includes(t)) { look(true); return false; }
    if (['i', 'inv', 'inventory'].includes(t)) return inventory();
    if (['trophies', 'trophy case', 'open trophy case', 'milestones', 'open trophies'].includes(t)) return showTrophies();
    if (t === 'score') { out(`Your score is ${score()} of ${MAX_POINTS}, in ${S.moves} moves. Rank: ${rank()}.`); return false; }
    if (['help', '?', 'commands'].includes(t)) return help();
    if (t === 'hint' || t === 'hints') return hint();
    if (t === 'map') return mapText();
    if (['who', 'who is here', 'whos here'].includes(t)) return who();
    if (['real', 'status', 'whats real', 'what is real', 'about'].includes(t)) return realStatus();
    if (['events', 'calendar', 'read board', 'read bulletin board'].includes(t)) { if (S.room !== 'lobby') { out('The calendar is on the lobby bulletin board. Or open the [[MEMBER DESK|desk]]: it lists the events from anywhere.'); return false; } return readEvents(); }
    if (['needs', 'read pegboard'].includes(t)) { if (S.room !== 'workshop') { out('The pegboard is in the workshop.'); return false; } readNeeds(); return false; }
    if (['bbs', 'log in to bbs', 'use terminal', 'chat'].includes(t)) { bbsDoor(); return undefined; }
    if (['feedback', 'early access', 'report', 'bug', 'report bug'].includes(t)) return feedback();
    for (const id in SERVICE_WORDS) if (SERVICE_WORDS[id].test(t)) { serviceDoor(id); return false; }
    if (io.coop && io.coop.enabled() && SHARED_WORDS.test(t)) { sharedInvite(); return false; }
    if (io.coop && io.coop.enabled() && JOIN_WORDS.test(t)) { sharedJoin(); return false; }
    if (io.coop && io.coop.enabled() && /^(not now|not now lantern|lantern not now|no thanks lantern)$/.test(t) && io.coop.invitation()) { io.coop.decline(); return false; }
    if (LANTERN_WORDS.test(t)) return startLantern(false);
    if (t === 'lantern hour new' || t === 'new evening' || t === 'a new evening') return startLantern(true);
    if (['postcards', 'my postcards', 'read postcards'].includes(t)) return postcards();
    if (['games', 'play', 'cabinet', 'use cabinet', 'play cabinet', 'play games', 'arcade'].includes(t)) { if (S.room !== 'sandbox') { out('The game cabinet is in the sandbox.'); return false; } cabinetMenu(); return false; }
    if ((m = t.match(/^play (rainbow row|rainbow|tide lock|tides|tide)$/))) { if (S.room !== 'sandbox') { out('The game cabinet is in the sandbox.'); return false; } return startCabinet(/tide/.test(m[1]) ? 'tides' : 'rainbow'); }
    if (['engine', 'innovation engine', 'use tube', 'projects', 'opportunities'].includes(t)) { engineDoor(); return false; }
    if (t === 'nearify' || /^(?:tune(?: in(?: to)?)?|listen to|turn on|use|play|open) (?:pocket )?radio$/.test(t)) { nearifyDoor(); return false; }
    if (['sign in', 'signin', 'log in', 'login', 'whoami', 'who am i', 'account'].includes(t)) { signIn(); return false; }
    { const m = t.match(/^(?:sign in|log in|login) (?:with )?(google|github)$/); if (m) { if (io.account) io.account('signin', m[1]); else signIn(); return false; } }
    if (['sign out', 'signout', 'log out', 'logout'].includes(t)) {
      if (real.identity().state === 'visitor') out('You\'re not signed in.'); else if (io.account) { out('Signing out…', 'amb'); io.account('signout'); }
      return false;
    }
    if (['doors', 'links'].includes(t)) { out(`${io.guestbook ? 'Kept conversation: [[THE GUESTBOOK|guestbook]] (here, no new tab)\nReal doors: ' : `Real doors: ${door('bbs', 'BBS (in the lounge)')} · `}${door('ieWorkspace', 'Innovation Engine')} · ${door('nearify', 'Nearify')} · ${door('discord', 'Discord')} · ${door('meetup', 'Events on Meetup')} · ${door('posters', 'Posters')} · ${door('news', 'News')}\nEvery member service, in one place: [[THE MEMBER DESK|desk]]`); return false; }
    if (['yarn', 'threads', 'yarn wall', 'open yarn wall', 'corkboard'].includes(t)) {
      if (io.yarnwall) { out('The Yarn Wall is your private collaboration map: accepted connections and project teammates. Character memories are separate. (YARN TEXT for a plain list.)', 'amb'); io.yarnwall.open(); return false; }
      out(yarnText()); return false;
    }
    if (t === 'yarn text' || t === 'yarn list') { if (io.yarnwall) io.yarnwall.open('text'); else out(yarnText()); return false; }
    if (t === 'verbose') { S.flags.discoveryVerbose = 1; S.verbose = true; out('Full room descriptions.'); return false; }
    if (t === 'brief') { delete S.flags.discoveryVerbose; S.verbose = false; out('Short room descriptions. LOOK still shows everything.'); return false; }
    if (['restart', 'new game', 'reset', 'reset progress', 'start over'].includes(t)) { askRestart(); return false; }
    if (t === 'save' || t === 'restore') { out('The Clubhouse saves your adventure in this browser after every move.'); return false; }
    if (t === 'sound on' || t === 'sound') { io.sound && io.sound('on'); return false; }
    if (t === 'sound off' || t === 'mute') { io.sound && io.sound('off'); return false; }
    if (t === 'xyzzy' || t === 'plugh') { out(S.room === 'cellar' && lit() ? 'Gary◇ looks up. "Ha. Nobody\'s said that to me in years."' : pick(['A hollow voice says, "Wrong building."', 'Nothing happens. Somewhere, Bit◇ chuckles.'])); return undefined; }
    if (['z', 'wait', 'rest'].includes(t)) return wait();
    if (t === 'jump') { out('You jump. The floorboards creak approvingly.'); return undefined; }
    if (t === 'sing') { out('You hum. The jukebox, briefly, harmonizes.'); return undefined; }
    if (t === 'dance') { out('You dance. ' + (here().length ? N(here()[0]) + ' joins in, badly. Perfect.' : 'Nobody sees. Still great.')); return undefined; }
    if (t === 'sleep' || t === 'nap') { out(S.room === 'roof' ? 'You doze in the hammock until a gull wakes you.' : 'You close your eyes for a moment. Pixel◇ takes this as an invitation.'); return undefined; }
    if (t === 'take idea' || t === 'send idea' || t === 'take card') return sendIdea();
    if ((m = t.match(/^(talk|speak|chat)( to| with)? (.+)$/))) return talk(m[3]);
    if ((m = t.match(/^(hi|hello|hey|wave)\b( to| at)? ?(.*)$/))) return wave(m[3]);
    if ((m = t.match(/^(ask|tell) (.+?) about (.+)$/))) return ask(m[2], m[3]);
    if ((m = t.match(/^tell duck (.+)$/))) return duck();
    if ((m = t.match(/^(say|yell|shout) (.+)$/))) return sayLine();
    if ((m = t.match(/^follow (.+)$/))) return follow(m[1]);
    if ((m = t.match(/^give (.+) to (.+)$/))) return give(m[1], m[2]);
    if ((m = t.match(/^return (.+?)(?: to (.+))?$/))) {
      const id = lostNamed(m[1]); if (id) return m[2] ? give(O[id].n[0], m[2]) : returnLost(id);
    }
    const lostId = lostNamed(t) || lostNamed(t.replace(/^(?:open|use|read|play|examine|x|inspect|look at|check|look in) /, ''));
    if (lostId) return inspectLost(lostId);
    if ((m = t.match(/^(put|place|drop) (.+) (in|into|inside|on|onto) (.+)$/))) return putIn(m[2], m[4]);
    if ((m = t.match(/^(take|get|grab|pick up|pick) (.+?)( up)?$/))) return take(m[2]);
    if ((m = t.match(/^drop (.+)$/))) return drop(m[1]);
    if ((m = t.match(/^(x|examine|look at|inspect|read|check|look in) (.+)$/))) { if (m[1] === 'read' && /guest/.test(m[2])) return readGuest(); return examine(m[2]); }
    if ((m = t.match(/^look (under|beneath|behind) (.+)$/))) return lookUnder(m[2]);
    if ((m = t.match(/^(search|rummage( in| through)?|dig( in)?) (.+)$/))) return search(m[4]);
    if ((m = t.match(/^(move|lift|roll) (.+)$/))) return moveThing(m[2]);
    if (['mural', 'mural studio', 'open mural', 'open mural studio', 'paint mural', 'paint wall'].includes(t)) return openMural();
    if ((m = t.match(/^open (.+)$/))) return openThing(m[1]);
    if ((m = t.match(/^close (.+)$/))) { if (/trap/.test(m[1]) && S.room === 'lounge' && S.flags.trap) { S.flags.trap = 0; out('You close the trap door.'); return undefined; } out('That isn\'t open.'); return false; }
    if ((m = t.match(/^(turn off|switch off) (.+)$/) || t.match(/^(turn) (.+) off$/))) return turnOff(m[2]);
    if ((m = t.match(/^(turn on|switch on|light|turn) (.+?)( on)?$/))) return turnOn(m[2]);
    if ((m = t.match(/^(pull|yank) (.+)$/))) { if (/lever|spark|machine/.test(m[2])) return spark(); return moveThing(m[2]); }
    if ((m = t.match(/^(push|press|hit|poke) (.+)$/))) { if (/button/.test(m[2])) return button(); out('It doesn\'t budge.'); return undefined; }
    if ((m = t.match(/^(unscrew|remove|loosen) (.+?)( with .+)?$/))) return unscrew(m[2]);
    if ((m = t.match(/^(order|buy) ?(.*)$/))) return order(m[2]);
    if ((m = t.match(/^(play|use) (.+)$/))) { if (/jukebox|music/.test(m[2])) return jukebox(); if (/theremin|theramin|sound lab/.test(m[2])) return theremin(); if (/hammock/.test(m[2])) return hammock(); out('You fiddle with it. Nothing interesting happens.'); return undefined; }
    if ((m = t.match(/^(sit|lie|lay|relax)( down)?( on| in| at)? ?(.*)$/))) return sit(m[4]);
    if ((m = t.match(/^(join|sit at) (.+)$/))) return joinBench(m[2]);
    if ((m = t.match(/^(pet|stroke|scratch|pat) (.+)$/))) { if (/cat|pixel/.test(m[2])) return pet(); out('It does not seem to want that.'); return undefined; }
    if ((m = t.match(/^paint ?(mural|wall)? ?(.*)$/))) { if (S.room !== 'sandbox') { out('The mural is in the sandbox.'); return false; } return paintMural(m[2].trim()); }
    if ((m = t.match(/^sign ?(guestbook|book)? ?(.*)$/))) return sign(orig.replace(/^\s*sign\s*(the\s+)?(guestbook|book)?\s*/i, ''));
    if ((m = t.match(/^(answer|reply) ?(.*)$/))) return answer(orig.replace(/^\s*(answer|reply)\s*/i, ''));
    if (t === 'flip card' || t === 'flip') { if (S.room !== 'lounge') { out('The card is in the lounge.'); return false; } S.flags.topic = (S.flags.topic || 0) + 1; S.answers = []; out(cardText()); return undefined; }
    if ((m = t.match(/^(propose|idea) (.+)$/))) return propose(orig.replace(/^\s*\w+\s+/, ''));
    if ((m = t.match(/^(drink|eat) (.+)$/))) { const id = findObj(m[2]); if (id && O[id].drink && where(id) === 'me') { put(id, 'gone'); out('You drink it. Imaginary, and delicious.'); return undefined; } out('You can\'t do that.'); return false; }
    if ((m = t.match(/^(kill|attack|fight) (.+)$/))) { out('Violence is not the clubhouse way.'); return undefined; }
    out(pick(['I don\'t know how to do that. Type [[HELP|help]] for ideas.', 'That isn\'t a verb I know. Try [[HELP|help]].']));
    return false;
  }

  /* ---- movement */
  function go(d) {
    if (!lit() && d !== 'u') { out('You grope in the dark and bump into something that apologizes. Better go back [[up|u]].'); dark(); return undefined; }
    let to = ROOMS[S.room].exits[d]; if (typeof to === 'function') to = to();
    if (!to) { out(d === 'd' && S.room === 'lounge' && S.flags.rug ? 'The trap door is closed.' : pick(['You can\'t go that way.', 'A wall says no.'])); return false; }
    return enter(to);
  }
  function enter(to) {
    S.room = to; S.flags.dark = 0;
    if (['porch', 'lounge'].includes(to)) arrival(); else look(!S.flags['seen_' + to] || S.verbose); S.flags['seen_' + to] = 1;
    if (to === 'roof') award('roof');
    if (to === 'cellar' && lit()) award('cellar');
    return true;
  }
  function travel(name) {
    const r = Object.keys(ROOMS).find((k) => k === name || ROOMS[k].name.toLowerCase().replace('the ', '') === name.replace('the ', '') || (name === 'archive' && k === 'cellar') || (name === 'porch' && k === 'porch'));
    if (!r) { out('Go where?'); return false; }
    if (r === S.room) { out('You\'re already here.'); return false; }
    if (r === 'cellar' && !S.flags.trap) { out('You don\'t know a way there yet.'); return false; }
    out(`You head for ${ROOMS[r].name.toLowerCase()}.`, 'amb');
    return enter(r);
  }
  function dark() { S.flags.dark = (S.flags.dark || 0) + 1; if (S.flags.dark >= 2) { S.flags.dark = 0; out('A large, soft hand takes your elbow in the dark. "Up you go," says a deep voice, kindly. "No light, no visit." You\'re back on the lounge rug.'); S.room = 'lounge'; look(false); } }

  /* ---- things */
  function inventory() { const inv = Object.keys(O).filter((id) => where(id) === 'me'); out(inv.length ? 'You are carrying:\n' + inv.map((id) => '  ' + (O[id].owner ? '{' + O[id].n[0] + '}' : O[id].n[0]) + (id === 'worklight' && S.flags.lit ? ' (on)' : '')).join('\n') : 'You are empty-handed, apart from curiosity.'); return false; }
  function examine(w) {
    if (!lit()) { out('It\'s too dark to see.'); return false; }
    const p = findChar(w);
    if (p && rOf(p) === S.room) { out(`${N(p)}, ${p.role}, a Clubhouse character. Right now ${p.now}.`); return false; }
    if (/cat|pixel/.test(w) && S.cat === S.room) { out('Pixel◇ is a small black cat with one white whisker and strong opinions about warm laptops.'); return false; }
    const id = findObj(w);
    if (!id) { out(p ? `${N(p)} isn't here.` : 'You don\'t see that here.'); return false; }
    if (O[id].owner) return inspectLost(id);
    const x = typeof O[id].x === 'function' ? O[id].x() : O[id].x;
    if (x) out(x);
    return false;
  }
  function take(w) {
    if (!lit()) { out('You fumble in the dark and find nothing you want.'); return false; }
    if (/cat|pixel/.test(w) && S.cat === S.room) { out('Pixel◇ goes liquid and pours out of your arms.'); return undefined; }
    const id = findObj(w);
    if (id === 'bridge' && printPct() < 1) { out(`The print is ${Math.round(printPct() * 100)}% done. Wait a bit.`); return false; }
    if (id === 'pineapple' && where('pineapple') === 'vane') { out('It\'s screwed onto the weathervane. You\'d need something to unscrew it.'); return false; }
    if (!id) { out('You don\'t see that here.'); return false; }
    if (where(id) === 'me') { out('You already have that.'); if (O[id].owner) lostActions(id); return false; }
    if (O[id].fixed) { out(pick(['That\'s staying where it is.', 'It\'s part of the building.'])); return false; }
    put(id, 'me'); out('Taken.');
    if (O[id].owner) lostActions(id);
    if (id === 'bridge') { award('bridge_f'); S.flags.print0 = now(); }
    if (id === 'modem') { award('modem_f'); out('Gary◇ nods without looking up. "Take it upstairs. Things like that should be seen."'); }
    if (id === 'lanyard') award('lanyard_f');
    return true;
  }
  function drop(w) { const id = findObj(w, Object.keys(O).filter((i) => where(i) === 'me')); if (!id) { out('You don\'t have that.'); return false; } put(id, S.room); out('Dropped.'); return undefined; }
  function putIn(w, c) {
    if (!/case|trophy|shelf|souvenir/.test(c)) { out('The souvenir shelf is where fictional keepsakes go.'); return false; }
    if (S.room !== 'lobby') { out('The souvenir shelf is in the lobby.'); return false; }
    const id = findObj(w, Object.keys(O).filter((i) => where(i) === 'me'));
    if (!id) { out('You don\'t have that.'); return false; }
    if (!O[id].treasure) { out('That\'s not a souvenir for the shelf.'); return false; }
    put(id, 'case'); out(`You place the ${O[id].n[0]} on the souvenir shelf. It catches the light.`); award(id + '_c');
    if (TREASURES.every((x) => where(x) === 'case')) out('The souvenir shelf is full. HOST\'s pixel face does a little dance.', 'big');
    return undefined;
  }
  function lookUnder(w) {
    if (/mat/.test(w) && S.room === 'porch') { if (S.flags.mat) { out('Just porch boards now.'); return undefined; } S.flags.mat = 1; put('lanyard', 'porch'); out('You lift the corner of the doormat. Underneath is a faded {lanyard}.'); return undefined; }
    if (/rug/.test(w) && S.room === 'lounge') return moveThing('rug');
    if (/couch|sofa/.test(w) && S.room === 'lounge') { out('Under the couch: guitar picks and a note in Maya◇\'s handwriting: "the good flush cutters are NOT in the ball pit." Suspicious.'); return undefined; }
    out('Nothing interesting under there.'); return undefined;
  }
  function search(w) {
    if (/box|lost/.test(w) && S.room === 'lobby') {
      const i = LOST.findIndex((_, k) => where('lost' + k) === 'hidden');
      if (i < 0) {
        const stillOut = LOST.filter((_, k) => where('lost' + k) !== 'gone').length;
        out(stillOut ? 'The remaining objects are already out in the Clubhouse. Return them to their owners; each tag points home.' : 'The box is empty for now. Someone has left a note: LEAVE SOMETHING HERE IF IT BELONGS TO SOMEONE.');
        return undefined;
      }
      put('lost' + i, 'lobby'); out(`You pull out ${LOST[i][1]}. A tag says: return to ${LOST[i][2][0].toUpperCase()}. The {${LOST[i][0]}} is here now. [[Take ${LOST[i][0]}|take ${LOST[i][0]}]].`); return undefined;
    }
    if (/pit|balls/.test(w) && S.room === 'sandbox') { if (!S.flags.cutters) { S.flags.cutters = 1; put('cutters', 'sandbox'); out('You wade into the ball pit. Your hand closes on cold metal: the good {flush cutters}.'); return undefined; } out('Balls. And the duck, watching.'); return undefined; }
    if (/mat/.test(w)) return lookUnder('mat');
    out('You find nothing special.'); return undefined;
  }
  function moveThing(w) {
    if (/rug/.test(w) && S.room === 'lounge') { if (S.flags.rug) { out('It\'s already rolled back.'); return false; } S.flags.rug = 1; out('You roll the rug back. Set into the floor is a closed {trap door} with an iron ring.'); award('rug'); return undefined; }
    if (/mat/.test(w)) return lookUnder('mat');
    out('It doesn\'t move.'); return undefined;
  }
  function openThing(w) {
    if (/trap|hatch/.test(w) && S.room === 'lounge' && S.flags.rug) { if (S.flags.trap) { out('It\'s already open.'); return false; } S.flags.trap = 1; out('The trap door groans open. A ladder leads down into darkness, and something below hums like a modem dreaming.'); return undefined; }
    if (/box/.test(w)) return search('box');
    if (/case/.test(w)) return examine('case');
    out('You can\'t open that.'); return false;
  }
  function turnOn(w) {
    if (/radio/.test(w)) { nearifyDoor(); return false; }
    if (/light|lamp/.test(w)) { if (where('worklight') !== 'me') { out('You\'re not holding a light.'); return false; } S.flags.lit = 1; out('The work light snaps on.'); if (S.room === 'cellar') { look(true); award('cellar'); } return undefined; }
    if (/jukebox|music/.test(w)) return jukebox();
    out('That doesn\'t turn on.'); return false;
  }
  function turnOff(w) { if (/light|lamp/.test(w) && where('worklight') === 'me') { S.flags.lit = 0; out('The work light clicks off.' + (S.room === 'cellar' ? ' It is suddenly very dark.' : '')); return undefined; } if (/jukebox|music|sound/.test(w)) { io.sound && io.sound('off'); return undefined; } out('That isn\'t on.'); return false; }
  function unscrew(w) {
    if (S.room !== 'roof' || !/pineapple|vane|screw/.test(w)) { out('There\'s nothing to unscrew here.'); return false; }
    if (where('pineapple') !== 'vane') { out('The pineapple is already gone.'); return false; }
    if (where('screwdriver') !== 'me') { out('Your fingernails aren\'t up to it. You need a screwdriver.'); return false; }
    put('pineapple', 'me'); out('Two careful turns and the golden pineapple comes free.'); award('pineapple_f'); return undefined;
  }
  function wait() {
    if (S.room === 'workshop') { const p = printPct(); out(p < 1 ? `You watch the printer. Layer ${Math.round(p * 400)} of 400. Time passes pleasantly.` : 'The print is finished.'); return undefined; }
    if (S.room === 'roof') { hammockLine(); return undefined; }
    out(pick(['Time passes.', 'You lean against a wall and let the place hum around you.'])); return undefined;
  }
  function hammockLine() { out(pick(dayPart() === 'night' ? ['A container ship slides out past Fort Sumter, lit up like a small city.', 'The bridge lights shift color.'] : ['A pelican glides past at eye level and does not acknowledge you.', 'Church bells, then another set, arguing.'])); }
  function hammock() { if (S.room !== 'roof') { out('The hammock is on the roof.'); return false; } out('You climb into the hammock. For once you have nothing to do and nowhere to be.'); hammockLine(); award('hammock'); return undefined; }
  function sit(w) {
    if (/hammock/.test(w) || (S.room === 'roof' && !w)) return hammock();
    if (/couch|sofa/.test(w) || (S.room === 'lounge' && !w)) { out('You sink into a teal couch.\n' + cardText()); return undefined; }
    if (/swing/.test(w) || (S.room === 'porch' && !w)) { out('You sit on the porch swing. It creaks. A neighbor walking a dog nods. You nod back.'); return undefined; }
    out('You sit for a moment. It\'s nice.'); return undefined;
  }

  /* ---- characters (all fictional) */
  // The engine supplies only the fictional speaker and conversation context. The
  // Workshop owns the member-only reads and renders any real data as plain text.
  function discoverUnclaimed(p, automatic) {
    if (!io.workshop?.discover) return false;
    const serial = commandSerial;
    const room = S.room;
    io.workshop.discover(p, { automatic, current: () => commandSerial === serial && mode === 'normal' && S.room === room });
    return true;
  }
  function talk(w) {
    if (/host|crt/.test(w)) { if (S.room !== 'lobby') { out('HOST is at the lobby desk.'); return false; } return host(); }
    if (/kettle|machine/.test(w)) { if (S.room !== 'lounge') { out('Kettle is in the lounge.'); return false; } out('Kettle◇: "' + pick(['Order something. I get lonely between rushes.', 'Bring one to someone. That\'s how this place works.']) + '" [[ORDER|order]]'); return undefined; }
    if (/duck/.test(w)) { if (S.room !== 'sandbox') { out('The duck is in the sandbox.'); return false; } out('The duck◇ regards you. "Quack. Tell me what\'s broken." (Type TELL DUCK and your problem.)'); return undefined; }
    if (/grue|gary/.test(w)) { if (S.room !== 'cellar' || !lit()) { out('You hear no grue. Which is generally good.'); return false; } return grue(''); }
    if (/cat|pixel/.test(w)) { out('Pixel◇ blinks slowly. In cat, that is a whole paragraph.'); return undefined; }
    const p = findChar(w);
    if (!p) { out('Talk to whom?'); return false; }
    if (rOf(p) !== S.room) { out(`${N(p)} isn't here. ${rOf(p) === 'away' ? 'They\'re out.' : 'Last seen in ' + ROOMS[rOf(p)].name.toLowerCase() + '.'} [[Follow|follow ${p.id}]]?`); return false; }
    if (!S.flags['met_' + p.id]) {
      S.flags['met_' + p.id] = 1;
      out(`${N(p)}: "${p.hi}"`); out(`${N(p)}: "${p.proj}"`);
      const guides = { ama: 'community needs', maya: 'hardware projects', dev: 'AI and web projects', rosa: 'creative projects', theo: 'opportunities', june: 'learning projects', bit: 'skills in demand', leo: 'music projects' };
      const topics = [...Object.keys(p.ask), guides[p.id], ...(io.workshop?.discover ? ['unclaimed'] : [])].filter(Boolean);
      out(`Ask about ${topics.map((k) => `[[${k}|ask ${p.id} about ${k}]]`).join(' or ')}. (${N(p)} is a Clubhouse character, not a community member.)`, 'amb');
      yarn(p.id, 1, 'first met'); award('talk');
    } else { out(`${N(p)}: "${pick(p.lines)}"`); yarn(p.id, 1, 'caught up'); }
    discoverUnclaimed(p, true);
    return undefined;
  }
  function wave(w) {
    const ps = here();
    if (!ps.length) { out('You wave at nobody in particular. The room feels friendlier anyway.'); return undefined; }
    const p = w ? findChar(w) : ps[0];
    if (!p || rOf(p) !== S.room) { out('They\'re not here.'); return false; }
    out(`You wave at ${N(p)}, who ${pick(['waves back and grins.', 'does a little salute.', 'waves back with both hands.'])}`); yarn(p.id, 1, 'waved'); award('wave'); return undefined;
  }
  function ask(who, topic) {
    if (/host/.test(who)) { if (S.room !== 'lobby') { out('HOST is in the lobby.'); return false; } if (/event|calendar|meetup/.test(topic)) return readEvents(); return host(hostIntent(topic)); }
    if (/grue|gary/.test(who) && S.room === 'cellar' && lit()) return grue(topic);
    if (/duck/.test(who)) return duck();
    const p = findChar(who);
    if (!p || rOf(p) !== S.room) { out('They\'re not here.'); return false; }
    const guides = {
      ama: { match: /community|needs?|problems?|pegboard/, needs: true },
      maya: { match: /hardware|electronics|radio|climate|sensors?/, command: 'projects hardware' },
      dev: { match: /ai|bots?|web|code|software|python/, command: 'projects ai, web' },
      rosa: { match: /creative|art|design|music|ux|visual/, command: 'projects art, design, music' },
      theo: { match: /opportunit|startup|business|funding|pitch/, command: 'opportunities' },
      june: { match: /learn|beginner|web|games?|writing/, command: 'projects web, games, writing' },
      bit: { match: /skills?|demand|needed|what.*needed/, command: 'skills' },
      leo: { match: /audio|music|sound|synth|recording/, command: 'projects music, audio, hardware' },
    };
    const guide = guides[p.id];
    if (guide && guide.match.test(topic)) {
      if (guide.needs) readNeeds();
      else if (io.workshop?.command) io.workshop.command(guide.command, guide.command);
      else out('The Workshop is unavailable just now. Try the Pegboard or Workshop directly.');
      return undefined;
    }
    if (/^(?:unclaimed(?: (?:projects|ideas|tray))?|lost (?:(?:and|\+|&) )?found(?: box)?|box|tray)$/.test(topic) && discoverUnclaimed(p, false)) return false;
    const returnedIndex = LOST.findIndex(([, , owner], i) => owner === p.id && S.returned.includes('lost' + i));
    const returnedStory = returnedIndex >= 0 ? LOST_STORIES['lost' + returnedIndex] : null;
    if (returnedStory && topic.includes(returnedStory.topic)) { out(returnedStory.followup); yarn(p.id, 1, 'shared the story behind the returned ' + returnedStory.topic); return undefined; }
    const key = Object.keys(p.ask).find((k) => topic.includes(k));
    if (key) { out(`${N(p)}: "${p.ask[key]}"`); yarn(p.id, 1, 'talked about ' + key); return undefined; }
    if (/project|making|building/.test(topic)) { out(`${N(p)}: "${p.proj}"`); return undefined; }
    out(`${N(p)} ${pick(['shrugs. "Ask Bit◇, he knows everything."', 'laughs. "Above my pay grade, and my pay is zero."'])}`); return undefined;
  }
  function sayLine() { const ps = here(); if (!ps.length) { out('You say it to the room. The room keeps it to itself.'); return undefined; } const p = pick(ps); out(`${N(p)}: "${pick(['Ha! Fair.', 'Say more?', 'Honestly, same.'])}"`); yarn(p.id, 1, 'chatted'); return undefined; }
  function follow(w) { const p = findChar(w); if (!p) { out('Follow whom?'); return false; } if (rOf(p) === 'away') { out(`${N(p)} is out.`); return false; } if (rOf(p) === S.room) { out(`${N(p)} is right here.`); return false; } out(`You go looking for ${N(p)}.`, 'amb'); return enter(rOf(p)); }
  function give(w, to) {
    const id = findObj(w, Object.keys(O).filter((i) => where(i) === 'me'));
    if (!id) { out('You don\'t have that.'); return false; }
    if (/grue|gary/.test(to) && S.room === 'cellar' && lit()) {
      if (O[id].drink) { put(id, 'gone'); out('Gary◇ sips. Its eyes close. "Oh, that\'s the stuff." It slides over a laminated card: HONORARY MEMBER OF THE DARK.'); award('grue'); return undefined; }
      out('Gary◇: "Nice. But what I really miss is a good cup of coffee."'); return undefined;
    }
    const p = findChar(to);
    if (!p || rOf(p) !== S.room) { out('They\'re not here.'); if (O[id].owner) lostActions(id); return false; }
    if (O[id].drink) { put(id, 'gone'); out(`${N(p)}: "${pick(['Exactly what I needed.', 'For me? I owe you one bug fix.'])}"`); yarn(p.id, 2, 'shared a ' + O[id].n[0]); award('gift'); return undefined; }
    if (O[id].owner) {
      if (O[id].owner === p.id) { put(id, 'gone'); S.returned.push(id); const story = LOST_STORIES[id]; out(story ? story.returned + ` [[Ask ${N(p)} about ${story.topic}|ask ${p.id} about ${story.topic}]] if you want the rest.` : `${N(p)}: "No way! I\\'ve been looking everywhere. Thank you!"`); yarn(p.id, 3, 'returned their ' + O[id].n[0]); award('return'); return undefined; }
      out(`${N(p)}: "Not mine. Pretty sure that's ${N(byId(O[id].owner))}'s."`); lostActions(id); return undefined;
    }
    if (id === 'cutters' && p.id === 'maya') { put(id, 'gone'); out('Maya◇ clutches the flush cutters to her chest. "The GOOD ones."'); yarn('maya', 3, 'returned the good cutters'); award('cutters'); return undefined; }
    if (O[id].treasure) { out(`${N(p)}: "That belongs on the souvenir shelf."`); return undefined; }
    out(`${N(p)}: "Thanks? I think you should keep that."`); return undefined;
  }
  // Opt-in presence of real members (presence-ui.js). Absent in tests and when unavailable.
  function presence() { return typeof real.presence === 'function' ? (real.presence() || { available: false }) : { available: false }; }
  function othersElsewhere(p) {
    return Object.entries(p.counts || {}).map(([r, n]) => [r, n - (r === p.shown ? 1 : 0)]).filter(([r, n]) => n > 0 && r !== p.shown && ROOMS[r] && (r !== 'cellar' || S.flags.trap));
  }
  function host(intent = null) {
    if (io.desk) openDesk('guide', intent);
    else {
      out('HOST’s pixel face brightens. "What brings you to the Clubhouse today?"');
      out('[[EXPLORE THE SANDBOX|go to sandbox]] · [[VISIT THE LOUNGE|go to lounge]] · [[MAKE SOMETHING|go to workshop]] · [[FIND A PROJECT|unclaimed]] · [[MEMBER SERVICES|desk]]');
    }
    award('host'); return undefined;
  }
  function grue(topic) {
    if (/coffee|drink/.test(topic)) { out('Gary◇ sighs. "Nobody brings coffee down here. Everyone\'s too scared. I\'m reformed!"'); return undefined; }
    if (/modem/.test(topic)) { out('"Take it upstairs. It deserves a place on the souvenir shelf."'); return undefined; }
    out(pick(['"Oh! A visitor with a light. How civilized."', '"I used to eat adventurers. Now I fix their power supplies. More fulfilling."']));
    out('ASK GRUE ABOUT [[the modem|ask grue about modem]] or [[coffee|ask grue about coffee]].', 'amb'); return undefined;
  }
  function duck() { if (S.room !== 'sandbox') { out('The duck is in the sandbox.'); return false; } S.flags.duckN = (S.flags.duckN || 0) + 1; out(S.flags.duckN >= 3 ? 'Duck◇: "Quack. You figured it out halfway through saying that, didn\'t you."' : 'Duck◇: "' + pick(['Quack. What did you expect it to do?', 'Quack. What is it actually doing?', 'Quack. What changed since it last worked?']) + '"'); award('duck'); return undefined; }

  /* ---- activities */
  function order(w) {
    if (S.room !== 'lounge') { out('Kettle is in the lounge.'); return false; }
    const i = DRINKS.findIndex((d) => w && (d[0].includes(w) || w.includes(d[0].split(' ').pop())));
    if (i < 0) { out('Kettle\'s chalkboard (imaginary drinks, always free):\n' + DRINKS.map((d) => `  [[${d[0].toUpperCase()}|order ${d[0]}]] ${d[1]}`).join('\n')); return false; }
    if (where('drink' + i) === 'me') { out('You already have one. Give it to someone?'); return false; }
    put('drink' + i, 'me'); io.sound && io.sound('hiss');
    out(`Kettle◇ hisses and produces a ${DRINKS[i][0]} with a foam ${pick(['palmetto', 'pineapple', 'grue'])} on top. "Give it to someone. That's how this place works."`);
    award('coffee'); return undefined;
  }
  const GUEST = [['came for the coffee, stayed for the soldering.', 'Theo◇'], ['Pixel sat on my laptop and fixed a bug.', 'Dev◇'], ['the grue says hi', 'Bit◇']];
  function readGuest() { if (S.room !== 'lobby') { out('The guestbook is in the lobby.'); return false; } out((io.guestbook ? 'The old pages at the back of the guestbook (the characters\' entries, which are fictional, plus doodles from this browser). The real Guestbook is at the front: GUESTBOOK.\n' : 'The guestbook (characters\' entries, plus yours from this browser):\n') + [...GUEST, ...S.guest.map((g) => [g, 'you'])].slice(-8).map((g) => `  "${g[0]}" — ${g[1]}`).join('\n') + (io.guestbook ? '\n[[DOODLE IN THE MARGIN|doodle hello]] (stays in this browser) · [[OPEN THE GUESTBOOK|guestbook]]' : '\n[[SIGN GUESTBOOK|sign guestbook]]')); return false; }
  function sign(txt) { if (S.room !== 'lobby') { out('The guestbook is in the lobby.'); return false; } if (!txt) { mode = 'sign'; out('You pick up the pen. What do you write? It stays in this browser.'); return false; } S.guest.push(txt.slice(0, 140)); S.guest = S.guest.slice(-20); out(io.guestbook ? 'You doodle in the margin of the old pages. It stays in this browser.' : 'You sign the guestbook.'); award('sign'); return undefined; }
  function answer(txt) { if (S.room !== 'lounge') { out('The question card is in the lounge.'); return false; } if (!txt) { mode = 'answer'; out('Your answer? It stays in this browser.'); return false; } S.answers.push(txt.slice(0, 160)); const ps = here(); if (ps.length) out(`${N(pick(ps))} reads it and laughs.`); out('You pencil your answer onto the card.'); award('answer'); return undefined; }
  function joinBench(w) {
    if (S.room !== 'workshop') { out('The benches are in the workshop.'); return false; }
    const i = BENCH.findIndex((b) => w.includes(b.name.toLowerCase()) || w.includes(b.name.toLowerCase().split(' ')[0]));
    if (i < 0) { out(benchText()); return false; }
    if (S.flags['bench' + i]) { out('You\'re already on that (fictional) crew.'); return false; }
    S.flags['bench' + i] = 1; out(`You pull up a stool at ${BENCH[i].name}. Someone hands you a part and says "hold this." It's make-believe, but the stool is comfortable. For real projects, try the {pneumatic tube}.`);
    BENCH[i].crew.forEach((id) => yarn(id, 1, 'joined ' + BENCH[i].name)); award('stool'); return undefined;
  }
  function spark() {
    if (S.room !== 'workshop') { out('The Spark Machine is in the workshop.'); return false; }
    const R1 = ['the Ravenel Bridge', 'pluff mud', 'king tides', 'the Battery', 'shrimp boats', 'porch swings', 'live oaks', 'the Pineapple Fountain'];
    const R2 = ['LoRa sensors', 'a tiny local model', 'WebAudio', 'a receipt printer', 'an e-ink sign', 'a door game', 'a React app', 'open city data'];
    const R3 = ['for people who hate crowds', 'that only works at high tide', 'your grandmother would use', 'as a party game', 'that composes music', 'with zero screens', 'that runs on solar', 'as public art'];
    const idea = `${pick(R2)} about ${pick(R1)}, ${pick(R3)}`;
    io.print({ kind: 'spark', reels: [R1, R2, R3], idea });
    S.flags.lastIdea = idea;
    out(`DING. The card reads: BUILD ${idea.toUpperCase()}.`);
    out('Random, but maybe good. [[PULL LEVER|pull lever]] again, or [[TAKE IDEA|take idea]] to Innovation Engine.', 'amb');
    award('spark'); return undefined;
  }
  function propose(idea) {
    idea = idea.trim().slice(0, 200);
    if (!idea) { out('Propose what? Type PROPOSE and then your idea.'); return false; }
    S.flags.lastIdea = idea; S.ideas.unshift(idea); S.ideas = S.ideas.slice(0, 6);
    out(`You write it on an index card: "${idea}". It stays in this browser until you choose to take it somewhere.`);
    award('idea'); return sendIdea();
  }
  function sendIdea() {
    const idea = S.flags.lastIdea;
    if (!idea) { out('There\'s no idea card yet. PROPOSE one, or pull the Spark Machine lever.'); return false; }
    out('To make it a real project, open Innovation Engine. Copy this idea, paste it into the idea box, then choose Discover. You\'ll sign in with your CharlestonHacks account; Innovation Engine handles teams and permissions.');
    rich([{ text: 'Copy idea and open Innovation Engine ↗', action: 'idea', value: idea, href: DOORS.ieProjects.href }]);
    if (io.workshop) out('Or develop it right here: [[NEW PROJECT|new project]] puts it on an idea card you can pitch to the room and make real.', 'amb');
    return false;
  }
  function openMural() {
    if (S.room !== 'sandbox') { out('The mural is in the sandbox.'); return false; }
    if (io.mural?.open(S.mural.slice())) { out('Rosa◇ leaves a tray of paints beside your canvas.', 'amb'); return false; }
    io.print({ kind: 'mural', rows: S.mural.slice() });
    out('Your local mural. [[OPEN MURAL STUDIO|open mural studio]] or try PAINT MURAL TEAL 2 3 (row, column). Without coordinates, a color paints a new pixel.');
    return false;
  }
  function updateMural(next, isUndo = false) {
    const changed = changedPixels(S.mural, next);
    if (!changed.length) return false;
    S.mural = next.slice();
    if (isUndo) return true; // undo is not another painting action or score
    S.muralTouched = [...new Set([...S.muralTouched, ...changed])];
    S.paint = Math.max(S.muralTouched.length, S.pts.mural || S.flags.coil ? 3 : 0);
    if (S.paint >= 3) award('mural');
    S.flags.rosaHold = S.moves + 4;
    if (!maybeCoil() && S.paint >= 3 && !S.flags.coil && !S.flags.rosaHint) { S.flags.rosaHint = 1; const r = rOf(byId('rosa')); out(`Rosa◇ would love to see this. ${r === 'away' ? 'She\'s out right now.' : 'She\'s in ' + ROOMS[r].name.toLowerCase() + '.'}`, 'amb'); }
    return true;
  }
  function paintMural(input) {
    const match = input.match(/^([a-z]+(?: [a-z]+)?)(?: (\d+) (\d+))?$/);
    const ch = match ? ink(match[1]) : null;
    if (!ch) { out('Choose a color: teal, pink, yellow, gold, blue, green, red, violet, white, leaf, brown, sky, coral, cyan, amber or midnight. Optionally add row 1–32 and column 1–64.'); return false; }
    let i;
    if (match[2] !== undefined) {
      const row = Number(match[2]), col = Number(match[3]);
      if (row < 1 || row > MURAL_HEIGHT || col < 1 || col > MURAL_WIDTH) { out('Choose row 1–32 and column 1–64.'); return false; }
      i = (row - 1) * MURAL_WIDTH + col - 1;
    } else {
      // Keep the original color-only command useful, but prefer a genuinely new cell.
      const touched = new Set(S.muralTouched);
      const choices = Array.from({ length: MURAL_SIZE }, (_, n) => n).filter(n => pixel(S.mural, n) !== ch);
      const unused = choices.filter(n => !touched.has(n));
      i = pick(unused.length ? unused : choices);
    }
    if (!validIndex(i) || pixel(S.mural, i) === ch) { out('That pixel already has that color. No change made.'); return false; }
    const next = S.mural.slice(); setPixel(next, i, ch);
    out(`You paint ${MURAL_PALETTE[ch].name.toLowerCase()} on row ${Math.floor(i / MURAL_WIDTH) + 1}, column ${i % MURAL_WIDTH + 1}.`);
    updateMural(next);
    io.print({ kind: 'mural', rows: S.mural.slice() });
    return undefined;
  }
  /** Commit one drawing stroke through the same adventure and revision guard as commands. */
  function editMural(expected, next, isUndo = false) {
    const result = status => ({ status, rows: S.mural.slice(), saved: false });
    if (mode !== 'normal' || S.room !== 'sandbox') return result('unavailable');
    if (!validMural(expected) || !validMural(next)) return result('invalid');
    if (!sameMural(expected, S.mural)) return result('stale');
    if (!updateMural(next, isUndo)) return result('unchanged');
    commandSerial++;
    if (!isUndo) { S.moves++; tick(); }
    const r = save();
    if (r?.newer || !sameMural(S.mural, next)) return result('stale');
    return { status: 'ok', rows: S.mural.slice(), saved: r?.ok === true };
  }
  function maybeCoil() {
    if (S.paint < 3 || S.flags.coil || S.room !== 'sandbox' || rOf(byId('rosa')) !== 'sandbox') return false;
    S.flags.coil = 1; put('coil', 'me');
    out('Rosa◇ studies your pixels. "Okay. You get it." She hands you a small {copper coil}. "Put it somewhere people can see it."');
    award('coil_f'); yarn('rosa', 2, 'painted the mural together');
    return true;
  }
  function button() {
    if (S.room !== 'sandbox') { out('The button is in the sandbox.'); return false; }
    award('button');
    const fx = pick(['disco', 'flicker', 'cat', 'confetti']);
    io.effect && io.effect(fx);
    if (fx === 'disco') out('CLICK. Every light in the building cycles through colors. DISCO MODE.');
    if (fx === 'flicker') out('CLICK. The lights flicker. From the workshop, Maya◇ yells "NOT ME."');
    if (fx === 'cat') { S.cat = pick(['lounge', 'lobby', 'workshop', 'sandbox']); out('CLICK. A small black blur tears through the building. Pixel◇ has the zoomies.'); }
    if (fx === 'confetti') out('CLICK. A confetti cannon fires. Nobody knows who refills it.');
    return undefined;
  }
  function pet() { if (S.cat !== S.room) { out(`Pixel◇ isn't here. Last seen in ${ROOMS[S.cat].name.toLowerCase()}.`); return false; } out(pick(['Pixel◇ purrs like a tiny diesel engine.', 'Pixel◇ leans into your hand, then bites it gently. You\'re friends now.'])); award('cat'); return undefined; }
  function jukebox() { if (S.room !== 'lounge') { out('The jukebox is in the lounge.'); return false; } io.sound && io.sound('next'); out('You thump the jukebox. It changes its mind about the song.'); return undefined; }
  function theremin() {
    if (S.room !== 'sandbox') { out('The theremin is in the sandbox.'); return false; }
    if (!io.theremin?.open()) { out('The theremin needs a browser that can open its playing field.'); return false; }
    out('You step up to the antennas. Move across the field to shape a note, choose a synth voice and backing track, or record your own take.');
    award('theremin'); return undefined;
  }

  /* ---- the Sandbox game cabinet: original Clubhouse games and future experiments */
  const CABINET = [
    { id: 'rainbow', title: 'Rainbow Row', kind: 'pocket adventure', blurb: 'a mailbox, a suspicious pelican and a locked green door' },
    { id: 'tides', title: 'Tide Lock', kind: 'logic puzzle', blurb: 'open every sluice gate before the marsh dries out' },
  ];
  let game = null;
  function cabinetMenu() {
    out('THE GAME CABINET · made in the Clubhouse', 'room');
    out(CABINET.map((g) => `  [[${g.title.toUpperCase()}|play ${g.title.toLowerCase()}]]  ${g.kind}: ${g.blurb}${S.pts[g.id] ? ' (solved)' : ''}`).join('\n'));
    out('  [ empty slot ]  This cabinet is where future Clubhouse adventures, puzzles and community experiments will live. Have an idea for one? Tell us: [[FEEDBACK|feedback]].', 'amb');
    return false;
  }
  function startCabinet(id) {
    mode = 'cabinet';
    if (id === 'rainbow') {
      game = { id, room: 'west', inv: [], mailbox: false, lit: false, unlocked: false, fed: false, moves: 0 };
      out('RAINBOW ROW · a pocket adventure. Type HELP for verbs, QUIT to step back from the cabinet.', 'room');
      rrLook();
    } else {
      game = { id, gates: [1, 0, 0, 1], moves: 0 };
      out('TIDE LOCK · a logic puzzle. Four sluice gates hold back the marsh. Pulling a lever flips that gate and the gates beside it. Open all four. Type 1 to 4, RESET, or QUIT.', 'room');
      tlShow();
    }
    return false;
  }
  function cabinetInput(v) {
    const t = v.toLowerCase().trim();
    if (['quit', 'q', 'exit', 'stop'].includes(t)) { mode = 'normal'; game = null; out('You step back from the cabinet.'); exits(); return; }
    game.moves++;
    if (game.id === 'rainbow') rrInput(t); else tlInput(t);
  }
  const RR = {
    west: { d: 'You stand west of Rainbow Row, a line of houses painted like an open box of crayons. A small mailbox leans by the gate. Paths go NORTH to the market, SOUTH to the Battery and EAST down a narrow alley.', n: 'market', s: 'battery', e: 'alley' },
    market: { d: 'The City Market. A vendor sells boiled peanuts and, inexplicably, soldering irons. A paper boat of fried shrimp sits unattended. SOUTH goes back.', s: 'west' },
    battery: { d: 'The Battery. Old cannons point at a harbor full of sailboats. A pelican regards you with deep suspicion. NORTH goes back.', n: 'west' },
    alley: { d: 'A narrow cobblestone alley.', w: 'west' },
    workshop: { d: 'Behind the green door: a tiny workshop, warm and lamplit. On the bench, a note: "Whoever finds this has the right instincts. Come build something." It is signed by everyone in the Clubhouse.' },
  };
  function rrLook() {
    const g = game; const r = RR[g.room];
    if (g.room === 'alley' && !g.lit) { out('It is very dark. You hear water dripping somewhere. You could go WEST.'); return; }
    let d = r.d;
    if (g.room === 'alley') d += ` A green door has a sticker of a palmetto under a circuit-board moon. It is ${g.unlocked ? 'open, and steps lead DOWN.' : 'locked.'} WEST goes back.`;
    if (g.room === 'market' && (g.inv.includes('shrimp') || g.fed)) d = d.replace(' A paper boat of fried shrimp sits unattended.', '');
    if (g.room === 'battery' && g.fed) d = d.replace(' A pelican regards you with deep suspicion.', ' The pelican looks content.');
    out(d);
  }
  function rrInput(t) {
    const g = game; const w = t.replace(/^(go|walk) /, '').replace(/\b(the|a|an)\b/g, ' ').replace(/\s+/g, ' ').trim(); const [verb, ...rest] = w.split(' '); const o = rest.join(' ');
    const dirs = { n: 'n', north: 'n', s: 's', south: 's', e: 'e', east: 'e', w: 'w', west: 'w', d: 'd', down: 'd' };
    if (verb === 'help') { out('Try LOOK, N/S/E/W/DOWN, OPEN, TAKE, READ, GIVE, TURN ON, UNLOCK, INVENTORY.'); return; }
    if (verb === 'look' || verb === 'l') return rrLook();
    if (verb === 'i' || verb === 'inventory') { out(g.inv.length ? 'You carry: ' + g.inv.join(', ') + '.' : 'Your pockets are empty.'); return; }
    if (dirs[verb]) {
      const d = dirs[verb];
      if (g.room === 'alley' && d === 'd') {
        if (!g.unlocked) { out('The door is locked.'); return; }
        g.room = 'workshop'; rrLook(); out(`You solved Rainbow Row in ${g.moves} moves. Type QUIT to return to the cabinet.`, 'big'); award('rainbow'); return;
      }
      if (g.room === 'alley' && !g.lit && d !== 'w') { out('You stumble in the dark. Better go WEST.'); return; }
      const nx = RR[g.room][d]; if (!nx) { out('You can\'t go that way.'); return; }
      g.room = nx; rrLook(); return;
    }
    if (verb === 'open' && /mailbox/.test(o) && g.room === 'west') { if (g.mailbox) { out('It\'s already open.'); return; } g.mailbox = true; out('Inside the mailbox: a leaflet and a pocket flashlight.'); return; }
    if (verb === 'take' || verb === 'get') {
      if (/leaflet/.test(o) && g.room === 'west' && g.mailbox && !g.inv.includes('leaflet')) { g.inv.push('leaflet'); out('Taken.'); return; }
      if (/flashlight|light/.test(o) && g.room === 'west' && g.mailbox && !g.inv.includes('flashlight')) { g.inv.push('flashlight'); out('Taken.'); return; }
      if (/shrimp/.test(o) && g.room === 'market' && !g.inv.includes('shrimp') && !g.fed) { g.inv.push('shrimp'); out('Taken. The vendor pretends not to see.'); return; }
      out('You can\'t see that here.'); return;
    }
    if (verb === 'read' && g.inv.includes('leaflet')) { out('"Pelicans accept shrimp. Alleys accept flashlights. Doors accept keys."'); return; }
    if ((verb === 'turn' || verb === 'light') && g.inv.includes('flashlight')) { g.lit = true; out('The flashlight clicks on.'); if (g.room === 'alley') rrLook(); return; }
    if (verb === 'give' && /shrimp/.test(o) && g.room === 'battery' && g.inv.includes('shrimp')) { g.inv = g.inv.filter((x) => x !== 'shrimp'); g.inv.push('brass key'); g.fed = true; out('The pelican inhales the shrimp, then coughs up a small brass key. Gross, but generous.'); return; }
    if (verb === 'unlock' && g.room === 'alley' && g.lit) { if (!g.inv.includes('brass key')) { out('You need a key.'); return; } g.unlocked = true; out('The brass key turns. The green door creaks open. Steps lead DOWN.'); return; }
    out(pick(['Nothing happens.', 'The pelican, somewhere, judges you.', 'That doesn\'t seem to help.']));
  }
  function tlShow() { out('  ' + game.gates.map((x, i) => `${i + 1}:${x ? '[≈]' : '[ ]'}`).join('  ') + '   ' + game.gates.map((x, i) => `[[${i + 1}|${i + 1}]]`).join(' ')); }
  function tlInput(t) {
    if (t === 'reset') { game.gates = [1, 0, 0, 1]; game.moves = 0; tlShow(); return; }
    const n = Number((t.match(/[1-4]/) || [])[0]);
    if (!n) { out('Pull a lever: type 1, 2, 3 or 4. RESET starts over.'); return; }
    [n - 2, n - 1, n].forEach((i) => { if (i >= 0 && i < 4) game.gates[i] ^= 1; });
    tlShow();
    if (game.gates.every(Boolean)) { out(`The marsh fills with a contented gurgle. Solved in ${game.moves} pulls. Type QUIT to return to the cabinet.`, 'big'); award('tides'); }
  }

  const LANTERN_WORDS = /^(lantern hour|the lantern hour|lantern|lanterns|light lantern|light a lantern|back room|the back room|enter back room|open back room|go behind bookshelf)$/;
  /* ---- the Lantern Hour: a small, voluntary cooperative experience (lantern.js). Solo here, with
     characters holding the other lanterns. No score, no timer, and the rest of the Clubhouse stays lit. */
  let lantern = null;
  let lanternFrom = 'normal'; // the question (name, interests) to return to, if the Back Room was opened from one
  function lanternInvite() {
    if (S.backroom && S.backroom.done) out(`Behind the bookshelf, the Back Room is open now: ${S.backroom.result.name}. [[GO IN|lantern hour]] · [[A NEW EVENING|lantern hour new]] (start the room over, with different company) · or carry on.`);
    else out(`The bookshelf swings on a hinge. Behind it: a door, a draft, and a row of unlit lanterns. A note on the door says THE LANTERN HOUR: BRING COMPANY. It's a small cooperative puzzle about deciding together what a forgotten room should become. Entirely optional, no score. [[LIGHT A LANTERN|lantern hour]]${io.coop && io.coop.available() ? (io.coop.invitation() ? ' · [[JOIN THE OTHERS|join lantern]]' : ' · [[WITH OTHER MEMBERS|lantern hour with others]]') : ''} · or carry on${S.backroom ? ' (your lanterns are still inside, where you left them)' : ''}.`);
  }
  function startLantern(fresh) {
    if (S.backroom && S.backroom.done && !fresh) { out(`The Back Room is ${S.backroom.result.name}. ${S.backroom.result.line}`); out('[[A NEW EVENING|lantern hour new]] starts the room over, or carry on.', 'amb'); return false; }
    const pool = CHARACTERS.slice(); const comp = [];
    while (comp.length < 2 && pool.length) comp.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
    const resume = !fresh && S.backroom && !S.backroom.done;
    lantern = createSolo({ player: S.name || 'You', companions: comp.map((p) => ({ id: p.id, name: p.name + CHARACTER_MARK })), random, saved: resume ? S.backroom : null });
    lanternFrom = mode === 'lantern' ? lanternFrom : mode; mode = 'lantern';
    for (const l of resume ? lantern.resume() : lantern.start()) out(l.text, l.cls);
    S.backroom = lantern.state;
    if (!resume) io.activity && io.activity('lantern_hour_solo', 'start');
    return false;
  }
  function lanternInput(v) {
    if (!lantern) { mode = 'normal'; return; }
    const wasDone = lantern.state.done;
    const r = lantern.input(v);
    for (const l of r.lines) out(l.text, l.cls);
    S.backroom = lantern.state;
    if (!wasDone && lantern.state.done) io.activity && io.activity('lantern_hour_solo', 'finish');
    if (r.end === 'postcard') {
      S.postcards = (S.postcards || []).concat([{ room: lantern.state.result.name, month: new Date(now()).toISOString().slice(0, 7), with: lantern.state.seats.filter((p) => !p.human).map((p) => p.name) }]).slice(-12);
      out(`You keep a postcard: "${lantern.state.result.name}", with ${lantern.state.seats.filter((p) => !p.human).map((p) => p.name).join(' and ')}. It's saved in this browser only. POSTCARDS shows them.`, 'amb');
    }
    if (r.end === 'left') {
      lantern = null; mode = lanternFrom; lanternFrom = 'normal';
      if (mode === 'name') out('(Back to the question: what should the characters call you? Any name works.)', 'amb');
      else if (mode === 'tags') out('(Back to the question: pick a few numbers for what you\'re into, or type SKIP.)', 'amb');
      else exits();
    }
  }
  /* ---- the Lantern Hour with other members (coop.js; off unless enabled). The server keeps the round;
     every browser replays the same log. Postcards from shared evenings carry no names. */
  const SHARED_WORDS = /^(lantern hour with others|lantern with others|light lantern for others|light a lantern for others|invite to lantern hour|lantern hour together)$/;
  const JOIN_WORDS = /^(join lantern|join lantern hour|join lanterns|lantern join|join back room|take lantern)$/;
  function enterShared() { lanternFrom = mode === 'lantern-shared' ? lanternFrom : mode; mode = 'lantern-shared'; save(); }
  function sharedInvite() {
    if (S.room !== 'lounge') { out('The Lantern Hour starts behind the lounge {bookshelf}. Go to the lounge first.'); return; }
    io.coop.invite().then((ok) => { if (ok) enterShared(); });
  }
  function sharedJoin() {
    if (S.room !== 'lounge') { out('The Lantern Hour starts behind the lounge {bookshelf}. Go to the lounge first.'); return; }
    io.coop.accept().then((ok) => { if (ok) enterShared(); });
  }
  function sharedInput(v) {
    const r = io.coop.input(v);
    if (r.end === 'postcard' && r.result) {
      S.postcards = (S.postcards || []).concat([{ room: r.result.name, month: new Date(now()).toISOString().slice(0, 7), with: ['other members'], shared: true }]).slice(-12);
      out(`You keep a postcard: "${r.result.name}", from an evening with other members. No names are on it, and it's saved in this browser only. POSTCARDS shows them.`, 'amb');
    }
    if (r.end === 'left') { mode = lanternFrom; lanternFrom = 'normal'; if (mode === 'normal') exits(); }
  }
  function postcards() {
    const list = Array.isArray(S.postcards) ? S.postcards : [];
    out(list.length ? 'Postcards (kept in this browser only):\n' + list.map((c) => `  ${c.month}: ${c.room}, with ${c.with.join(' and ')}`).join('\n') : 'No postcards yet. The Lantern Hour leaves one if you like: behind the lounge {bookshelf}.');
    return false;
  }

  /* ---- meta */
  function help() {
    out(`Type plain English or tap the underlined words. Names ending in ${CHARACTER_MARK} are fictional characters.
  Moving:  NORTH (N), SOUTH, EAST, WEST, UP, DOWN, GO TO LOUNGE, FOLLOW MAYA
  Looking: LOOK, EXAMINE (X) thing, LOOK UNDER, SEARCH, MAP, WHO
  Talking: TALK TO name, ASK name ABOUT topic, WAVE, GIVE thing TO name · RETURN lost item
  Things:  TAKE, DROP, OPEN, MOVE, PUSH, PULL, TURN ON, PUT thing ON SHELF, INVENTORY (I)
  Members: DESK opens every member service at once: Innovation Engine, chat, Discord, events, news and more. HOST helps you choose where to begin.
  Real:    EVENTS (lobby), NEEDS (workshop), ${io.guestbook ? 'GUESTBOOK' : 'BBS (lounge)'}, ENGINE, PROPOSE idea, NEARIFY / TUNE RADIO, SIGN IN, REAL
  Guestbook: GUESTBOOK (read, anywhere), SIGN GUESTBOOK words (kept; members) · OLD PAGES, DOODLE words (fictional)
  Workshop: PROJECTS, NEEDS HELP, OPPORTUNITIES, SKILLS, COLLABORATE, NEW PROJECT (members; Innovation Engine)
  Members: WAVE, WAVE TO name, SAY words (or "words), MUTE name, BLOCK name, BLOCKS, REPORT name
           (signed-in members who chose to be visible, in the same room) · TALK RULES
  Sandbox: MURAL STUDIO (paint a pixel canvas), PLAY SOUND LAB · GAMES at the cabinet · Together: LANTERN HOUR (cooperative, no score; behind the lounge bookshelf) · Early access: FEEDBACK
  Meta:    SCORE, HINT, SOUND ON/OFF, AGAIN (G), BRIEF/VERBOSE, RESTART
Five fictional souvenirs belong on the lobby shelf. Real accomplishments appear in your private TROPHIES.`);
    return false;
  }
  function hint() {
    const h = [];
    if (!S.pts.host) h.push('Talk to HOST at the lobby desk.');
    if (!S.pts.board) h.push('The lobby bulletin board has the real event calendar.');
    if (!S.flags.mat) h.push('The doormat on the porch has a lumpy corner.');
    if (!S.pts.coffee) h.push('Kettle, in the lounge, makes free (imaginary) drinks. Drinks make good gifts.');
    if (!S.flags.rug) h.push('The lounge rug has been lifted many times.');
    if (S.flags.trap && where('worklight') !== 'me') h.push('The Archive is dark. The workshop pegboard has a work light.');
    if (where('pineapple') === 'vane') h.push('The pineapple on the roof is held by one screw. The pegboard has a screwdriver.');
    if (!S.flags.coil) h.push('Rosa likes people who paint the mural while she\'s around.');
    if (where('bridge') === 'printer') h.push(printPct() < 1 ? 'The 3D printer is still going.' : 'The 3D printer finished something.');
    if (TREASURES.some((t) => where(t) === 'me')) h.push('Souvenirs you carry belong on the lobby shelf.');
    out('HOST whispers: "' + (h.length ? pick(h) : 'You\'ve found nearly everything. Now just hang out.') + '"');
    return false;
  }
  function who() {
    const pr = presence();
    const chars = `Characters around the building (all fictional):\n${CHARACTERS.map((p) => `  ${N(p).padEnd(7)} ${rOf(p) === 'away' ? 'out' : ROOMS[rOf(p)].name}`).join('\n')}\n  Pixel◇  ${ROOMS[S.cat].name}`;
    const bbs = io.guestbook ? 'Kept conversation is in the [[GUESTBOOK|guestbook]] (the BBS\'s board).' : `Real conversation happens on the ${door('bbs', 'BBS')}.`;
    if (!pr.available) { out(`${chars}\nReal people: the Clubhouse doesn't show who else is visiting yet. ${bbs}`); return false; }
    if (pr.status !== 'visible') { out(`${chars}\nReal members: only those who chose to be visible appear, and only to each other. Press Appear to members here in the panel to join them. ${bbs}`); return false; }
    out(chars);
    // Names in their own plain-text line (never markup), so they can also be cleared from the window later.
    const names = others(pr);
    const nm = ROOMS[pr.shown] ? ROOMS[pr.shown].name : 'Clubhouse';
    rich([`Real members in ${/^The /.test(nm) ? nm : 'the ' + nm} (visible by choice): `, ...(names.length ? nameList(names) : ['nobody else yet']), '.']);
    const away = othersElsewhere(pr).map(([r, n]) => `${ROOMS[r].name}: ${n}`);
    out(`${away.length ? `Other rooms (head counts only): ${away.join(', ')}.\n` : ''}${bbs}`);
    return false;
  }
  const talkOn = () => !!(io.social && io.social.available && io.social.available());
  function realStatus() {
    const id = real.identity(); const ev = real.events(); const nd = real.needs();
    const s = (x) => ({ loading: 'loading…', ok: 'connected', partial: 'partly connected', unavailable: 'unreachable right now' }[x] || x);
    out('WHAT\'S REAL HERE', 'room');
    out(`Real and live:
  · Your sign-in: ${({ member: 'signed in as ' + id.name, checking: 'checking…', 'no-profile': 'signed in, no active member profile', disabled: 'signed in, member features unavailable', unknown: 'couldn\'t be checked right now' })[id.state] || 'visiting, not signed in'} (read-only)
  · Events on the lobby board: ${s(ev.status)} (the same calendar as the homepage)
  · Trophy Case: your private, opt-in, read-only milestones from real projects and permitted Nearify connection records. No details about other people are retrieved or stored.
  · Community needs on the pegboard: ${s(nd.status)} (published on Innovation Engine)${io.workshop ? `
  · The Workshop's project board, opportunities, skills and collaborators: real Innovation Engine data for signed-in members. Asking to join, sharing interest and creating a project happen only after you CONFIRM.` : ''}
  · ${io.guestbook ? 'The Guestbook: the community\'s kept conversation, read and signed here by members.\n  · Doors: ' : 'Doors: the BBS (in the lounge), '}Innovation Engine, Nearify, the member portal and Meetup. They open the real apps, with their own sign-in and rules.${presence().available ? `
  · Presence: ${presence().status === 'visible' ? 'you\'re visible' : 'you\'re not visible'}. Opt-in for members: names only to members in the same room, head counts elsewhere, nothing kept afterwards.` : ''}${talkOn() ? `
  · Talking: WAVE and SAY reach the visible members in your room. Messages are deleted after 10 minutes and never saved with your adventure. Mute, block and report are available. TALK RULES explains them.` : ''}
Fictional:
  · Every character marked ${CHARACTER_MARK}, the yarn wall, the benches, drinks, treasures and puzzles
  · The game cabinet's adventures and puzzles
  · Your score, guestbook lines, answers, mural paint and idea cards. These save only in this browser.
Not here yet:
  · ${talkOn() ? `Talking to visitors who aren't signed in, and conversation history (${io.guestbook ? 'the Guestbook keeps conversation' : 'the BBS keeps a public history'})` : presence().available ? `Talking to other real visitors inside the Clubhouse (${io.guestbook ? 'kept conversation is in the Guestbook' : 'that happens on the BBS'})` : 'Seeing or talking to other real visitors inside the Clubhouse'}
  · Nearify introductions, contact details and relationship management. These stay in Nearify.`);
    return false;
  }
  function mapText() {
    io.print({ kind: 'pre', text: `                 [ ROOF ]
                    |
 +-----------------------------------+
 |              SANDBOX              |
 +-----------------------------------+
     |             |             |
 +--------+   +--------+   +----------+
 | LOUNGE |---| LOBBY  |---| WORKSHOP |
 +--------+   +--------+   +----------+
     :             |
 [ARCHIVE?]   [ PORCH ]` });
    out('You are in ' + ROOMS[S.room].name.toLowerCase() + '.', 'amb'); return false;
  }

  function modeInput(v) {
    const m = mode; mode = 'normal';
    if (m === 'name') {
      const id = real.identity();
      if (/^y(es)?$/i.test(v) && id.state === 'member') S.name = id.name.split(' ')[0].slice(0, 20);
      else S.name = v.replace(/[^\p{L}\p{N}\- ']/gu, '').trim().slice(0, 20) || 'guest';
      out(`Nice to meet you, ${S.name}.\nWhat are you into? Type a few numbers, or SKIP. (This shapes the game's hints and stays in this browser.)\n` + TAG_KEYS.map((k, i) => `  ${String(i + 1).padStart(2)}. ${TAGS[k]}`).join('\n'));
      mode = 'tags'; return;
    }
    if (m === 'tags') {
      const nums = (v.match(/\d+/g) || []).map((n) => TAG_KEYS[+n - 1]).filter(Boolean);
      S.tags = [...new Set(nums)].slice(0, 5);
      out(S.tags.length ? `Noted: ${S.tags.map((t) => TAGS[t]).join(', ')}.` : 'No problem. You can be a mystery.');
      out(`Everyone you'll meet in here is a character, marked ${CHARACTER_MARK}. The calendar, the community needs${io.guestbook ? ', the Guestbook' : ''} and the doors to ${io.guestbook ? '' : 'the BBS, '}Innovation Engine and Nearify are real. Type REAL any time to check which is which.`, 'amb');
      arrival(); S.flags.seen_porch = 1; return;
    }
    if (m === 'sign') { sign(v); return; }
    if (m === 'answer') { answer(v); return; }
    if (m === 'restart') {
      if (/^y(es)?$/i.test(v.trim())) { store.clear(); S = normalize(null); last = ''; mode = 'name'; out('Starting a new game.', 'amb'); boot(); return; }
      mode = restartFrom; restartFrom = 'normal';
      out('Carry on, then. Nothing was changed.');
    }
  }

  /* ---- the world moves */
  const ADJ = { lobby: ['lounge', 'workshop', 'sandbox'], lounge: ['lobby', 'sandbox'], workshop: ['lobby', 'sandbox'], sandbox: ['lobby', 'lounge', 'workshop', 'roof'], roof: ['sandbox'] };
  function moveChar(p, to) {
    const from = rOf(p); if (from === to) return; S.npc[p.id].room = to;
    if (from === S.room && lit()) out(`${N(p)} ${to === 'away' ? 'heads out the front door.' : 'wanders off toward ' + ROOMS[to].name.toLowerCase() + '.'}`, 'amb');
    if (to === S.room && lit()) {
      out(`${N(p)} ${from === 'away' ? 'comes in, ' + pick(['shaking rain off a jacket', 'carrying a box of donuts', 'already mid-sentence']) : 'wanders in from ' + ROOMS[from].name.toLowerCase()}.`, 'amb');
      Object.keys(O).filter(id => O[id].owner === p.id && where(id) === 'me').forEach(lostActions);
    }
  }
  function tick() {
    CHARACTERS.forEach((p) => {
      const r = rOf(p);
      if (r === 'away') { if (S.moves > (p.id === 'theo' ? 6 : 12) && random() < 0.25) moveChar(p, 'lobby'); return; }
      if (p.id === 'rosa' && S.moves < (S.flags.rosaHold || 0)) return;
      if (random() < 0.1) moveChar(p, random() < 0.6 ? (r === p.home ? pick(ADJ[r]) : p.home) : pick(ADJ[r]));
      else if (r === S.room && lit() && random() < 0.15) out(`${N(p)}: "${pick(p.lines)}"`, 'amb');
    });
    maybeCoil();
    if (random() < 0.08) { const to = pick(['lounge', 'lobby', 'workshop', 'sandbox']); if (S.cat === S.room && to !== S.room) out('Pixel◇ pads off somewhere more interesting.', 'amb'); S.cat = to; if (to === S.room) out('Pixel◇ strolls in and sits on your foot.', 'amb'); }
  }
  function ambient() {
    if (mode !== 'normal' || !S.name) return;
    const a = [
      () => out('From the sandbox, Rosa◇: "More teal." From the workshop, Maya◇: "NO."', 'amb'),
      () => out(pick(['Kettle◇ hisses dramatically, for no one.', 'Somewhere a soldering iron clicks into its stand.', 'The jukebox drifts into a new chord.', 'A gull lands on the skylight, looks in, and leaves unimpressed.']), 'amb'),
      () => { if (printPct() >= 1 && where('bridge') === 'printer') out('The 3D printer plays a little finished-job tune.', 'amb'); },
    ];
    if (random() < 0.5) pick(a)();
    else { const p = pick(CHARACTERS.filter((q) => rOf(q) !== 'away' && rOf(q) !== S.room)); if (p && random() < 0.5) moveChar(p, pick(ADJ[rOf(p)])); }
    save();
  }

  function boot() {
    out('CHARLESTONHACKS: THE CLUBHOUSE', 'big');
    out('The CharlestonHacks Member Portal · EARLY ACCESS · [[FEEDBACK|feedback]]', 'amb');
    out('Characters are fictional; community services are real. [[REAL|real]] explains the difference.', 'amb');
    out('The Member Desk is in the lobby. Type [[DESK|desk]] from anywhere to open every member service; no puzzles needed. [[HOST|host]] helps you find a place to start.', 'amb');
    out(io.guestbook ? 'Community conversation is kept in the Guestbook: [[OPEN THE GUESTBOOK|guestbook]] (or the panel). You don\'t need to play to use it.' : 'Looking for the BBS? It\'s the Lounge terminal: ' + door('bbs') + '. You don\'t need to play to use it.', 'amb');
    if (S.name) { out(`Welcome back, ${S.name}. Score: ${score()} of ${MAX_POINTS}. Rank: ${rank()}.`); arrival(); }
    else {
      mode = 'name';
      const id = real.identity();
      out('\nA breeze comes off the harbor. You\'re outside an old brick warehouse with the door propped open. What should the characters call you?');
      if (id.state === 'member') out(`(You're signed in as ${id.name}. Type YES to use your first name, or type another name. It's only used inside this game.)`, 'amb');
    }
  }

  let restartFrom = 'normal';
  function askRestart() {
    restartFrom = mode === 'restart' ? restartFrom : mode;
    mode = 'restart';
    out('Start a new game? This forgets the adventure saved in this browser' + (S.name ? ` for ${S.name}` : '') + ': room, score, inventory, treasures and puzzles. It can\'t be undone. Your CharlestonHacks account is not affected.\nType YES to start over, or anything else to keep playing.');
  }

  /** Panel and status-bar commands. These work in any mode, so a button is never taken as a name or a game move. */
  function meta(c) {
    const allowed = { real: realStatus, feedback, 'sign in': signIn, help, 'new game': askRestart, 'talk rules': () => { if (io.social) io.social.rules(); }, trophies: showTrophies };
    if (mode === 'normal') { run(c); return; }
    if (allowed[c]) { out('> ' + c, 'cmd'); allowed[c](); if (c !== 'new game') save(); return; }
    out(mode === 'cabinet' ? 'Step back from the cabinet first: type QUIT.' : mode === 'lantern' ? 'You\'re in the Back Room. Type QUIT to step out (it waits for you).' : mode === 'lantern-shared' ? 'You\'re holding a lantern in the shared Back Room. Type QUIT to step out (the others carry on).' : mode === 'tags' ? 'Pick a few numbers first, or type SKIP.' : 'Type a name first. Any name works.', 'amb');
  }

  return {
    run, boot, ambient, meta, editMural,
    /** Save now (page hidden or closing). */
    flush: () => save(),
    /** Show a different saved adventure (another account, or another tab's newer save). */
    load: (saved, message) => adopt(saved, message),
    get mode() { return mode; },
    get state() { return S; },
    snapshot() {
      return { room: S.room, roomName: ROOMS[S.room].name, name: S.name, score: score(), max: MAX_POINTS, moves: S.moves, rank: rank(),
        exits: exitList(), cat: S.cat, rooms: ROOM_ORDER.map((r) => ({ id: r, name: ROOMS[r].name.replace('The ', ''), known: r !== 'cellar' || !!S.flags.trap, chars: CHARACTERS.filter((p) => rOf(p) === r).map((p) => ({ id: p.id, name: p.name })) })),
        away: CHARACTERS.filter((p) => rOf(p) === 'away').map((p) => p.name),
        souvenirs: TREASURES.map((t) => ({ name: O[t].n[0], state: where(t) === 'case' ? 'case' : where(t) === 'me' ? 'carrying' : 'unknown' })),
        yarn: Object.entries(S.yarn).sort((a, b) => b[1].w - a[1].w).slice(0, 6).map(([id, t]) => ({ id, name: byId(id).name, w: t.w })) };
    },
  };
}
