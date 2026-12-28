/** Public, allowlisted regional tech-news discovery. No article bodies are retained. */
const SOURCES = [
  { publisher: 'Charleston Digital', region: 'Charleston', url: 'https://www.charlestondigital.com/news', host: 'www.charlestondigital.com', priority: 3 },
  { publisher: 'Charleston Business Report', region: 'Charleston / Lowcountry', url: 'https://chsbusinessreport.com/section/technology', host: 'chsbusinessreport.com', priority: 3 },
  { publisher: 'SCBIZ', region: 'South Carolina', url: 'https://scbiz.com/category/technology-innovation/', host: 'scbiz.com', priority: 2 },
  { publisher: 'South Carolina Research Authority', region: 'South Carolina', url: 'https://scra.org/stay-connected/news/', host: 'scra.org', priority: 1, articlePath: /^\/[a-z0-9-]{30,}\/$/i },
  { publisher: 'South Carolina Department of Commerce', region: 'South Carolina', url: 'https://www.sccommerce.com/newsroom/all', host: 'www.sccommerce.com', priority: 1, articlePath: /^\/newsroom\/[a-z0-9-]{20,}\/?$/i },
];
const TOPICS = /\b(ai|artificial intelligence|software|startup|technology|tech company|cybersecurity|cyber|robotics|medtech|health tech|biomedical|research|innovation|engineering|data center|cloud|automation|digital|venture|funding|investment|semiconductor|manufacturing|energy technology|workforce|technology jobs)\b/i;
const LOCAL = /\b(charleston|lowcountry|north charleston|mount pleasant|summerville|berkeley county|dorchester county|musc|college of charleston|citadel)\b/i;
const DAY = 86400000;
const clean = (value) => String(value || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;|&#34;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n,16))).replace(/\s+/g, ' ').trim();
function meta(html, key) {
  const escaped = key.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp("<meta[^>]+(?:property|name)=[\\\"']"+escaped+"[\\\"'][^>]+content=[\\\"']([^\\\"']*)[\\\"']","i"),
    new RegExp("<meta[^>]+content=[\\\"']([^\\\"']*)[\\\"'][^>]+(?:property|name)=[\\\"']"+escaped+"[\\\"']","i"),
  ];
  for (const pattern of patterns) { const match = html.match(pattern); if (match) return clean(match[1]); }
  return '';
}
function articleLinks(html, source) {
  const found = [], seen = new Set();
  const pattern = /<a\b([^>]*?)href=["']([^"'#]+)["']([^>]*)>([\s\S]*?)<\/a>/gi;
  let match, scanned = 0;
  while ((match = pattern.exec(html)) && scanned++ < 3000) {
    const attrs = match[1] + ' ' + match[3];
    const heading = match[4].match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i)?.[1];
    const titleAttr = attrs.match(/\b(?:aria-label|title)=["']([^"']+)["']/i)?.[1];
    const title = clean(heading || titleAttr || match[4]);
    if (title.length < 18 || title.length > 180 || /^(home|news|latest news|read more|view all|subscribe|contact|about|events|podcast|newsroom)$/i.test(title)) continue;
    let url;
    try { url = new URL(match[2], source.url); } catch { continue; }
    if (url.protocol !== 'https:' || url.hostname !== source.host || url.pathname === new URL(source.url).pathname) continue;
    if (/\/(category|tag|author|page|search|events|podcast|about|contact|subscribe|stay-connected)(\/|$)/i.test(url.pathname)) continue;
    if (source.articlePath && !source.articlePath.test(url.pathname)) continue;
    url.search = ''; url.hash = '';
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    found.push({ title, url: url.href });
    if (found.length >= 40) break;
  }
  return found;
}
function publishedDate(html) {
  const structured = html.match(/["']datePublished["']\s*:\s*["']([^"']+)["']/i)?.[1];
  const value = meta(html, 'article:published_time') || meta(html, 'datePublished') || structured || html.match(/<time[^>]+datetime=["']([^"']+)["']/i)?.[1] || '';
  if (value && Number.isFinite(Date.parse(value))) return Date.parse(value);
  const visible = html.slice(0, 50000);
  const textual = visible.match(/\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[.]?\s+\d{1,2},?\s+20\d{2}\b|\b\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[.]?\s+20\d{2}\b/i)?.[0];
  return textual ? Date.parse(textual) : NaN;
}
function articleRecord(html, link, source, now) {
  const summary = meta(html, 'og:description') || meta(html, 'description') || meta(html, 'twitter:description');
  const date = publishedDate(html);
  if (summary.length < 120 || !Number.isFinite(date) || date > now + DAY || date < now - 120 * DAY) return null;
  if (!TOPICS.test(link.title + ' ' + summary)) return null;
  return {
    type: 'News',
    title: link.title.slice(0,180),
    summary: summary.slice(0,650),
    date: new Date(date).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}),
    dateTime: new Date(date).toISOString().slice(0,10),
    publisher: source.publisher,
    region: source.region,
    url: link.url,
    priority: source.priority + (LOCAL.test(link.title + ' ' + summary) ? 2 : 0),
  };
}
async function readPage(fetchPage, url) {
  const response = await fetchPage(url, { headers: { Accept: 'text/html,application/xhtml+xml' }, redirect: 'follow', signal: AbortSignal.timeout(7000) });
  if (!response?.ok) throw new Error('Source unavailable');
  if (response.url) {
    const requested = new URL(url), finalUrl = new URL(response.url);
    if (finalUrl.protocol !== 'https:' || finalUrl.hostname !== requested.hostname) throw new Error('Unexpected redirect host');
  }
  const length = Number(response.headers?.get?.('content-length') || 0);
  if (length > 1_500_000) throw new Error('Source too large');
  const html = await response.text();
  if (html.length > 1_500_000) throw new Error('Source too large');
  return html;
}
/** Fetch only allowlisted section pages and their article metadata, never full article text. */
export async function collectRegionalNews(fetchPage, now = Date.now()) {
  const results = await Promise.all(SOURCES.map(async (source) => {
    try {
      const listing = await readPage(fetchPage, source.url);
      // Some publisher pages pin older features above recent reporting. Inspect
      // a wider candidate set, then let publication dates determine the result.
      const links = articleLinks(listing, source).slice(0,12);
      const articles = await Promise.all(links.map(async (link) => {
        try { return articleRecord(await readPage(fetchPage, link.url), link, source, now); }
        catch { return null; }
      }));
      return articles.filter(Boolean);
    } catch { return []; }
  }));
  const unique = new Map();
  for (const item of results.flat()) {
    const key = item.url.toLowerCase();
    if (!unique.has(key) || item.priority > unique.get(key).priority) unique.set(key, item);
  }
  return [...unique.values()]
    .sort((a,b) => b.dateTime.localeCompare(a.dateTime) || b.priority - a.priority)
    .slice(0,12)
    .map(({priority, ...item}) => item);
}
