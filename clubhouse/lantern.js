/**
 * clubhouse/lantern.js
 * The Lantern Hour: a small, voluntary cooperative experience (Phase 4, solo prototype).
 *
 * Behind the lounge bookshelf is the Back Room, sealed in 1987 because nobody could agree what it
 * should be. Each lantern lights one corner. People explore, show each other what they find, carry
 * things across the dark, experiment with an old fuse panel that can't power everything, and decide
 * together what the room becomes. Several outcomes are all good ones; none is "correct".
 *
 * Rules kept here:
 *  - No score, ranking, timer or fail state. Experiments are undoable (an overload just pops a fuse).
 *  - Nothing interprets anyone's choices as traits. The ending describes the room, not the people.
 *  - Seats are generic: the same reducer serves a person or a fictional character. In this solo
 *    prototype the other lanterns are held by characters◇, who suggest and react but never decide:
 *    the room opens only when everyone is READY, and characters follow the human's lead.
 *  - Each seat sees its own corner; the rest is known only when someone SHOWs it or uses it.
 *  - Pure: no DOM, no network, no clock. Randomness is injected (tests use a seeded source).
 */

export const AMPS = 5;
/** Verbs that clear everyone's READY (mirrored by the server; see clubhouse_coop_complete in innovation-engine). */
export const PLAN_VERBS = Object.freeze(['use', 'take', 'give', 'move', 'power', 'unplug']);
/** The rules version. A shared round pins it; a browser with a different one is asked to refresh. */
export const RULES_VERSION = 2;
export const CORNERS = ['stage', 'kitchen', 'bench', 'window'];
export const CORNER_NAMES = { stage: 'the little stage', kitchen: 'the kitchenette', bench: 'the workbench', window: 'the window nook' };
const SIGNALS = { ooh: 'Ooh, look at this.', 'try it': 'Let\'s try it.', wait: 'Wait for me.', 'not sure': 'Not sure.', 'your call': 'Your call.', ha: 'Ha!' };

/** Things in the room. amps > 0 means it can be powered from the panel. */
export const THINGS = {
  piano: { corner: 'stage', name: 'upright piano', aliases: ['piano', 'upright piano', 'piano bench', 'bench seat'], see: 'An upright piano with three keys missing, like a grin with gaps. The piano bench lid is ajar.' },
  disco: { corner: 'stage', name: 'disco ball', amps: 1, aliases: ['disco ball', 'disco', 'mirror ball', 'ball'], see: 'A disco ball the size of a watermelon, hanging from a hook marked DO NOT.' },
  projector: { corner: 'stage', name: 'slide projector', amps: 2, aliases: ['projector', 'slide projector', 'slides', 'carousel'], see: 'A slide projector with a carousel labelled "Charleston, 1987 (the good ones)".' },
  percolator: { corner: 'kitchen', name: 'percolator', amps: 1, aliases: ['percolator', 'coffee', 'coffee pot'], see: 'A dented percolator. Kettle◇, out in the lounge, would have opinions about it.' },
  fridge: { corner: 'kitchen', name: 'mini fridge', amps: 2, aliases: ['fridge', 'mini fridge', 'refrigerator'], see: 'A mint-green mini fridge. Something inside it has been waiting a long time.' },
  recipes: { corner: 'kitchen', name: 'recipe box', aliases: ['recipe box', 'recipes', 'recipe', 'box', 'recipe cards'], see: 'A tin recipe box. The top card: "Hoppin\' John for 40 (or 4 very hungry people)".' },
  radio: { corner: 'bench', name: 'ham radio', amps: 1, aliases: ['radio', 'ham radio', 'dial'], see: 'A ham radio with a dial big enough to steer a boat.' },
  iron: { corner: 'bench', name: 'soldering station', amps: 2, aliases: ['soldering station', 'soldering iron', 'iron', 'solder'], see: 'A soldering station, still with a little coil of solder on the stand.' },
  lights: { corner: 'bench', name: 'string lights', amps: 1, aliases: ['string lights', 'lights', 'crate', 'bulbs', 'crate of bulbs'], see: 'A crate of mismatched bulbs, and under them a tangle of string lights that might still work.' },
  knife: { corner: 'bench', name: 'putty knife', carry: true, aliases: ['putty knife', 'knife', 'scraper'], see: 'A putty knife, crusted with paint the colour of 1987.' },
  telescope: { corner: 'window', name: 'telescope', aliases: ['telescope', 'scope'], see: 'A brass telescope pointed hopefully at a skylight.' },
  skylight: { corner: 'window', name: 'skylight', aliases: ['skylight', 'window', 'paint'], see: 'A skylight, painted shut from the inside. Someone really didn\'t want the stars watching.' },
  fog: { corner: 'window', name: 'fog machine', amps: 2, aliases: ['fog machine', 'fog', 'smoke machine'], see: 'A fog machine with a sticker: "PROPERTY OF THE 1987 HALLOWEEN COMMITTEE".' },
  beanbags: { corner: 'window', name: 'beanbags', aliases: ['beanbags', 'beanbag', 'bean bags'], see: 'Three beanbags, slightly deflated, deeply comfortable.' },
  keys: { corner: null, name: 'three piano keys', carry: true, aliases: ['piano keys', 'three keys', 'three piano keys', 'keys'], see: 'Three piano keys, wrapped in a card that says "for safekeeping".' },
  note: { corner: null, name: 'Okafor\'s note', aliases: ['note', 'okafor', 'letter'], see: '"We sealed this room in 1987 because we couldn\'t agree what it should be. Whoever opens it: decide together. And please don\'t eat the Moon Pie. — M. Okafor"' },
};

