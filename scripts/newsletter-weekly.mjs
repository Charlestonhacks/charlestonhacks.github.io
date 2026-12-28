import { readFile, writeFile } from 'node:fs/promises';
import { requestEventFeed, activeEvents, formatEventWhen } from '../assets/js/events-core.js';
import { curateNewsletterSources } from '../clubhouse/newsletter-editor.js';
import { collectRegionalNews } from '../supabase/functions/newsletter-regional-sources/core.js';
import { buildNewsletterPrompt, validateNewsletterDraft, validateNewsletterSources, extractArchiveHistory } from '../supabase/functions/newsletter-generate/core.js';

const ALLOWED_MODELS = new Set(['gemini-3.5-flash-lite','gemini-3.1-flash-lite','gemini-2.5-flash-lite']);
const clean = (value) => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/[\x60*_>#]/g, ' ').replace(/\s+/g, ' ').trim();

export function escapeHtml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function safeMarkdownUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; }
  catch { return ''; }
}
function inlineMarkdown(value) {
  let text = escapeHtml(value);
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (all, label, raw) => {
    const href = safeMarkdownUrl(raw.replace(/&amp;/g, '&'));
    return href ? '<a href="' + escapeHtml(href) + '">' + label + '</a>' : label;
  });
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return text;
}
export function markdownToHtml(markdown) {
  const lines = String(markdown || '').replace(/\r/g, '').split('\n');
  const out = [];
  let paragraph = [], list = [];
  const flushParagraph = () => { if (paragraph.length) { out.push('<p>' + inlineMarkdown(paragraph.join(' ')) + '</p>'); paragraph = []; } };
  const flushList = () => { if (list.length) { out.push('<ul>' + list.map(item => '<li>' + inlineMarkdown(item) + '</li>').join('') + '</ul>'); list = []; } };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flushParagraph(); flushList(); continue; }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    const bullet = line.match(/^[-*+]\s+(.+)$/);
    if (heading) { flushParagraph(); flushList(); const level = Math.min(3, heading[1].length + 1); out.push('<h' + level + '>' + inlineMarkdown(heading[2]) + '</h' + level + '>'); }
    else if (bullet) { flushParagraph(); list.push(bullet[1]); }
    else { flushList(); paragraph.push(line); }
  }
  flushParagraph(); flushList();
  return out.join('\n');
}
export function insertNewsletterIssue(archive, { week, dateLabel, subject, body }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) throw new Error('Invalid newsletter week.');
  if (archive.includes('data-week="' + week + '"')) return archive;
  const article = [
    '  <article class="issue" data-week="' + week + '">',
    '    <p class="date">' + escapeHtml(dateLabel) + '</p>',
    '    <h2>' + escapeHtml(subject) + '</h2>',
    '    <div class="newsletter-body">',
    markdownToHtml(body).split('\n').map(line => '      ' + line).join('\n'),
    '    </div>',
    '  </article>',
    ''
  ].join('\n');
  const marker = /<article class="issue"(?=\s|>)/;
  if (!marker.test(archive)) throw new Error('Newsletter archive issue insertion point was not found.');
  return archive.replace(marker, article + '  ');
}
function localIssueDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const week = values.year + '-' + values.month + '-' + values.day;
  const label = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' }).format(now);
  return { week, label };
}
async function fetchJson(url, headers = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error('Source request failed (' + response.status + '): ' + new URL(url).hostname);
  return response.json();
}
async function githubSources() {
  const token = process.env.GITHUB_TOKEN;
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: 'Bearer ' + token } : {}) };
  const repos = [{ owner: 'Charlestonhacks', name: 'charlestonhacks.github.io', label: 'CharlestonHacks' }, { owner: 'deckerd451', name: 'innovation-engine', label: 'Innovation Engine' }];
  const results = await Promise.all(repos.map(async repo => {
    const base = 'https://api.github.com/repos/' + repo.owner + '/' + repo.name;
    try {
      const [releases, pulls] = await Promise.all([
        fetchJson(base + '/releases?per_page=4', headers),
        fetchJson(base + '/pulls?state=closed&sort=updated&direction=desc&per_page=20', headers)
      ]);
      const items = [];
      for (const release of (Array.isArray(releases) ? releases : [])) {
        const notes = clean(release.body).slice(0, 850);
        if (release.name && notes.length >= 100) items.push({ type: 'Release', title: clean(release.name).slice(0,180), detail: [repo.label, release.tag_name, release.published_at?.slice(0,10), notes].filter(Boolean).join(' · '), url: release.html_url });
      }
      for (const pull of (Array.isArray(pulls) ? pulls : []).filter(item => item.merged_at)) {
        const summary = clean(pull.body).slice(0, 850);
        if (pull.title && summary.length >= 100) items.push({ type: 'Build update', number: Number(pull.number), title: clean(pull.title).slice(0,180), detail: [repo.label, 'merged ' + pull.merged_at.slice(0,10), summary].join(' · '), url: pull.html_url });
      }
      return items;
    } catch (error) {
      console.warn('GitHub source unavailable for ' + repo.name + ': ' + error.message);
      return [];
    }
  }));
  return results.flat();
}
async function publicNeeds() {
  const source = await readFile('assets/js/supabaseClient.js', 'utf8');
  const project = source.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
  const key = source.match(/"(sb_publishable_[^"]+)"/)?.[1];
  if (!project || !key) return [];
  const url = 'https://' + project + '.supabase.co/rest/v1/published_community_needs?select=need_title,need_summary,organization_name,capabilities,action_label,action_url,published_at,expires_at&expires_at=gt.' + encodeURIComponent(new Date().toISOString()) + '&order=published_at.desc&limit=12';
  try {
    const rows = await fetchJson(url, { apikey: key, Authorization: 'Bearer ' + key });
    return (Array.isArray(rows) ? rows : []).map(row => ({
      title: row.need_title, summary: row.need_summary, organization: row.organization_name,
      capabilities: row.capabilities, actionLabel: row.action_label, actionUrl: row.action_url
    }));
  } catch (error) {
    console.warn('Published community needs unavailable: ' + error.message);
    return [];
  }
}
export function curateWeeklyPacket({ events, regional, needs, github }, now, history) {
  if (!regional || !Array.isArray(regional.items)) throw new Error('Invalid regional discovery response.');
  return curateNewsletterSources({ events, news: regional.items, needs, github, devpost: [] }, now, 12, history);
}
async function gatherSources(now = Date.now(), history = []) {
  const [eventFeed, regional, github, needs] = await Promise.all([
    requestEventFeed({ now }),
    collectRegionalNews(fetch, now).catch(error => { console.warn('Regional news unavailable: ' + error.message); return { items: [], sources: [] }; }),
    githubSources(),
    publicNeeds()
  ]);
  const events = eventFeed.status === 'unavailable' ? [] : activeEvents(eventFeed.events, now).map(event => ({
    title: event.title, startDate: new Date(event.startMs).toISOString(), when: formatEventWhen(event),
    location: event.location, link: event.link
  }));
  const curated = curateWeeklyPacket({ events, regional, needs, github }, now, history);
  return { curated, status: { events: eventFeed.status, regionalNews: regional.items.length, github: github.length, publishedNeeds: needs.length } };
}
async function generateDraft(items, date, history) {
  const key = process.env.GEMINI_API_KEY;
  const freeTierConfirmed = process.env.NEWSLETTER_GEMINI_FREE_TIER_CONFIRMED === 'true';
  const model = process.env.NEWSLETTER_GEMINI_MODEL || 'gemini-3.5-flash-lite';
  if (!key) throw new Error('Missing repository secret GEMINI_API_KEY.');
  if (!freeTierConfirmed) throw new Error('Set NEWSLETTER_GEMINI_FREE_TIER_CONFIRMED=true only after confirming the Google AI Studio project remains unbilled.');
  if (!ALLOWED_MODELS.has(model)) throw new Error('The selected model is not on the approved Flash-Lite allowlist.');
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify({
      contents: [{ parts: [{ text: buildNewsletterPrompt(items, date) }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: {
        type: 'OBJECT', properties: { subject: { type: 'STRING' }, body: { type: 'STRING' }, factCheck: { type: 'ARRAY', items: { type: 'STRING' } } },
        required: ['subject','body','factCheck']
      }, maxOutputTokens: 5000, temperature: 0.75 }
    })
  });
  if (!response.ok) throw new Error('Gemini returned HTTP ' + response.status + '. No paid fallback was attempted.');
  const payload = await response.json();
  const candidate = payload.candidates?.[0];
  if (candidate?.finishReason !== 'STOP') throw new Error('Gemini returned an incomplete issue.');
  const raw = candidate.content.parts.filter(part => !part.thought).map(part => part.text || '').join('');
  const draft = validateNewsletterDraft(JSON.parse(raw));
  if (!draft || !validateNewsletterSources(draft, items, history)) throw new Error('Gemini draft lacks selected story links or did not pass validation.');
  return draft;
}
async function main() {
  const now = new Date();
  const { week, label } = localIssueDate(now);
  const archive = await readFile('newsletter-archive.html', 'utf8');
  if (archive.includes('data-week="' + week + '"')) {
    console.log('An issue for ' + week + ' is already in the archive; no duplicate draft was generated.');
    return;
  }
  const history = extractArchiveHistory(archive);
  const { curated, status } = await gatherSources(now.getTime(), history);
  if (!curated.length) throw new Error('No sufficiently current public sources were found. No empty or invented issue was created.');
  const draft = await generateDraft(curated.map(({ type, title, detail, url }) => ({ type, title, detail, url })), label, history);
  const updated = insertNewsletterIssue(archive, { week, dateLabel: label, subject: draft.subject, body: draft.body });
  if (updated === archive) {
    console.log('An issue for ' + week + ' is already present; nothing to do.');
    return;
  }
  await writeFile('newsletter-archive.html', updated);
  const notes = (draft.factCheck || []).length ? draft.factCheck.map((note, i) => (i + 1) + '. ' + note).join('\n') : 'No additional fact-check notes returned.';
  const summary = [
    '## Ama weekly newsletter draft',
    '- Issue date: ' + label,
    '- Sources selected after published-story filtering: ' + curated.length,
    '- Published archive story records checked: ' + history.length,
    '- Event feed: ' + status.events,
    '- Regional news candidates: ' + status.regionalNews,
    '- Public community needs: ' + status.publishedNeeds,
    '- Public GitHub build/release candidates: ' + status.github,
    '',
    '## Editor fact-check notes',
    notes,
    '',
    'This is a draft publication PR. Review the story, facts, links, and tone, then merge to publish it to the public newsletter archive. No subscriber email is sent.'
  ].join('\n');
  await writeFile('.newsletter-pr-body.md', summary);
  const output = process.env.GITHUB_STEP_SUMMARY;
  if (output) await writeFile(output, summary + '\n', { flag: 'a' });
  console.log('Prepared newsletter issue for ' + week + ' from ' + curated.length + ' public sources.');
}
if (process.argv[1]?.endsWith('newsletter-weekly.mjs')) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
