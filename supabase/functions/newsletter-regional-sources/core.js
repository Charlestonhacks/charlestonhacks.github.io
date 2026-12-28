/** Public, allowlisted regional tech-news discovery. No article bodies are retained. */
const SOURCES = [
  { publisher: 'The College Today', region: 'Charleston / Lowcountry', url: 'https://today.charleston.edu/all-news/', host: 'today.charleston.edu', priority: 3, articlePath: /^\/20\d{2}\/\d{2}\/\d{2}\/[a-z0-9-]+\/?$/i },
  { publisher: 'Charleston Digital', region: 'Charleston', url: 'https://www.charlestondigital.com/news', host: 'www.charlestondigital.com', priority: 3 },
  { publisher: 'Charleston Business Report', region: 'Charleston / Lowcountry', url: 'https://chsbusinessreport.com/section/technology', host: 'chsbusinessreport.com', priority: 3 },
  { publisher: 'SCBIZ', region: 'South Carolina', url: 'https://scbiz.com/category/technology-innovation/', host: 'scbiz.com', priority: 2 },
  { publisher: 'South Carolina Research Authority', region: 'South Carolina', url: 'https://scra.org/stay-connected/news/', host: 'scra.org', priority: 1, articlePath: /^\/[a-z0-9-]{30,}\/$/i },
  { publisher: 'South Carolina Department of Commerce', region: 'South Carolina', url: 'https://www.sccommerce.com/newsroom/all', host: 'www.sccommerce.com', priority: 1, articlePath: /^\/newsroom\/[a-z0-9-]{20,}\/?$/i },
];
const TOPICS = /\b(ai|artificial intelligence|software|startup|technology|tech company|cybersecurity|cyber|robotics|medtech|health tech|biomedical|research|innovation|engineering|data center|cloud|automation|digital|venture|funding|investment|semiconductor|manufacturing|energy technology|workforce|technology jobs|game programming|video game|student entrepreneur|student-entrepreneur|caregiver tool)\b/i;
const LOCAL = /\b(charleston|lowcountry|north charleston|summerville|berkeley county|dorchester county|musc|college of charleston|citadel)\b/i;
// Mount Pleasant is ambiguous; require explicit South Carolina context for Microsoft data-center claims.
function ambiguousMountPleasantDataCenter(title, summary) {
 const text = title + ' ' + summary;
 return /\bmicrosoft\b/i.test(text) && /\bdata\s+cent(?:er|re)\b/i.test(text) && /\bmount pleasant\b/i.test(text) && !/\b(?:mount pleasant\s*,?\s*(?:sc|south carolina)|south carolina)\b/i.test(text);
}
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
  let summary = meta(html, 'og:description') || meta(html, 'description') || meta(html, 'twitter:description');
  // A publisher may use a very short metadata teaser. For the allowlisted
  // College Today only, take a bounded excerpt from the article itself.
  if (summary.length < 120 && source.host === 'today.charleston.edu') {
    const article = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] || '';
    const paragraphs = [...article.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
      .map(match => clean(match[1])).filter(p => p.length >= 80).slice(0, 3);
    if (paragraphs.length) summary = [summary, ...paragraphs].filter(Boolean).join(' ').slice(0, 650);
  }
  const date = publishedDate(html);
  if (summary.length < 120 || !Number.isFinite(date) || date > now + DAY || date < now - 120 * DAY) return null;
  if (!TOPICS.test(link.title + ' ' + summary) || ambiguousMountPleasantDataCenter(link.title, summary)) return null;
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
/**
 * Google News RSS search feeds provide continuously updated regional discovery.
 * Results remain attributed and link to the publisher through Google's article redirect.
 * They supplement, rather than replace, the publisher-specific metadata checks above.
 */