const STATIONS = [
  '"…Lowcountry After Dark, you\'re on the air." A caller asks whether a pelican can be a friend. The host takes it very seriously.',
  'Marine weather, read by a voice so calm it could land planes: "Seas two feet. Patchy fog, mostly indoors."',
  'A slow Morse message, repeating. Maya would know what it says; to everyone else it sounds like a very patient woodpecker.',
];

/** Outcome themes. Every outcome is a good one; the ending describes the room, never the people. */
const phrase = (parts) => { const p = parts.filter(Boolean); return p.length > 1 ? `${p.slice(0, -1).join(', ')} and ${p[p.length - 1]}` : p[0] || ''; };
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const THEMES = {
  listening: { name: 'The Listening Room', test: (s) => on(s, 'radio') + (s.flags.piano === 'fixed' ? 1 : 0) + on(s, 'percolator'),
    line: (s) => `Low light, ${phrase([on(s, 'radio') && 'the radio murmuring a call-in show', on(s, 'percolator') && 'coffee on', s.flags.piano === 'fixed' && 'a piano that finally has all its teeth'])}.` },
  cinema: { name: 'The Ghost Cinema', test: (s) => (on(s, 'projector') && on(s, 'fog') ? 3 : on(s, 'projector')),
    line: (s) => (on(s, 'fog') ? 'Fog drifting through the projector beam, and 1987 glowing on the haze: a Battery picnic, a pelican, a dozen people holding one disco ball.' : 'The projector throwing 1987 onto the wall: a Battery picnic, a pelican, a dozen people holding one disco ball.') },
  kitchen: { name: 'The Midnight Kitchen', test: (s) => (on(s, 'percolator') ? on(s, 'percolator') + on(s, 'fridge') + (s.flags.recipe ? 1 : 0) : 0),
    line: (s) => `${cap(phrase([on(s, 'percolator') && 'the percolator burbling', on(s, 'fridge') && 'the fridge humming in B flat', s.flags.recipe && 'a recipe for forty pinned up like a promise']))}.` },
  sky: { name: 'The Night Sky Nook', test: (s) => (s.flags.skylight ? 2 : 0) + (s.flags.looked && s.flags.skylight ? 1 : 0) + (s.flags.skylight && amps(s) <= 1 ? 1 : 0),
    // Only what happened: the beanbags are mentioned only if someone actually sank into one.
    line: (s) => `${cap(phrase(['the skylight scraped clear', s.flags.looked && 'the telescope on Orion', s.flags.beanbags && 'a beanbag sunk under the stars']))}.` },
  dance: { name: 'The 1987 Dance Floor', test: (s) => (on(s, 'disco') ? 2 + (on(s, 'fog') || on(s, 'lights') ? 1 : 0) : 0),
    line: (s) => `${cap(phrase(['the mirror ball turning', on(s, 'fog') && 'fog curling around everyone\'s ankles', on(s, 'lights') && 'string lights overhead', on(s, 'radio') && s.flags.station >= 0 && 'the radio finding something to dance to']))}, on a floor that clearly remembers how.` },
  tinker: { name: 'The Tinker Annex', test: (s) => (on(s, 'iron') ? 2 + on(s, 'lights') : 0),
    line: (s) => `${cap(phrase(['the soldering station warm', on(s, 'lights') && 'string lights overhead', 'a workbench cleared for whatever comes next']))}.` },
};
/** Where a thing is: a corner, a seat id (carried), 'hidden' or 'used'. */
export const loc = (s, id) => (id in s.at ? s.at[id] : THINGS[id].corner);
const on = (s, id) => (s.powered.includes(id) ? 1 : 0);
const amps = (s) => s.powered.reduce((n, id) => n + (THINGS[id].amps || 0), 0);

/** What the room became. Two strong themes make a hybrid; none makes the Quiet Room. Never a ranking. */
export function outcome(s) {
  const scored = Object.entries(THEMES).map(([id, t]) => ({ id, name: t.name, line: t.line(s), v: t.test(s) })).filter((x) => x.v >= 2).sort((a, b) => b.v - a.v || a.id.localeCompare(b.id));
  if (!scored.length) return { id: 'quiet', name: 'The Quiet Room', line: 'Nothing much switched on, the lanterns left where they were: a room whose best feature turned out to be the dark, and the company.' };
  if (scored.length >= 2 && scored[1].v >= scored[0].v - 1) return { id: `${scored[0].id}+${scored[1].id}`, name: `${scored[0].name}, mostly (and a little ${scored[1].name.replace(/^The /, '')})`, line: `${scored[0].line} ${scored[1].line}` };
  return { id: scored[0].id, name: scored[0].name, line: scored[0].line };
}

export function findThing(words) {
  const w = String(words || '').toLowerCase().trim();
  if (!w) return null;
  for (const [id, t] of Object.entries(THINGS)) if (t.aliases.some((a) => a === w)) return id;
  for (const [id, t] of Object.entries(THINGS)) if (t.aliases.some((a) => w.includes(a))) return id;
  return null;
}

/**
 * A fresh room. seats: [{ id, name, human }] (2–4). Each seat gets a different corner; with fewer than
 * four, one corner stays dark until someone carries a lantern there.
 */
export function freshRoom(seats, random = Math.random) {
  const corners = CORNERS.slice();
  for (let i = corners.length - 1; i > 0; i -= 1) { const j = Math.floor(random() * (i + 1)); [corners[i], corners[j]] = [corners[j], corners[i]]; }
  const s = {
    v: 1,
    order: corners, // the order lanterns are dealt corners in (from the shared seed)
    seats: [],
    known: [], seen: {}, powered: [], ready: [],
    at: { knife: 'bench', keys: 'hidden', note: 'hidden' }, // where carried things are: a corner, a seat id, 'hidden' or 'used'
    flags: { station: -1, piano: 'missing', skylight: false, looked: false, recipe: false, moonpie: false, chirped: false, pops: 0, beanbags: false },
    done: false, result: null,
  };
  for (const p of seats.slice(0, 4)) seat(s, p.id, p.name, !!p.human);
  return s;
}

