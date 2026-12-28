import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canonicalNewsletterUrl, extractArchiveHistory, fetchArchiveHistory, filterPreviouslyPublishedStories, validateNewsletterSources } from '../supabase/functions/newsletter-generate/core.js';
import { curateWeeklyPacket } from '../scripts/newsletter-weekly.mjs';
import { collectRegionalNews } from '../supabase/functions/newsletter-regional-sources/core.js';
const archive = readFileSync(new URL('../newsletter-archive.html', import.meta.url), 'utf8');
const history = extractArchiveHistory(archive);
const story = (title, url, detail = '') => ({ type: 'News', title, url, detail });
const old = [
  story('Serval opens Charleston office', 'https://example.org/serval-office', 'The software company chose Morrison Yard.'),
  story('AithELITE opens US headquarters', 'https://example.org/aithelite-hq', 'The company established its operations center.'),
  story('SCRA launches federal research funding initiative', 'https://example.org/scra-grants', 'New federal research funding support for firms.'),
  story('SCRA announces rural health grants', 'https://example.org/scra-health', 'Awards from its Tech Catalyst Fund.'),
  story('Serval chooses Morrison Yard for its Charleston office', 'https://chsbusinessreport.com/stories/serval-morrison-yard-office?utm_source=email'),
];
const fresh = story('College students design a cooking video game', 'https://example.org/cooking-game', 'Students built a controller for a food-themed video game on campus.');
test('public archive excludes previously covered announcements even across publishers', () => {
  assert.ok(history.length >= 6);
  assert.deepEqual(filterPreviouslyPublishedStories([...old, fresh], history), [fresh]);
  assert.equal(history.some(x => x.title.includes('Partner With Us')), false);
});
test('unrelated new announcement and recurring events remain eligible', () => {
  const unrelated = story('Serval releases incident response software', 'https://example.org/serval-release');
  const eventLink = 'https://www.meetup.com/chsinfosec/events/317853372/';
  const event = { type: 'Event', title: 'Last Wednesday Talks on Tap', url: eventLink };
  assert.deepEqual(filterPreviouslyPublishedStories([unrelated, event], history), [unrelated, event]);
});
test('same normalized URLs and cross-publisher duplicate headlines are removed', () => {
  const same = story('Cooking game', fresh.url+'/?utm_campaign=new#top');
  const duplicate = story(fresh.title, 'https://elsewhere.org/student-game');
  assert.equal(canonicalNewsletterUrl(same.url), canonicalNewsletterUrl(fresh.url));
  assert.deepEqual(filterPreviouslyPublishedStories([fresh, same, duplicate], []), [fresh]);
});
test('weekly curation reads the real regional response shape and filters history before the six-news limit', () => {
  const make = (item, dateTime) => ({ ...item, dateTime, region: 'Charleston', publisher: 'Fixture', summary: (item.detail+' This article describes the project in enough detail to verify its purpose, development, participants, and the community it serves.').repeat(2) });
  const regional = { items: [...old, ...old].map(item => make(item, '2026-12-27')).concat(make(fresh, '2026-12-14')), sources: [] };
  const packet = curateWeeklyPacket({ events: [], needs: [], github: [], regional }, Date.parse('2026-12-28'), history);
  assert.deepEqual(packet.map(item => item.title), [fresh.title]);
  assert.throws(() => curateWeeklyPacket({ regional: [] }, Date.parse('2026-12-28'), history), /Invalid regional/);
});
test('archive requests fail closed when missing or invalid', async () => {
  assert.deepEqual(await fetchArchiveHistory(async () => new Response(archive)), history);
  await assert.rejects(fetchArchiveHistory(async () => new Response('not found', { status: 404 })), /archive unavailable/);
  await assert.rejects(fetchArchiveHistory(async () => new Response('<html></html>')), /no recognizable issues/);
});
test('draft source guard rejects unlinked, invented and recycled stories', () => {
  const draft = body => ({ subject: 'Local builders', body });
  assert.equal(validateNewsletterSources(draft('Students developed a tool. [Source]('+fresh.url+')'), [fresh], history), true);
  assert.equal(validateNewsletterSources(draft('Students developed a tool.'), [fresh], history), false);
  assert.equal(validateNewsletterSources(draft('[Source]('+fresh.url+') and [Other](https://invented.org/report)'), [fresh], history), false);
  assert.equal(validateNewsletterSources(draft('Serval opens its Charleston office again.\n\n[Source]('+fresh.url+')'), [fresh], history), false);
  assert.equal(validateNewsletterSources(draft('[Source]('+fresh.url+'?utm_source=email)'), [fresh], history), true);
});
test('regional discovery includes College Today student projects with dated articles', async () => {
  const url = 'https://today.charleston.edu/2026/12/14/students-build-a-cooking-video-game/';
  const result = await collectRegionalNews(async input => {
    const u = String(input);
    if (u === 'https://today.charleston.edu/all-news/') return new Response('<a href="'+url+'">Students build a cooking video game</a>');
    if (u === url) return new Response('<meta property="og:description" content="Students built a cooking video game."><meta property="article:published_time" content="2026-12-14T12:00:00Z"><article><p>College of Charleston students made a cooking video game as part of a class. They collaborated with a local chef and developed an original controller for the game.</p></article>');
    return new Response('', { status: 404 });
  }, Date.parse('2026-12-28'));
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].publisher, 'The College Today');
  assert.equal(result.items[0].url, url);
  assert.match(result.items[0].summary, /original controller/);
});