const DISCOVERY_FEEDS = [
  { name: "Charleston technology", region: "Charleston / Lowcountry", query: "Charleston South Carolina (technology OR startup OR artificial intelligence OR cybersecurity OR robotics OR software)" },
  { name: "Lowcountry innovation", region: "Charleston / Lowcountry", query: "(Lowcountry OR \"North Charleston\" OR \"Mount Pleasant\" OR Summerville) (technology OR innovation OR startup OR medtech OR research)" },
  { name: "South Carolina startups and investment", region: "South Carolina", query: "\"South Carolina\" (startup OR venture OR technology funding OR tech company OR innovation)" },
  { name: "South Carolina research and health technology", region: "South Carolina", query: "\"South Carolina\" (biomedical OR \"health technology\" OR research OR semiconductor OR robotics OR AI)" },
  { name: "South Carolina business and industry expansion", region: "South Carolina", query: "\"South Carolina\" (company expansion OR headquarters OR new jobs OR manufacturing OR aerospace OR clean energy)" },
  { name: "Charleston and Lowcountry business innovation", region: "Charleston / Lowcountry", query: "(Charleston OR Lowcountry OR Summerville OR \"North Charleston\") (business expansion OR research center OR health technology OR manufacturing OR venture funding)" },
];
function xmlTag(block, tag) {
  const match = block.match(new RegExp("<" + tag + "\\b[^>]*>([\\s\\S]*?)<\\/" + tag + ">", "i"));
  return match ? clean(match[1].replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/i, "$1")) : "";
}
async function readRss(fetchPage, feed, now) {
  const url = "https://news.google.com/rss/search?q=" + encodeURIComponent(feed.query + " when:120d") + "&hl=en-US&gl=US&ceid=US:en";
  const response = await fetchPage(url, { headers: { Accept: "application/rss+xml, application/xml, text/xml" }, redirect: "follow", signal: AbortSignal.timeout(9000) });
  if (!response?.ok) throw new Error("RSS feed unavailable");
  const finalUrl = new URL(response.url || url);
  if (finalUrl.protocol !== "https:" || finalUrl.hostname !== "news.google.com") throw new Error("Unexpected RSS redirect");
  const xml = await response.text();
  if (xml.length > 1_500_000) throw new Error("RSS feed too large");
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  const items = [];
  for (const block of blocks.slice(0, 30)) {
    const title = xmlTag(block, "title");
    const link = xmlTag(block, "link");
    const description = xmlTag(block, "description");
    const pubDate = xmlTag(block, "pubDate");
    const sourceName = xmlTag(block, "source");
    const date = Date.parse(pubDate);
    let parsed;
    try { parsed = new URL(link); } catch { continue; }
    if (!title || title.length < 18 || title.length > 180 || parsed.protocol !== "https:" || parsed.hostname !== "news.google.com") continue;
    if (!Number.isFinite(date) || date > now + DAY || date < now - 120 * DAY) continue;
    const summary = description.replace(/https?:\/\/\S+/g, "").trim();
    if (summary.length < 70 || !TOPICS.test(title + " " + summary) || ambiguousMountPleasantDataCenter(title, summary)) continue;
    items.push({
      type: "News", title: title.slice(0,180), summary: summary.slice(0,650),
      date: new Date(date).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}),
      dateTime: new Date(date).toISOString().slice(0,10),
      publisher: sourceName || "Google News RSS", region: feed.region, url: parsed.href,
      priority: (feed.region.includes("Charleston") ? 3 : 1) + (LOCAL.test(title + " " + summary) ? 2 : 0),
    });
  }
  return items;
}
/** Return both fresh articles and truthful per-source diagnostics. */
export async function collectRegionalNews(fetchPage, now = Date.now()) {
  const outcomes = await Promise.all([
    ...DISCOVERY_FEEDS.map(async feed => {
      try {
        const items = await readRss(fetchPage, feed, now);
        return { name: "Google News: " + feed.name, status: "ok", count: items.length, items };
      } catch (error) {
        return { name: "Google News: " + feed.name, status: "unavailable", count: 0, items: [], error: String(error?.message || "Feed unavailable") };
      }
    }),
    ...SOURCES.map(async source => {
      try {
        const listing = await readPage(fetchPage, source.url);
        const links = articleLinks(listing, source).slice(0,12);
        const articles = await Promise.all(links.map(async link => {
          try { return articleRecord(await readPage(fetchPage, link.url), link, source, now); }
          catch { return null; }
        }));
        const items = articles.filter(Boolean);
        return { name: source.publisher, status: "ok", count: items.length, items };
      } catch (error) {
        return { name: source.publisher, status: "unavailable", count: 0, items: [], error: String(error?.message || "Source unavailable") };
      }
    })
  ]);
  const unique = new Map();
  for (const item of outcomes.flatMap(x => x.items)) {
    const key = item.url.toLowerCase();
    if (!unique.has(key) || item.priority > unique.get(key).priority) unique.set(key, item);
  }
  const items = [...unique.values()]
    .sort((a,b) => b.priority - a.priority || b.dateTime.localeCompare(a.dateTime))
    .slice(0,40)
    .map(({priority, ...item}) => item);
  return {
    items,
    sources: outcomes.map(({name,status,count,error}) => ({name,status,count,...(error?{error}: {})})),
    refreshedAt: new Date(now).toISOString(),
    newDiscoveryCount: outcomes.slice(0, DISCOVERY_FEEDS.length).reduce((sum,x)=>sum+x.count,0),
  };
}