/** A lantern is lit: a new seat, or a seat someone left taken again. It gets its old corner if that's
 * free, otherwise the first free corner in the dealt order. Returns false if all four corners are lit. */
function seat(s, id, name, human = false) {
  const taken = (c) => s.seats.some((p) => p.present && p.corner === c);
  let p = s.seats.find((x) => x.id === id);
  const corner = p && !taken(p.corner) ? p.corner : (s.order || CORNERS).find((c) => !taken(c));
  if (!corner) return false;
  if (p) Object.assign(p, { name, corner, present: true, human });
  else { p = { id, name, human, corner, present: true }; s.seats.push(p); }
  see(s, p);
  return p;
}

/** Someone joins a shared round (logged by the server, with their verified name). */
export function join(s, seatId, name) {
  if (s.done) return [];
  const already = s.seats.find((x) => x.id === seatId && x.present);
  if (already) return [];
  const p = seat(s, seatId, String(name || 'Someone').slice(0, 80));
  if (!p) return [];
  return [{ to: 'all', text: `${p.name} lights a lantern at ${CORNER_NAMES[p.corner]}.`, cls: 'amb' }];
}
/** A lantern sees its own corner: those things are remembered by that seat (but not yet shown to anyone). */
function see(s, seat) {
  const here = Object.keys(THINGS).filter((id) => loc(s, id) === seat.corner);
  s.seen = s.seen || {}; s.seen[seat.id] = [...new Set([...(s.seen[seat.id] || []), ...here])];
  return here;
}

/**
 * The reducer. One action by one seat; returns lines for everyone ({ to: 'all' | seatId, text, cls }).
 * Verbs: look, examine, show, use, take, give, move, power, unplug, panel, signal, ready, unready, leave.
 */
