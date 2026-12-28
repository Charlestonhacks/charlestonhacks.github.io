import { isSubstantiveCommunityBuild } from './real-core.js?v=20261228e';
/**
 * Draft-only Clubhouse newsletter workspace. Reads public snapshots from real.js.
 * Local browser draft only: no publishing, Mailchimp calls, or subscriber access.
 */
const $ = (doc, id) => doc.getElementById(id);
export function safeNewsletterLink(value, base = 'https://charlestonhacks.com/') {
 const raw = String(value || '').trim();
 if (!raw) return '';
 try {
  const baseUrl = new URL(base);
  const url = new URL(raw, baseUrl);
  if (url.protocol !== 'https:' || url.username || url.password) return '';
  if (!/^https:\/\//i.test(raw) && url.origin !== baseUrl.origin) return '';
  url.hash = '';
  return url.href;
 } catch (_) { return ''; }
}
const safeLink = safeNewsletterLink;
const dateLabel = (value) => { if(!value)return ''; const d=new Date(value); return Number.isNaN(d.getTime())?String(value):new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric'}).format(d); };
const plain = (s) => String(s||'').replace(/\s+/g,' ').trim();
export const NEWSLETTER_EVENT_WINDOW_DAYS = 90;
export const NEWSLETTER_NEWS_WINDOW_DAYS = 120;
export const NEWSLETTER_RELEASE_WINDOW_DAYS = 180;
export const NEWSLETTER_BUILD_WINDOW_DAYS = 60;
const DAY = 86400000;
function sourceDate(value) { const time = Date.parse(String(value || '')); return Number.isFinite(time) ? time : NaN; }
function newsRegionScore(item) { const text = [item?.region,item?.title,item?.summary,item?.description].join(' '); return /charleston|lowcountry|north charleston|summerville|mount pleasant/i.test(text) ? 2 : /south carolina/i.test(text) ? 1 : 0; }
/** Curate a story-first packet. Events are useful service information, not a substitute for reporting. */
export function curateNewsletterSources({ events = [], news = [], needs = [], github = [], devpost = [] } = {}, now = Date.now(), limit = 10) {
 const recentNews = news.filter(n => {
  const date = sourceDate(n?.dateTime || n?.date);
  const summary = plain(n?.summary || n?.description);
  return plain(n?.title) && summary.length >= 120 && Number.isFinite(date) && date <= now + DAY && date >= now - NEWSLETTER_NEWS_WINDOW_DAYS * DAY && safeLink(n?.url);
 }).sort((a,b) => (newsRegionScore(b)-newsRegionScore(a)) || sourceDate(b.dateTime || b.date) - sourceDate(a.dateTime || a.date)).slice(0,6)
  .map(n => ({ id:'news:'+(n.url||n.title), type:'News', title:plain(n.title), detail:[n.region,n.publisher,n.date,plain(n.summary || n.description).slice(0,900)].filter(Boolean).join(' · '), url:safeLink(n.url) }));
 const activeNeeds = needs.filter(n => {
  const action = plain(n?.actionLabel);
  const url = safeLink(n?.actionUrl);
  const path = url ? new URL(url).pathname : '';
  return plain(n?.title) && plain(n?.summary) && action
    && !/^(learn more|read more|view|details)$/i.test(action)
    && url && path !== '/' && path !== '/index.html';
 }).slice(0,2).map(n => ({ id:'need:'+(n.actionUrl||n.title), type:'From the Unclaimed', title:plain(n.title), detail:[n.organization,n.summary,(n.capabilities||[]).join(', '),'Next step: '+plain(n.actionLabel)].filter(Boolean).join(' · '), url:safeLink(n.actionUrl) }));
 const projects = devpost.filter(x => x?.type === 'Devpost project' && plain(x.title) && plain(x.detail).length >= 80 && safeLink(x.url)).slice(0,2);
 const recentBuilds = github.filter(x => x?.type === 'Build update' && plain(x.title) && isSubstantiveCommunityBuild(x.title, x.detail, { number: x.number }) && plain(x.detail).length >= 100 && safeLink(x.url) && (() => {
  const match=String(x.detail||'').match(/\b(20\d{2}-\d{2}-\d{2})\b/); const date=match&&sourceDate(match[1]);
  return Number.isFinite(date) && date <= now + DAY && date >= now - NEWSLETTER_BUILD_WINDOW_DAYS * DAY;
 })()).slice(0,2).map(x => ({ id:'build:'+x.url, type:'Build update', title:plain(x.title), detail:plain(x.detail).slice(0,1000), url:safeLink(x.url) }));
 const recentReleases = github.filter(x => x?.type === 'Release' && plain(x.title) && isSubstantiveCommunityBuild(x.title, x.detail) && plain(x.detail).length >= 100 && safeLink(x.url) && (() => {
  const match=String(x.detail||'').match(/\b(20\d{2}-\d{2}-\d{2})\b/); const date=match&&sourceDate(match[1]);
  return Number.isFinite(date) && date <= now + DAY && date >= now - NEWSLETTER_RELEASE_WINDOW_DAYS * DAY;
 })()).slice(0,1).map(x => ({ id:'github:'+x.url, type:'Release', title:plain(x.title), detail:plain(x.detail), url:safeLink(x.url) }));
 const upcoming = events.filter(e => e && plain(e.title) && isNewsletterEventInWindow(e,now) && safeLink(e.link))
  .sort((a,b) => sourceDate(a.startDate)-sourceDate(b.startDate)).slice(0,3)
  .map(e => ({ id:'event:'+(e.link||e.title), type:'Event', title:plain(e.title), detail:[e.when,e.location].filter(Boolean).join(' · '), url:safeLink(e.link) }));
 // Build a mixed editorial packet rather than allowing one plentiful feed to
 // crowd out the others. These are candidate ceilings, not quotas: empty or thin
 // categories simply contribute nothing, and the editor can still deselect items.
 const groups=[
  [...projects,...recentBuilds,...recentReleases].slice(0,3),
  activeNeeds.slice(0,1),
  recentNews.slice(0,4),
  upcoming.slice(0,2),
 ];
 const seenUrls=new Set(),seenTitles=new Set(),unique=[];
 for(const group of groups)for(const item of group){
  const url=safeLink(item.url),key=url?url.split('#')[0].replace(/\/$/,'').toLowerCase():'';
  const title=plain(item.title).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  if((key&&seenUrls.has(key))||(title&&seenTitles.has(title)))continue;
  if(key)seenUrls.add(key);if(title)seenTitles.add(title);
  unique.push(item);
 }
 return unique.slice(0,Math.max(1,Math.min(12,limit)));
}

/** Keep the editorial event list timely; allow a short look-back for ongoing events. */
export function isNewsletterEventInWindow(event, now = Date.now(), days = NEWSLETTER_EVENT_WINDOW_DAYS) {
 const start = Date.parse(event?.startDate || '');
 return Number.isFinite(start) && start >= now - 7 * 86400000 && start <= now + days * 86400000;
}

/** Accept only a public Devpost project page, never a gallery, profile, or lookalike host. */
export function validDevpostProject({ title, url, description = '' } = {}) {
 const name = plain(title).slice(0,240);
 let parsed;
 try { parsed = new URL(String(url || '').trim()); } catch (_) { return null; }
 if (parsed.protocol !== 'https:' || !['devpost.com','www.devpost.com'].includes(parsed.hostname) || !/^\/software\/[a-z0-9-]+\/?$/i.test(parsed.pathname)) return null;
 parsed.search = ''; parsed.hash = '';
 if (!name) return null;
 const canonical = parsed.origin + parsed.pathname.replace(/\/$/, '');
 return { id: 'devpost:' + canonical, type: 'Devpost project', title: name, detail: plain(description).slice(0,1200), url: canonical };
}

/** Build a source-grounded prompt from only the items the editor selected. */
export function buildAmaPrompt({ items = [], date = new Date() } = {}) {
 const selected = (Array.isArray(items) ? items : []).map((item) => ({
  type: plain(item?.type).slice(0,60), title: plain(item?.title).slice(0,240),
  detail: plain(item?.detail).slice(0,1200), url: safeLink(item?.url) || '',
 })).filter((item) => item.title);
 const sourceText = selected.length ? selected.map((item, index) =>
  (index + 1) + '. [' + item.type + '] ' + item.title +
  (item.detail ? '\n   Details supplied by source: ' + item.detail : '') +
  (item.url ? '\n   Source URL: ' + item.url : '')
 ).join('\n\n') : '(No source items selected. Ask for source material; do not invent any.)';
 return [
  'You are writing as Ama, a fictional non-human Clubhouse correspondent for CharlestonHacks.',
  'Write a genuinely engaging newsletter, not a list of links or a generic nonprofit update.',
  'Use a warm, curious, observant voice. Ama is interested in why people make things, what they discover, and what might happen when ideas meet other people.',
  'Treat the newsletter as a correspondent for the Charleston-area innovation community, not an external tech-news digest. Evaluate three kinds of public material together: (1) regional developments in Charleston, the Lowcountry, and South Carolina; (2) things people are making, including described Devpost projects, substantive public build updates, and meaningful releases; and (3) specific published community needs or ideas that give readers a useful way to participate. Events are service information, not a substitute for these stories.',
  'When the source packet supports it, create a varied issue that includes both what is happening around the region and what people in or connected to the community are making or need. Treat the approximate editorial balance as a guide, never a quota: roughly 40% regional developments, 35% projects and experiments, and 25% needs and ways to participate. Do not force a category when its material is weak, stale, repetitive, or absent. A short issue is better than filler.',
  'Do not let a larger number of external headlines automatically dominate. Compare all available categories for substance, freshness, distinctiveness, and relevance before choosing the centerpiece. External stories provide context; community work and needs give CharlestonHacks its own reporting identity.',
  'Let this issue find its own organizing idea and vary its structure naturally. Do not force every possible section into every issue.',
  'Use a Devpost project description, detailed public Build update, or substantive release notes as the basis for a reported story. A project title or release tag without a meaningful description is not story material. A Build update may describe what changed in the product; it does not prove adoption, member response, impact, or outcomes.',
  'Do not use newsletter production, Ama prompt changes, editorial tooling, source curation, or email workflow changes as community stories. Those are internal publishing operations, not stories about what the community is making.',
  'A From the Unclaimed item is an optional published community notice, not a reported story or evidence of broad public sentiment. Include it only when the source provides a specific next step with a non-generic action label and a direct destination. If the action is merely “Learn more” or points to a general homepage, omit it. State any eligible request accurately and briefly; never turn one notice into a claim about a wider group.',
  'If the packet contains only community notices, headlines, releases, and events, write a concise bulletin with those items clearly separated. Do not inflate a short notice into a reflective feature or invent a larger theme.',
  'Treat events as practical service information, not evidence for an essay about community spirit. Put them in a compact, clearly separate Coming up section after any substantive story.',
  'Use a news item only when the source packet includes a substantive article summary or excerpt. A headline and publication date alone are not enough; omit headline-only items rather than inventing why they matter.',
  'Release notes may explain a concrete capability, but a tag, version number, or release announcement alone is not a story. Never infer adoption, impact, or outcomes from release notes.',
  'Do not force unrelated sources into a common theme. If the sources do not genuinely connect, keep them separate. If there is no detailed project or build material, write a short, useful dispatch of verified notices rather than a reflective essay about technology, creativity, or belonging.',
  'Lead with a concrete detail, not a general meditation. Avoid generic nonprofit language, invented community sentiment, and generic calls to action.',
  'Give the issue one clear centerpiece: choose the strongest reported story and develop it once. Do not repeat the lead headline, facts, link, or paraphrase under Worth reading, In case you missed it, or any other section.',
  'Use Worth reading only for genuinely separate stories from different source URLs. If there is only one substantive story, let it stand alone; do not manufacture a second reading item. Prefer one or two distinct developments over a crowded list, and do not repeat the same company, event, or announcement in multiple sections.',
  'When several news items are available, look for meaningful variety in subject and publisher rather than selecting multiple versions of the same announcement. Keep the local angle clear, but do not treat two outlets repeating one press release as two independent developments.',
  'When a source gives a number for a proposed office, investment, or plan, do not imply local hiring, job creation, adoption, or impact unless the source explicitly quantifies it. Keep editorial questions visibly framed as questions, not conclusions.',
  'Use only the facts in the selected source material below. Do not invent events, dates, people, quotes, outcomes, project details, participation, or community sentiment.',
  'You may make clearly framed editorial observations and ask thoughtful questions, but distinguish those from factual claims.',
  'Preserve links and attribute information to its source. Do not imply Ama personally witnessed events or spoke with people.',
  'Do not invent member stories or identify members. Do not use private activity, Guestbook posts, messages, presence, contacts, profiles, or analytics.',
  'If the material is thin, write a shorter issue rather than padding it. If a detail is ambiguous or stale, flag it in a short editor fact-check note instead of guessing.',
  'Return exactly three parts: (1) a concise email subject line, (2) the complete newsletter body ready for editing, (3) a clearly separated editor-only fact-check list. Keep editor-only notes out of the newsletter body.',
  'Ama is fictional. Do not present her as a human member or claim she performed real-world actions.',
  'Issue date: ' + dateLabel(date), '', 'SELECTED SOURCE MATERIAL', sourceText
 ].join('\n');
}

export function canonicalNewsletterUrl(value){
 const safe=safeLink(value);if(!safe)return '';
 try{const url=new URL(safe);for(const key of [...url.searchParams.keys()])if(/^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$)/i.test(key))url.searchParams.delete(key);url.hash='';url.pathname=url.pathname.replace(/\/$/,'')||'/';return url.href;}catch(_){return '';}
}
function newsletterEntityKeys(record){
 const keys=new Set();
 const title=plain(record?.title);
 for(const match of title.matchAll(/\b(?:[A-Z][a-z]{2,}[A-Z][A-Za-z0-9]*|[A-Z]{2,}[A-Za-z0-9]*)\b/g)){
  const key=match[0].toLowerCase().replace(/[^a-z0-9]/g,'');
  if(key.length>=5)keys.add(key);
 }
 try{
  const host=new URL(record?.canonical_url||record?.url).hostname.replace(/^www\./,'');
  const label=host.split('.')[0].toLowerCase();
  if(label.length>=5&&!['governor','charleston','scbiz','scra','google','meetup'].includes(label))keys.add(label);
 }catch(_){}
 return keys;
}
const newsletterContextWords=new Set(['office','offices','headquarters','operations','center','facility','charleston','lowcountry','morrison','yard','east','bay','county','selects','opening','opens','first']);
function samePreviouslyPublishedStory(item,prior,keys){
 const text=plain([item?.title,item?.detail].join(' ')).toLowerCase().replace(/[^a-z0-9]+/g,' ');
 const priorText=plain(prior?.title).toLowerCase().replace(/[^a-z0-9]+/g,' ');
 const entityMatch=[...keys].some(key=>text.split(' ').includes(key));
 if(!entityMatch)return false;
 const normalizeContext=x=>x==='offices'?'office':x;
 const priorWords=new Set(priorText.split(' ').map(normalizeContext).filter(x=>newsletterContextWords.has(x)));
 const incomingWords=new Set(text.split(' ').map(normalizeContext).filter(x=>newsletterContextWords.has(x)));
 return [...priorWords].some(x=>incomingWords.has(x));
}
export function filterPreviouslyPublishedStories(items=[],history=[]){
 const urls=new Set(history.map(x=>canonicalNewsletterUrl(x?.canonical_url)).filter(Boolean));
 const titles=new Set(history.map(x=>plain(x?.title).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()).filter(Boolean));
 const priorEntities=history.map(record=>({record,keys:newsletterEntityKeys(record)}));
 return items.filter(item=>{
  if(item.type==='Event'||item.type==='From the Unclaimed')return true;
  const url=canonicalNewsletterUrl(item.url),title=plain(item.title).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  if((url&&urls.has(url))||(title&&titles.has(title)))return false;
  return !priorEntities.some(({record,keys})=>samePreviouslyPublishedStory(item,record,keys));
 });
}

export function createNewsletterDesk({doc=document,snapshot,identity,getClient,refreshPublicSources}) {
 const dialog=$ (doc,'newsletterDesk'); if(!dialog)return {open(){},close(){},render(){}};
 const list=$ (doc,'newsletterSources'),status=$ (doc,'newsletterStatus'),subject=$ (doc,'newsletterSubject'),body=$ (doc,'newsletterBody'),factCheck=$ (doc,'newsletterFactCheck');
 const KEY='ch:newsletter-editor:v1', selected=new Set(); let items=[],devpostItems=[],regionalNews=[],regionalSources=[],regionalStatus='idle',regionalPromise=null,publishedHistory=[],historyStatus='idle',historyPromise=null,loaded=false,generationBusy=false,saveTimer=null;
 const weekOf=(date=new Date())=>{const d=new Date(date);d.setHours(0,0,0,0);d.setDate(d.getDate()-((d.getDay()+6)%7));return d;};
 const weekLabel=(date=new Date())=>dateLabel(weekOf(date));
  function setGenerationBusy(busy){generationBusy=busy;['newsletterRefresh','newsletterMarkPublished','newsletterDevpostOpen','newsletterDevpostTitle','newsletterDevpostUrl','newsletterDevpostDescription','newsletterDevpostAdd','newsletterCopyEmail','newsletterCopyWeb','newsletterSubject','newsletterBody'].forEach(id=>{const el=$(doc,id);if(el)el.disabled=busy;});const generate=$(doc,'newsletterGenerate');if(generate)generate.disabled=busy;const form=$(doc,'newsletterDevpostForm');if(form)form.querySelectorAll('button,input,select,textarea').forEach(el=>el.disabled=busy);if(list)list.querySelectorAll('input[type=checkbox]').forEach(el=>el.disabled=busy);}
 function read(){try{const v=JSON.parse(localStorage.getItem(KEY));return v&&typeof v==='object'?v:null;}catch(_){return null;}}
 function save(quiet=false){try{const savedAt=new Date().toISOString();localStorage.setItem(KEY,JSON.stringify({subject:subject.value.slice(0,180),body:body.value.slice(0,30000),factCheck:factCheck?.textContent||'',devpostProjects:devpostItems,weekOf:weekLabel(),savedAt}));if(!quiet)status.textContent='Draft saved on this device. It has not been published or sent.';return true;}catch(_){status.textContent='This browser could not save the draft. Copy your work somewhere safe.';return false;}}
 function scheduleSave(){if(saveTimer)clearTimeout(saveTimer);saveTimer=setTimeout(()=>{if(save(true))status.textContent='Saved on this device · '+new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit'}).format(new Date());},500);}


 async function loadPublishedHistory(){
  if(historyPromise)return historyPromise;
  historyStatus='loading';
  historyPromise=(async()=>{
   try{const sb=await getClient();const {data,error}=await sb.functions.invoke('newsletter-history',{body:{action:'history'}});if(error||!Array.isArray(data?.items))throw error||new Error('History unavailable');publishedHistory=data.items;historyStatus='ok';}
   catch(_){historyStatus='unavailable';publishedHistory=[];}
   finally{historyPromise=null;}
  })();
  return historyPromise;
 }
 function renderSources(){
  list.replaceChildren(); const data=snapshot(), ev=data.events||{}, news=data.news||{}, needs=data.needs||{}, gh=data.github||{};
  const curated=curateNewsletterSources({
   events:ev.status==='ok'?(ev.all||[]):[],
   news:[...(news.status==='ok'?(news.items||[]):[]),...regionalNews],
   needs:needs.status==='ok'?(needs.items||[]):[],
   github:['ok','partial'].includes(gh.status)?(gh.items||[]):[],
   devpost:devpostItems,
  });
  const editorial=filterPreviouslyPublishedStories(curated,publishedHistory);
  items=editorial;
  selected.clear();
  curated.forEach(item=>selected.add(item.id));
  const summary=doc.createElement('p');summary.className='newsletter-source-summary';
  const storyCount=curated.filter(x=>x.type==='Devpost project'||x.type==='Build update'||x.type==='Release').length;
  const newsCount=curated.filter(x=>x.type==='News').length;
  const needCount=curated.filter(x=>x.type==='From the Unclaimed').length;
  const eventCount=curated.filter(x=>x.type==='Event').length;
  const sourceCounts=[];
  if(storyCount)sourceCounts.push(storyCount+' project or build source'+(storyCount===1?'':'s'));
  if(newsCount)sourceCounts.push(newsCount+' regional news item'+(newsCount===1?'':'s'));
  if(needCount)sourceCounts.push(needCount+' published community notice'+(needCount===1?'':'s'));
  if(eventCount)sourceCounts.push(eventCount+' event listing'+(eventCount===1?'':'s'));
  summary.textContent=historyStatus==='unavailable'?'Published-story history could not be checked. Refresh history before generating to avoid accidental repeats.':(curated.length
   ? 'Ama found '+sourceCounts.join(', ')+'. '+(curated.length-editorial.length)+' previously published story item(s) withheld. Notices stay brief and events stay separate.'
   : 'No sufficiently current public material was found. Nothing has been invented to fill the issue.');
  list.appendChild(summary);
  if(!items.length){const p=doc.createElement('p');p.textContent='Try again later or add a public Devpost project. The desk will not pad the newsletter with stale material.';list.appendChild(p);}
  items.forEach(item=>{const label=doc.createElement('label');label.className='newsletter-source';const check=doc.createElement('input');check.type='checkbox';check.checked=true;check.addEventListener('change',()=>{if(!check.checked){selected.delete(item.id);return;}if(selected.size>=12){check.checked=false;status.textContent='Choose up to 12 source items for one issue.';return;}selected.add(item.id);});const content=doc.createElement('span');const h=doc.createElement('strong');h.textContent=item.type+': '+item.title;const d=doc.createElement('small');d.textContent=item.detail||'No additional details supplied by source.';content.append(h,d);if(item.url){const a=doc.createElement('a');a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Open source';content.appendChild(a);}label.append(check,content);check.disabled=generationBusy;list.appendChild(label);});
 }
 async function refreshRegionalNews(){
  if(regionalPromise)return regionalPromise;
  const who=identity();
  if(!who||who.state!=='member'||!who.isAdmin)return;
  regionalStatus='loading';
  status.textContent='Checking Charleston and South Carolina tech news…';
  regionalPromise=(async()=>{
   try{
    const sb=await getClient();
    const {data,error}=await sb.functions.invoke('newsletter-regional-sources',{body:{}});
    if(error||!Array.isArray(data?.items))throw error||new Error('Regional sources unavailable');
    regionalNews=data.items.filter(x=>x&&typeof x.title==='string'&&typeof x.summary==='string'&&x.summary.length>=70&&typeof x.url==='string'&&/^https:\/\//i.test(x.url));
    regionalSources=Array.isArray(data.sources)?data.sources:[];
    regionalStatus='ok';
   }catch(error){regionalNews=[];regionalSources=[{name:'Regional discovery',status:'unavailable',count:0,error:String(error?.message||'Request failed')}];regionalStatus='unavailable';}
   finally{regionalPromise=null;renderSources();}
  })();
  return regionalPromise;
 }
 function open(){const who=identity();dialog.showModal();if(!who||who.state!=='member'){status.textContent='Sign in with an active CharlestonHacks member account to use the editorial desk.';return;}if(!who.isAdmin){status.textContent='The Editor’s Desk is limited to CharlestonHacks administrators.';return;}const saved=read();loadPublishedHistory().then(renderSources);if(saved&&!loaded){devpostItems=(Array.isArray(saved.devpostProjects)?saved.devpostProjects:[]).map(x=>validDevpostProject({title:x.title,url:x.url,description:x.detail})).filter(Boolean);}renderSources();refreshRegionalNews();if(saved&&!loaded){subject.value=saved.subject||'';body.value=saved.body||'';if(factCheck)factCheck.textContent=saved.factCheck||'';const savedWeek=saved.weekOf||dateLabel(saved.savedAt);status.textContent='Your saved draft'+(savedWeek?' for the week of '+savedWeek:'')+' is loaded. Changes save automatically on this device. Generate again to replace it with this week’s issue.';}else if(!loaded)status.textContent='Ready for this week. Ama will gather current public sources automatically.';loaded=true;}
 $(doc,'newsletterDeskClose').addEventListener('click',()=>dialog.close());$(doc,'newsletterRefresh').addEventListener('click',async()=>{if(generationBusy)return;setGenerationBusy(true);status.textContent='Refreshing events, public news, community notices, project updates, and regional reporting…';try{await Promise.all([typeof refreshPublicSources==='function'?refreshPublicSources():Promise.resolve(),refreshRegionalNews(),loadPublishedHistory()]);renderSources();const ok=regionalSources.filter(x=>x.status==='ok').length,failed=regionalSources.length-ok,found=regionalNews.length;status.textContent='Regional discovery: '+found+' current stories found across '+ok+' of '+regionalSources.length+' sources.'+(failed?' '+failed+' sources unavailable.':'')+' Review the dates before generating.';}catch(_){status.textContent='Some sources could not be refreshed. Unavailable feeds were not replaced with old results; try again later.';}finally{setGenerationBusy(false);}});
 $(doc,'newsletterDevpostOpen').addEventListener('click',()=>{const target=$(doc,'newsletterDevpostGallery').value;const allowed=['https://innovation-engine.devpost.com/project-gallery','https://harborhack-2026.devpost.com/project-gallery','https://harborhack-24.devpost.com/project-gallery','https://hackops.devpost.com/project-gallery','https://hack-nights.devpost.com/project-gallery','https://charlestonhacks-hfg.devpost.com/project-gallery','https://charlestonhacksharborhack.devpost.com/project-gallery'];if(allowed.includes(target))window.open(target,'_blank','noopener,noreferrer');});
 $(doc,'newsletterDevpostForm').addEventListener('submit',(event)=>{event.preventDefault();const item=validDevpostProject({title:$(doc,'newsletterDevpostTitle').value,url:$(doc,'newsletterDevpostUrl').value,description:$(doc,'newsletterDevpostDescription').value});if(!item){status.textContent='Enter a title and a valid public Devpost project URL (devpost.com/software/…).';return;}if(devpostItems.some(x=>x.url===item.url)){status.textContent='That Devpost project is already in this issue’s source list.';return;}if(selected.size>=20){status.textContent='Choose up to 12 source items for one issue.';return;}devpostItems.push(item);selected.add(item.id);$(doc,'newsletterDevpostTitle').value='';$(doc,'newsletterDevpostUrl').value='';$(doc,'newsletterDevpostDescription').value='';renderSources();scheduleSave();status.textContent='Devpost project added for this issue.';});
 $(doc,'newsletterGenerate').addEventListener('click',async()=>{
  const who=identity();
  if(!who||who.state!=='member'||!who.isAdmin){status.textContent='Newsletter generation is limited to CharlestonHacks administrators.';return;}
  // Always collect a fresh source snapshot immediately before generating an issue.
  // This prevents last week's editor snapshot from silently becoming this week's input.
  setGenerationBusy(true);
  status.textContent='Ama is refreshing public sources before writing this week’s issue…';
  try {
   await Promise.all([
    typeof refreshPublicSources==='function'?refreshPublicSources():Promise.resolve(),
    refreshRegionalNews(),
    loadPublishedHistory()
   ]);
  } catch (_) {
   // Individual source loaders expose unavailable states; do not block the
   // editor from using other successfully refreshed public sources.
  } finally {
   setGenerationBusy(false);
  }
  // Rebuild from the refreshed snapshot. The editor can open before the async
  // public feeds finish loading, so never treat that first empty snapshot as final.
  renderSources();
  const feedsLoading=()=>['events','news','needs','github'].some(key=>snapshot()?.[key]?.status==='loading')||regionalStatus==='loading';
  if(feedsLoading()){
   setGenerationBusy(true);
   status.textContent='Waiting for the public sources to finish loading…';
   const deadline=Date.now()+12000;
   while(feedsLoading()&&Date.now()<deadline){
    await new Promise(resolve=>setTimeout(resolve,250));
    renderSources();
   }
   setGenerationBusy(false);
  }
  renderSources();
  const chosen=items.filter(x=>selected.has(x.id));
  if(historyStatus!=='ok'){status.textContent='Published-story history is unavailable. Try again before generating; the system will not risk repeating a previously published story.';return;}
  if(!chosen.length){status.textContent='No current public material is ready for this issue. Try Refresh sources in the optional source panel, or add a public Devpost project. Nothing has been invented to fill the gap.';return;}
  const button=$(doc,'newsletterGenerate');setGenerationBusy(true);
  status.textContent='Ama is gathering this week’s public sources and writing the issue with Gemini Free…';
  try{
   if(typeof getClient!=='function')throw new Error('Newsletter AI is not connected.');
   const sb=await getClient();
   const {data,error}=await sb.functions.invoke('newsletter-generate',{body:{date:(()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');})(),items:chosen.map(x=>({type:x.type,title:x.title,detail:x.detail||'',url:x.url||''}))}});
   if(error){
    const code=error.context?.status;
    let failure=null;
    try{if(typeof error.context?.clone==='function')failure=await error.context.clone().json();}catch(_){}
    if(code===429)throw new Error(failure?.error||'An AI request limit has been reached. Your current draft is unchanged.');
    if(code===404)throw new Error('The Gemini newsletter function is not deployed yet. The manual writing brief is still available.');
    if(code===401||code===403)throw new Error('Please sign in again with an active CharlestonHacks administrator account.');
    throw new Error(failure?.error||'Gemini could not generate the issue. No paid fallback was attempted; your current draft is unchanged.');
   }
   if(!data?.draft?.subject||!data?.draft?.body)throw new Error('Gemini returned an incomplete draft. Your current draft is unchanged.');
   subject.value=data.draft.subject;body.value=data.draft.body;
   if(factCheck)factCheck.textContent=(data.draft.factCheck||[]).map((x,i)=>(i+1)+'. '+x).join('\n')||'No additional fact-check notes returned.';
   save();
   status.textContent='New draft generated from '+chosen.length+' refreshed source items'+(Number.isFinite(data.withheld)&&data.withheld>0?' ('+data.withheld+' previously published or unverifiable items withheld)':'')+'. Review the facts and edit as needed. Changes save automatically on this device; nothing is published or sent.';
  }catch(error){status.textContent=error?.message||'Newsletter generation is unavailable. Your current draft is unchanged.';}
  finally{setGenerationBusy(false);}
 });$(doc,'newsletterBody').addEventListener('input',scheduleSave);$(doc,'newsletterSubject').addEventListener('input',scheduleSave);

 $(doc,'newsletterMarkPublished').addEventListener('click',async()=>{
  const who=identity();if(!who||who.state!=='member'||!who.isAdmin){status.textContent='Only an administrator can record a published issue.';return;}
  const included=items.filter(x=>selected.has(x.id)&&!['Event','From the Unclaimed'].includes(x.type)&&safeLink(x.url));
  if(!subject.value.trim()||!body.value.trim()||!included.length){status.textContent='Add the final subject and body, then select the reported stories included in the published issue.';return;}
  if(!window.confirm('Confirm that this issue has actually been published or sent. Only the selected reported stories will be added to published-story history.'))return;
  setGenerationBusy(true);try{const sb=await getClient();const {data,error}=await sb.functions.invoke('newsletter-history',{body:{action:'publish',subject:subject.value.slice(0,180),items:included.map(x=>({title:x.title,url:x.url}))}});if(error||data?.ok!==true)throw error||new Error('Could not save published history');await loadPublishedHistory();renderSources();status.textContent='Published-story history updated. These stories will be withheld from future issues unless a new source URL and meaningful update are supplied.';}catch(_){status.textContent='Could not record publication. No history was changed.';}finally{setGenerationBusy(false);}
 });
 $(doc,'newsletterCopyEmail').addEventListener('click',async()=>{try{await navigator.clipboard.writeText('Subject: '+subject.value+'\n\n'+body.value);status.textContent='Email draft copied. Paste it into your email editor or Mailchimp.';}catch(_){status.textContent='Clipboard blocked. Select and copy the subject and draft manually.';}});
 $(doc,'newsletterCopyWeb').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(body.value);status.textContent='Web edition text copied.';}catch(_){status.textContent='Clipboard blocked. Select and copy the draft manually.';}});
 return {open,close:()=>dialog.close(),render:renderSources};
}