export function act(s, seatId, verb, arg = {}) {
  const me = s.seats.find((p) => p.id === seatId && p.present);
  const lines = [];
  const all = (text, cls) => lines.push({ to: 'all', text, cls });
  const mine = (text, cls) => lines.push({ to: seatId, text, cls });
  if (!me || s.done) { mine(s.done ? 'The Back Room is open now. QUIT to step back out.' : 'You aren\'t holding a lantern here.'); return lines; }
  const name = me.name;
  const here = (id) => loc(s, id) === me.corner || loc(s, id) === me.id;
  const visible = (id) => here(id) || s.known.includes(id);
  const learn = (id) => { if (!s.known.includes(id)) s.known.push(id); };
  const unready = () => { if (s.ready.length) { s.ready = []; all('(Plans changed, so everyone\'s READY is cleared.)', 'amb'); } };
  // Any attempt at a plan-changing action clears READY, whether or not it succeeds. Simple on purpose:
  // the server mirrors exactly this rule to know when a shared round is complete (PLAN_VERBS).
  if (PLAN_VERBS.includes(verb)) unready();

  switch (verb) {
    case 'look': {
      const things = Object.keys(THINGS).filter((id) => loc(s, id) === me.corner);
      const carrying = Object.keys(THINGS).filter((id) => loc(s, id) === me.id);
      see(s, me); // what you've seen yourself, you remember
      mine(`Your lantern lights ${CORNER_NAMES[me.corner]}: ${things.map((id) => `{${THINGS[id].aliases[0]}}`).join(', ') || 'dust, mostly'}.${carrying.length ? ` You're carrying the ${carrying.map((id) => THINGS[id].name).join(' and the ')}.` : ''}`);
      const others = s.seats.filter((p) => p.present && p.id !== me.id).map((p) => `${p.name} at ${CORNER_NAMES[p.corner]}`);
      const dark = CORNERS.filter((c) => !s.seats.some((p) => p.present && p.corner === c));
      mine(`${others.length ? 'Other lanterns: ' + others.join('; ') + '.' : 'Yours is the only lantern.'}${dark.length ? ` Dark: ${dark.map((c) => CORNER_NAMES[c]).join(', ')}. Something in there ${dark.includes('kitchen') ? (on(s, 'fridge') ? 'hums in B flat' : 'ticks like an old clock') : dark.includes('window') ? 'smells faintly of 1987 fog' : dark.includes('stage') ? 'glints' : 'ticks'}.` : ''}`, 'amb');
      if (s.known.length) mine(`Shown to everyone so far: ${s.known.map((id) => THINGS[id].name).join(', ')}.`, 'amb');
      return lines;
    }
    case 'examine': {
      const id = findThing(arg.what);
      if (!id || !visible(id) || loc(s, id) === 'hidden') { mine('It\'s too dark to see that from here. Someone with a lantern nearby could SHOW it, or you could MOVE there.'); return lines; }
      let text = THINGS[id].see;
      if (id === 'piano' && s.flags.piano === 'fixed') text = 'An upright piano with all its keys again. It looks relieved.';
      if (id === 'skylight' && s.flags.skylight) text = 'The skylight, scraped clear. Stars, actual ones.';
      if (id === 'fridge') text += on(s, 'fridge') ? ' It hums, in B flat.' : ' Unplugged, it is silent and slightly accusing.';
      if (THINGS[id].amps) text += ` (${THINGS[id].amps} amp${THINGS[id].amps > 1 ? 's' : ''} at the panel${on(s, id) ? ', on now' : ''}.)`;
      mine(text);
      return lines;
    }
    case 'show': {
      const id = findThing(arg.what);
      if (!id || !here(id)) { mine('You can only show what your own lantern lights.'); return lines; }
      if (s.known.includes(id)) { mine(`Everyone already knows about the ${THINGS[id].name}.`); return lines; }
      learn(id);
      all(`${name} holds a lantern up to the ${THINGS[id].name}: ${THINGS[id].see}`);
      return lines;
    }
    case 'use': {
      const id = findThing(arg.what);
      if (!id || !visible(id) || loc(s, id) === 'hidden') { mine('It\'s too dark to find that.'); return lines; }
      if (!here(id)) { const l = loc(s, id); const holder = s.seats.find((p) => p.id === l); mine(holder ? `${holder.name} has the ${THINGS[id].name}.` : `The ${THINGS[id].name} is in ${CORNER_NAMES[l] || 'the dark'}. Ask whoever is there, or MOVE there.`); return lines; }
      return use(s, me, id, lines, all, mine, learn, unready);
    }
    case 'take': {
      const id = findThing(arg.what);
      if (!id || !THINGS[id].carry || loc(s, id) !== me.corner) { mine('That isn\'t something you can pick up here.'); return lines; }
      s.at[id] = me.id; learn(id);
      all(`${name} picks up the ${THINGS[id].name}.`);
      return lines;
    }
    case 'give': {
      const id = findThing(arg.what); const to = s.seats.find((p) => p.present && p.id !== me.id && (p.id === arg.to || p.name.toLowerCase().replace(/[^a-z]/g, '') === String(arg.to || '').toLowerCase().replace(/[^a-z]/g, '')));
      if (!id || s.at[id] !== me.id) { mine('You aren\'t carrying that.'); return lines; }
      if (!to) { mine('Give it to whom? Name someone holding a lantern.'); return lines; }
      s.at[id] = to.id;
      all(`${name} passes the ${THINGS[id].name} across the dark to ${to.name}.`);
      return lines;
    }
    case 'move': {
      const c = CORNERS.find((x) => x === arg.corner || CORNER_NAMES[x].includes(String(arg.corner || '')));
      if (!c) { mine(`Move where? ${CORNERS.map((x) => `[[${CORNER_NAMES[x].replace('the ', '').toUpperCase()}|move ${x}]]`).join(' ')}`); return lines; }
      if (c === me.corner) { mine('Your lantern is already there.'); return lines; }
      if (s.seats.some((p) => p.present && p.corner === c)) { mine(`Someone's lantern is already at ${CORNER_NAMES[c]}. Each lantern lights its own corner.`); return lines; }
      const from = me.corner; me.corner = c; // carried things come along (they're located by who holds them)
      all(`${name} carries a lantern from ${CORNER_NAMES[from]} to ${CORNER_NAMES[c]}. ${CORNER_NAMES[from].replace(/^t/, 'T')} goes dark.`);
      const now = see(s, me);
      mine(`Your lantern now lights ${CORNER_NAMES[c]}: ${now.map((id) => `{${THINGS[id].aliases[0]}}`).join(', ') || 'dust, mostly'}.`);
      return lines;
    }
    case 'power':
    case 'unplug': {
      const id = findThing(arg.what);
      if (!id || !THINGS[id].amps) { mine('The panel has switches for: ' + Object.keys(THINGS).filter((k) => THINGS[k].amps && (s.known.includes(k) || here(k))).map((k) => THINGS[k].name).join(', ') + '. (Others are still in the dark.)'); return lines; }
      if (!s.known.includes(id) && !here(id) && !((s.seen || {})[me.id] || []).includes(id)) { mine('Nobody knows what that switch is for yet. Somebody would have to find it first.'); return lines; }
      if (verb === 'unplug') {
        if (!on(s, id)) { mine(`The ${THINGS[id].name} isn't on.`); return lines; }
        s.powered = s.powered.filter((x) => x !== id); unready();
        all(`${name} flips the ${THINGS[id].name} off. (${amps(s)} of ${AMPS} amps in use.)`);
        return lines;
      }
      if (on(s, id)) { mine(`The ${THINGS[id].name} is already on.`); return lines; }
      learn(id); s.powered.push(id); unready();
      if (amps(s) > AMPS) {
        s.flags.pops += 1; s.powered = [];
        all(`${name} flips on the ${THINGS[id].name}. Everything brightens, hums, and then: POP. The old fuse gives up. Everything goes off, a moth flies out of the panel looking betrayed, and the fuse screws back in. Nothing's broken. (The panel only manages ${AMPS} amps.)`);
        return lines;
      }
      all(`${name} flips on the ${THINGS[id].name}. ${powerLine(s, id)} (${amps(s)} of ${AMPS} amps in use.)`);
      if (id === 'fog' && !s.flags.chirped) { s.flags.chirped = true; all('A smoke detector somewhere above chirps a small, disappointed song. Out in the lounge, Kettle◇ chirps back.', 'amb'); }
      return lines;
    }
    case 'panel': {
      const sw = Object.keys(THINGS).filter((k) => THINGS[k].amps && (s.known.includes(k) || here(k) || ((s.seen || {})[me.id] || []).includes(k)));
      mine(`THE FUSE PANEL · ${amps(s)} of ${AMPS} amps in use.\n` + (sw.length ? sw.map((k) => `  ${on(s, k) ? '[ON ]' : '[off]'} ${THINGS[k].name} (${THINGS[k].amps})  ${on(s, k) ? `[[OFF|unplug ${THINGS[k].aliases[0]}]]` : `[[ON|power ${THINGS[k].aliases[0]}]]`}`).join('\n') : '  Unlabelled switches. Find out what they do first.'));
      return lines;
    }
    case 'signal': {
      const t = SIGNALS[arg.what];
      if (!t) { mine('Signals: ' + Object.keys(SIGNALS).map((k) => `[[${k.toUpperCase()}|${k}]]`).join(' ')); return lines; }
      all(`${name}: “${t}”`, 'sig');
      return lines;
    }
    case 'ready': {
      if (!s.ready.includes(me.id)) s.ready.push(me.id);
      const present = s.seats.filter((p) => p.present);
      all(`${name} is ready to open the room. (${s.ready.length} of ${present.length} ready.)`, 'amb');
      if (present.every((p) => s.ready.includes(p.id))) finish(s, all);
      return lines;
    }
    case 'unready': {
      s.ready = s.ready.filter((x) => x !== me.id);
      all(`${name} isn't ready yet.`, 'amb');
      return lines;
    }
    case 'leave': return leave(s, me.id);
    default: mine('Try LOOK, EXAMINE, SHOW, TRY, TAKE, GIVE, MOVE, PANEL, a signal, READY or QUIT.'); return lines;
  }
}

function powerLine(s, id) {
  if (id === 'disco') return on(s, 'fog') ? 'The mirror ball turns, and the fog catches every speck of light. It is, frankly, 1987 in here.' : 'The mirror ball turns slowly, throwing little squares of light across everyone\'s face.';
  if (id === 'fog') return on(s, 'projector') ? 'Fog rolls into the projector beam, and the old slides hang in the air like ghosts.' : on(s, 'disco') ? 'Fog rolls in under the mirror ball. It is, frankly, 1987 in here.' : 'Fog rolls across the floor and politely up everyone\'s ankles.';
  if (id === 'projector') return on(s, 'fog') ? 'The beam hits the fog and the slides hang in the air like ghosts.' : 'A slide clicks onto the wall: a Battery picnic, everyone squinting into the sun.';
  if (id === 'fridge') return 'The fridge shudders awake and starts humming, in B flat.';
  if (id === 'percolator') return 'The percolator starts to burble, like it\'s been waiting to say something.';
  if (id === 'radio') return 'The radio warms up with a soft orange glow. TRY the radio to tune it.';
  if (id === 'iron') return 'The soldering station warms with a smell of rosin and good intentions.';
  if (id === 'lights') return 'The string lights flicker, consider it, and come on, about two thirds of them.';
  return 'It comes on.';
}

function use(s, me, id, lines, all, mine, learn, unready) {
  const name = me.name;
  if (id === 'piano') {
    if (s.at.keys === me.id) { s.flags.piano = 'fixed'; s.at.keys = 'used'; learn('piano'); unready(); all(`${name} presses the three keys back into place. The piano plays a full chord for the first time since 1987. Somebody claps.`); return lines; }
    if (s.at.note === 'hidden') { s.at.note = me.corner; learn('note'); learn('piano'); all(`${name} lifts the piano bench lid. Inside, a folded note: ${THINGS.note.see}`); return lines; }
    if (s.flags.piano === 'fixed') { all(`${name} plays a few bars. The piano, whole again, sounds delighted.${on(s, 'fridge') ? ' The fridge hums along in B flat.' : ''}`); return lines; }
    all(`${name} plays a tune. Three notes are missing, so it comes out like a question.`); return lines;
  }
  if (id === 'recipes') {
    if (s.at.keys === 'hidden') { s.at.keys = me.corner; learn('keys'); s.flags.recipe = true; all(`${name} flips through the recipe box. Behind "Hoppin' John for 40" are three piano keys wrapped in a card that says "for safekeeping".`); return lines; }
    s.flags.recipe = true; mine('Hoppin\' John for 40, Okra Soup for 12, and "Coffee: stronger than you think".'); return lines;
  }
  if (id === 'fridge') {
    if (!s.flags.moonpie) { s.flags.moonpie = true; all(`${name} opens the fridge. Inside: a single Moon Pie, dated 1987. ${name} closes the door again, respectfully.`); return lines; }
    mine('The Moon Pie is still there. It will outlast us all.'); return lines;
  }
  if (id === 'radio') {
    if (!on(s, 'radio')) { mine('The dial turns, but the radio needs power from the panel first.'); return lines; }
    s.flags.station = (s.flags.station + 1) % STATIONS.length; all(`${name} turns the dial. ${STATIONS[s.flags.station]}`); return lines;
  }
  if (id === 'skylight') {
    if (s.flags.skylight) { mine('It\'s already clear. Look up.'); return lines; }
    if (s.at.knife !== me.id) { mine('The paint is thick. Something flat and stubborn would scrape it off, like a putty knife.'); return lines; }
    s.flags.skylight = true; learn('skylight'); unready(); all(`${name} scrapes the skylight with the putty knife. Flakes of 1987 drift down, and then: stars.`); return lines;
  }
  if (id === 'telescope') {
    s.flags.looked = true;
    all(s.flags.skylight ? `${name} looks through the telescope. Orion, crisp and enormous. Everybody wants a turn.` : `${name} looks through the telescope. A lovely, detailed view of paint.`); return lines;
  }
  if (id === 'beanbags') { s.flags.beanbags = true; all(`${name} sinks into a beanbag with a long, honest sigh.`); return lines; }
  if (id === 'knife' || id === 'keys') { mine(`TAKE the ${THINGS[id].name} to carry it, or GIVE it to someone.`); return lines; }
  if (THINGS[id].amps) { mine(`The ${THINGS[id].name} runs off the fuse panel: [[PANEL|panel]].`); return lines; }
  mine('Nothing obvious happens. It\'s a nice thing, though.');
  return lines;
}

function finish(s, all, intro = 'Everyone\'s ready. The lanterns go up on the hooks by the door, and you all look at what you made.') {
  s.done = true;
  s.result = outcome(s);
  all(intro, 'room');
  all(`THE BACK ROOM became ${s.result.name.toUpperCase()}.`, 'big');
  all(s.result.line);
  all(`${s.flags.pops ? `(The fuse popped ${s.flags.pops === 1 ? 'once' : s.flags.pops + ' times'} along the way. The moth has forgiven you.) ` : ''}It will be there next time anyone comes in. [[KEEP A POSTCARD|keep postcard]] (kept in this browser only) or [[QUIT|quit]] to step back out.`, 'amb');
}

/** The round is concluded without everyone being READY: the action cap or the time limit was reached.
 * The room opens as it stands, gently; it is an ending, not a failure. */
export function conclude(s) {
  const lines = [];
  if (s.done) return lines;
  finish(s, (text, cls) => lines.push({ to: 'all', text, cls }), 'The lanterns are burning low. You hang them up by the door and look at what you made together.');
  return lines;
}

/** Deterministic randomness from a shared seed (every browser deals the same corners). */
export function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Replays a shared round's log (server order) into a room. Seats are s0..s3 with the given names. */
export function replay({ seed, log, state = null }) {
  const s = state || freshRoom([], mulberry32(seed));
  const out = [];
  for (const [seq, n, verb, arg] of log) out.push(...apply(s, n, verb, arg).map((l) => ({ seq, ...l })));
  return { state: s, lines: out };
}

/** One logged action (from the server, in order). Seats are 's0'..'s3'; seat -1 is the server. */
export function apply(s, n, verb, arg = {}) {
  if (verb === 'join') return join(s, `s${n}`, arg && arg.name);
  if (verb === 'conclude') return conclude(s);
  if (verb === 'leave') return leave(s, `s${n}`, arg && arg.why === 'away' ? 'away' : null);
  return act(s, `s${n}`, verb, arg || {});
}

/** Someone leaves, goes idle or disconnects. Their carried things are set down in their corner; the
 * room keeps going for whoever remains. With nobody left (or only one person in a multi-person round),
 * the round ends gently without an outcome. */
export function leave(s, seatId, why = null) {
  const me = s.seats.find((p) => p.id === seatId && p.present);
  const lines = [];
  if (!me) return lines;
  me.present = false;
  for (const [k, v] of Object.entries(s.at)) if (v === me.id) s.at[k] = me.corner;
  s.ready = s.ready.filter((x) => x !== seatId);
  // A seat held while its tab was in the background, and not back in time, isn't a choice to leave: say so gently.
  lines.push({ to: 'all', text: why === 'away'
    ? `${me.name}'s lantern burns low and goes out while they're away. ${CORNER_NAMES[me.corner].replace(/^t/, 'T')} goes dark; anything they were carrying is left there.`
    : `${me.name} hangs up their lantern and steps out. ${CORNER_NAMES[me.corner].replace(/^t/, 'T')} goes dark; anything they were carrying is left there.`, cls: 'amb' });
  const left = s.seats.filter((p) => p.present);
  if (!left.length) s.done = true;
  else if (left.every((p) => s.ready.includes(p.id)) && s.ready.length) finish(s, (text, cls) => lines.push({ to: 'all', text, cls }));
  return lines;
}

/** Parses a typed command in the Back Room into an action, or null. */
export function parse(input) {
  const t = String(input || '').toLowerCase().replace(/[.!?,“”"]+/g, '').replace(/\b(the|a|an|my|some)\b/g, ' ').replace(/\s+/g, ' ').trim();
  let m;
  if (!t) return null;
  if (['l', 'look', 'look around'].includes(t)) return { verb: 'look' };
  if (['panel', 'fuse panel', 'fuses', 'look at panel', 'x panel', 'examine panel'].includes(t)) return { verb: 'panel' };
  if (['ready', 'im ready', 'open room', 'open it'].includes(t)) return { verb: 'ready' };
  if (['not ready', 'unready', 'wait not ready'].includes(t)) return { verb: 'unready' };
  if (['leave', 'quit', 'q', 'exit', 'step out', 'stop'].includes(t)) return { verb: 'leave' };
  if (['help', '?', 'commands'].includes(t)) return { verb: 'help' };
  if (['keep postcard', 'postcard', 'keep a postcard'].includes(t)) return { verb: 'postcard' };
  if (SIGNALS[t]) return { verb: 'signal', what: t };
  if (t === 'ooh look at this' || t === 'lets try it' || t === 'wait for me') return { verb: 'signal', what: t === 'lets try it' ? 'try it' : t === 'wait for me' ? 'wait' : 'ooh' };
  if ((m = t.match(/^ask (\w+) (?:for|to pass|to give me|to bring) (.+?)(?: to me)?$/))) return { verb: 'ask', who: m[1], what: m[2], want: true };
  if ((m = t.match(/^ask (\w+)(?: about (.+))?$/))) return { verb: 'ask', who: m[1], what: m[2] || '' };
  if ((m = t.match(/^(?:x|examine|look at|inspect|read) (.+)$/))) return { verb: 'examine', what: m[1] };
  if ((m = t.match(/^(?:show|hold up|point at|point to) (.+?)(?: to (?:everyone|all|group))?$/))) return { verb: 'show', what: m[1] };
  if ((m = t.match(/^(?:power|turn on|switch on|plug in|flip on|on) (.+)$/))) return { verb: 'power', what: m[1] };
  if ((m = t.match(/^(?:unplug|turn off|switch off|flip off|off) (.+)$/))) return { verb: 'unplug', what: m[1] };
  if ((m = t.match(/^(?:take|get|pick up|grab) (.+)$/))) return { verb: 'take', what: m[1] };
  if ((m = t.match(/^(?:give|pass|hand) (.+?) to (\w+)$/))) return { verb: 'give', what: m[1], to: m[2] };
  if ((m = t.match(/^(?:move|go|walk|carry lantern) (?:to )?(.+)$/))) return { verb: 'move', corner: m[1].replace(/^(little )/, '') };
  if ((m = t.match(/^(?:try|use|play|open|tune|scrape|look through|sit on|sit in|flip through) (.+)$/))) return { verb: 'use', what: m[1] };
  if (findThing(t)) return { verb: 'examine', what: t };
  return null;
}

/* ------------------------------------------------------------------ solo with characters */

/** Fictional companions' tastes (theirs, not the player's): what each would like the room to be. */
const TASTES = {
  maya: { theme: 'listening', likes: 'radio', say: 'I\'d keep the radio on. Somebody out there is always talking to someone.' },
  bit: { theme: 'dance', likes: 'disco', say: 'Mirror ball. I will not be taking questions.' },
  rosa: { theme: 'cinema', likes: 'projector', say: 'Those slides want to be seen big. With fog. Obviously.' },
  dev: { theme: 'tinker', likes: 'iron', say: 'A warm soldering iron is a room\'s heartbeat.' },
  june: { theme: 'kitchen', likes: 'percolator', say: 'Whatever this room is, it should have coffee in it.' },
  ama: { theme: 'sky', likes: 'skylight', say: 'I keep wondering what\'s above that paint.' },
};

/**
 * A solo round: the player plus two fictional companions holding the other lanterns.
 * companions: [{ id, name }] (names already marked as fictional). Returns { state, start(), input(text) },
 * where each call returns lines (text, cls) for the player only.
 */
export function createSolo({ player = 'You', companions, random = Math.random, saved = null }) {
  const s = saved && saved.v === 1 && Array.isArray(saved.seats) ? saved : freshRoom([{ id: 'you', name: player, human: true }, ...companions.slice(0, 3)], random);
  let beats = 0;
  const forMe = (ls) => ls.filter((l) => l.to === 'all' || l.to === 'you').map((l) => ({ text: l.text, cls: l.cls }));
  const pals = () => s.seats.filter((p) => !p.human && p.present);
  const palBy = (w) => pals().find((p) => p.id === w || p.name.toLowerCase().startsWith(String(w || '').toLowerCase()));
  const say = (p, text) => ({ text: `${p.name}: “${text}”`, cls: 'sig' });
  const unshown = (p) => Object.keys(THINGS).filter((id) => loc(s, id) === p.corner && !s.known.includes(id));

  // A companion shows the next thing in their corner (curiosity), with a remark of their own.
  function palShows(p) {
    const id = unshown(p).sort((a, b) => (a === (TASTES[p.id] || {}).likes ? -1 : b === (TASTES[p.id] || {}).likes ? 1 : 0))[0];
    if (!id) return [say(p, pick(['That\'s everything over here. Want me to carry my lantern somewhere darker?', 'Nothing else in my corner, unless you count the dust bunnies, which are large.']))];
    const out = forMe(act(s, p.id, 'show', { what: THINGS[id].aliases[0] }));
    if ((TASTES[p.id] || {}).likes === id) out.push(say(p, TASTES[p.id].say));
    return out;
  }
  function pick(a) { return a[Math.floor(random() * a.length)]; }

  // Companions help with what you hand them: keys to whoever is at the stage, the knife at the window.
  function palUses(p, id) {
    if (id === 'keys' && p.corner === 'stage') return forMe(act(s, p.id, 'use', { what: 'piano' }));
    if (id === 'knife' && p.corner === 'window') return forMe(act(s, p.id, 'use', { what: 'skylight' }));
    return [say(p, `Thanks. I'll hold on to the ${THINGS[id].name}. Tell me where it's needed.`)];
  }

  function suggestion() {
    const p = pals()[Math.floor(random() * pals().length)]; if (!p) return [];
    const k = (id) => s.known.includes(id);
    const ideas = [
      k('fog') && k('projector') && !(on(s, 'fog') && on(s, 'projector')) && 'What happens with the fog and the projector both on?',
      k('disco') && k('fog') && !(on(s, 'disco') && on(s, 'fog')) && 'Mirror ball plus fog. For science.',
      k('keys') && s.flags.piano !== 'fixed' && 'Those keys have to belong to something.',
      k('skylight') && !s.flags.skylight && 'Could we get that paint off the skylight somehow?',
      k('radio') && !on(s, 'radio') && 'If the radio had power, I bet it still picks something up.',
      amps(s) >= AMPS && 'We\'re at the panel\'s limit. Something would have to go off to try anything else.',
      'We could just sit in the dark a while. That\'s allowed.',
    ].filter(Boolean);
    return [say(p, ideas[0])];
  }

  function readyAll() {
    const out = forMe(act(s, 'you', 'ready'));
    if (s.done) return out;
    const result = outcome({ ...s, done: true });
    for (const p of pals()) {
      const t = TASTES[p.id];
      if (t) out.push(say(p, result.id.split('+').includes(t.theme) ? pick(['This is exactly what I hoped.', 'Yes. This one.']) : pick([`I'd have gone another way, honestly, but I like this. Ready.`, 'Not what I pictured. Better, maybe. Ready.'])));
      out.push(...forMe(act(s, p.id, 'ready')));
    }
    return out;
  }

  return {
    get state() { return s; },
    start() {
      const me = s.seats.find((p) => p.human);
      const lines = [
        { text: 'THE LANTERN HOUR · the Back Room', cls: 'room' },
        { text: `Behind the lounge bookshelf, a door nobody uses. Inside it's completely dark. ${pals().map((p) => p.name).join(' and ')} each take a lantern from the hooks and hand you one. "Okafor sealed this room in 1987," someone whispers. "Let's see what it wants to be."` },
        { text: 'Each lantern lights one corner. SHOW what you find, TRY things, TAKE and GIVE things across the dark, use the fuse PANEL (it can\'t power everything), and say READY when you like what you\'ve made. There\'s no score, no timer and no wrong answer. QUIT any time; the room waits.', cls: 'amb' },
      ];
      lines.push(...forMe(act(s, me.id, 'look')));
      lines.push({ text: `Signals: ${['ooh', 'try it', 'wait', 'not sure', 'your call', 'ha'].map((k) => `[[${k.toUpperCase()}|${k}]]`).join(' ')} · [[PANEL|panel]] · [[ASK ${pals()[0] ? pals()[0].name.replace(/[^A-Za-z]/g, '').toUpperCase() : ''}|ask ${pals()[0] ? pals()[0].id : ''}]] · [[READY|ready]]`, cls: 'amb' });
      return lines;
    },
    resume() {
      return [{ text: 'THE LANTERN HOUR · the Back Room', cls: 'room' }, { text: 'Your lanterns are where you left them.' }, ...forMe(act(s, 'you', 'look'))];
    },
    /** Returns { lines, end } where end is 'left' | 'postcard' | null. */
    input(text) {
      const a = parse(text);
      if (!a) return { lines: [{ text: 'Try LOOK, EXAMINE, SHOW, TRY, TAKE, GIVE … TO name, MOVE TO a corner, PANEL, ASK name, a signal, READY or QUIT.' }], end: null };
      if (a.verb === 'help') return { lines: [{ text: 'LOOK · EXAMINE thing · SHOW thing (to everyone) · TRY thing · TAKE / GIVE thing TO name · MOVE TO stage, kitchenette, workbench or window · PANEL, POWER / UNPLUG thing · ASK name (ABOUT thing) · signals: OOH, TRY IT, WAIT, NOT SURE, YOUR CALL, HA · READY / NOT READY · QUIT (the room waits).' }], end: null };
      if (a.verb === 'leave') return { lines: [{ text: s.done ? 'You step back out into the lounge. The Back Room stays as you made it.' : 'You hang your lantern on its hook and step back into the lounge. The room will wait, exactly as it is.', cls: 'amb' }], end: 'left' };
      if (a.verb === 'postcard') return { lines: [], end: s.done ? 'postcard' : null };
      if (s.done) return { lines: [{ text: `The Back Room is ${s.result.name}. [[KEEP A POSTCARD|keep postcard]] or [[QUIT|quit]].` }], end: null };
      if (a.verb === 'ready') return { lines: readyAll(), end: null };
      if (a.verb === 'ask') {
        const p = palBy(a.who); if (!p) return { lines: [{ text: 'Nobody by that name is holding a lantern.' }], end: null };
        const id = a.what ? findThing(a.what) : null;
        if (a.want) { // ask a companion to pass something across the dark
          if (!id || !THINGS[id].carry) return { lines: [say(p, 'That doesn\'t come off the wall, I\'m afraid.')], end: null };
          if (loc(s, id) === p.corner) { const out = forMe(act(s, p.id, 'take', { what: a.what })); out.push(...forMe(act(s, p.id, 'give', { what: a.what, to: 'you' }))); return { lines: out, end: null }; }
          if (loc(s, id) === p.id) return { lines: forMe(act(s, p.id, 'give', { what: a.what, to: 'you' })), end: null };
          return { lines: [say(p, 'I don\'t have that. It must be somewhere else in the dark.')], end: null };
        }
        if (id && loc(s, id) === p.corner) {
          const out = s.known.includes(id) ? [] : forMe(act(s, p.id, 'show', { what: a.what }));
          if (!THINGS[id].amps || on(s, id)) out.push(...forMe(act(s, p.id, 'use', { what: a.what })));
          else out.push(say(p, `It needs power from the panel. ${THINGS[id].amps} amp${THINGS[id].amps > 1 ? 's' : ''}. Your call.`));
          return { lines: out, end: null };
        }
        if (id && loc(s, id) === p.id) return { lines: [say(p, `I've got the ${THINGS[id].name}. Where should it go?`)], end: null };
        if (id) return { lines: [say(p, 'That\'s not in my corner. I can only see what my lantern lights.')], end: null };
        return { lines: palShows(p), end: null };
      }
      const lines = forMe(act(s, 'you', a.verb, a));
      if (a.verb === 'give') { const p = palBy(a.to); const id = findThing(a.what); if (p && id && loc(s, id) === p.id) lines.push(...palUses(p, id)); }
      if (a.verb === 'signal') {
        const p = pals()[Math.floor(random() * pals().length)];
        if (p && (a.what === 'your call' || a.what === 'not sure')) lines.push(...palShows(p));
        else if (p && a.what === 'try it') lines.push(...suggestion());
        else if (p && a.what === 'wait') lines.push(say(p, 'Waiting.'));
        else if (p) lines.push(say(p, pick(['Ha.', 'I know, right?', 'Oh, nice.'])));
      }
      // Now and then a companion gets curious on their own (not every turn, and only while their corner has secrets).
      beats += 1;
      if (!s.done && beats % 4 === 0) { const p = pals().find((x) => unshown(x).length); if (p) lines.push(...palShows(p)); }
      return { lines, end: null };
    },
  };
}
