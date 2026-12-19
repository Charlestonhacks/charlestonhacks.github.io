import { isNewsletterInfrastructureUpdate } from './real-core.js?v=20261218t2';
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
/** Curate a story-first packet. Events are useful service information, not a substitute for reporting. */
export function curateNewsletterSources({ events = [], news = [], needs = [], github = [], devpost = [] } = {}, now = Date.now(), limit = 10) {
 const recentNews = news.filter(n => {
  const date = sourceDate(n?.dateTime || n?.date);
  return plain(n?.title) && Number.isFinite(date) && date <= now + DAY && date >= now - NEWSLETTER_NEWS_WINDOW_DAYS * DAY && safeLink(n?.url);
 }).sort((a,b) => sourceDate(b.dateTime || b.date) - sourceDate(a.dateTime || a.date)).slice(0,2)
  .map(n => ({ id:'news:'+(n.url||n.title), type:'News', title:plain(n.title), detail:[n.publisher,n.date,'Headline only; open the article before making claims about its contents.'].filter(Boolean).join(' · '), url:safeLink(n.url) }));
 const activeNeeds = needs.filter(n => {
  const action = plain(n?.actionLabel);
  const url = safeLink(n?.actionUrl);
  const path = url ? new URL(url).pathname : '';
  return plain(n?.title) && plain(n?.summary) && action
    && !/^(learn more|read more|view|details)$/i.test(action)
    && url && path !== '/' && path !== '/index.html';
 }).slice(0,2).map(n => ({ id:'need:'+(n.actionUrl||n.title), type:'From the Unclaimed', title:plain(n.title), detail:[n.organization,n.summary,(n.capabilities||[]).join(', '),'Next step: '+plain(n.actionLabel)].filter(Boolean).join(' · '), url:safeLink(n.actionUrl) }));
 const projects = devpost.filter(x => x?.type === 'Devpost project' && plain(x.title) && safeLink(x.url)).slice(0,2);
 const recentBuilds = github.filter(x => x?.type === 'Build update' && plain(x.title) && !isNewsletterInfrastructureUpdate(x.title, x.detail, { number: x.number }) && plain(x.detail).length >= 100 && safeLink(x.url) && (() => {
  const match=String(x.detail||'').match(/\b(20\d{2}-\d{2}-\d{2})\b/); const date=match&&sourceDate(match[1]);
  return Number.isFinite(date) && date <= now + DAY && date >= now - NEWSLETTER_BUILD_WINDOW_DAYS * DAY;
 })()).slice(0,2).map(x => ({ id:'build:'+x.url, type:'Build update', title:plain(x.title), detail:plain(x.detail).slice(0,1000), url:safeLink(x.url) }));
 const recentReleases = github.filter(x => x?.type === 'Release' && plain(x.title) && !isNewsletterInfrastructureUpdate(x.title, x.detail) && safeLink(x.url) && (() => {
  const match=String(x.detail||'').match(/\b(20\d{2}-\d{2}-\d{2})\b/); const date=match&&sourceDate(match[1]);
  return Number.isFinite(date) && date <= now + DAY && date >= now - NEWSLETTER_RELEASE_WINDOW_DAYS * DAY;
 })()).slice(0,1).map(x => ({ id:'github:'+x.url, type:'Release', title:plain(x.title), detail:plain(x.detail), url:safeLink(x.url) }));
 const upcoming = events.filter(e => e && plain(e.title) && isNewsletterEventInWindow(e,now) && safeLink(e.link))
  .sort((a,b) => sourceDate(a.startDate)-sourceDate(b.startDate)).slice(0,3)
  .map(e => ({ id:'event:'+(e.link||e.title), type:'Event', title:plain(e.title), detail:[e.when,e.location].filter(Boolean).join(' · '), url:safeLink(e.link) }));
 // Project descriptions and detailed public build records lead. Published needs remain short notices;
 // headlines/releases are supporting context and events stay last.
 return [...projects,...recentBuilds,...activeNeeds,...recentNews,...recentReleases,...upcoming]
  .slice(0,Math.max(1,Math.min(12,limit)));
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
  'Let this issue find its own organizing idea and vary its structure naturally. Do not force every possible section into every issue.',
  'Use a Devpost project description or a detailed public Build update as the basis for a reported story. A Build update may describe what changed in the product; it does not prove adoption, member response, impact, or outcomes.',
  'Do not use newsletter production, Ama prompt changes, editorial tooling, source curation, or email workflow changes as community stories. Those are internal publishing operations, not stories about what the community is making.',
  'A From the Unclaimed item is an optional published community notice, not a reported story or evidence of broad public sentiment. Include it only when the source provides a specific next step with a non-generic action label and a direct destination. If the action is merely “Learn more” or points to a general homepage, omit it. State any eligible request accurately and briefly; never turn one notice into a claim about a wider group.',
  'If the packet contains only community notices, headlines, releases, and events, write a concise bulletin with those items clearly separated. Do not inflate a short notice into a reflective feature or invent a larger theme.',
  'Treat events as practical service information, not evidence for an essay about community spirit. Put them in a compact, clearly separate Coming up section after any substantive story.',
  'News items contain headline and publication metadata only, not article text. Never summarize the linked article, infer its findings, or use its headline as proof of a broader trend. Identify it as a story worth reading and link to it.',
  'A GitHub release is evidence that a release exists, not evidence of member adoption, impact, or outcomes. Do not turn release metadata into a user success story.',
  'Do not force unrelated sources into a common theme. If the sources do not genuinely connect, keep them separate. If there is no detailed project or build material, write a short, useful dispatch of verified notices rather than a reflective essay about technology, creativity, or belonging.',
  'Lead with a concrete detail, not a general meditation. Avoid generic nonprofit language, invented community sentiment, and generic calls to action.',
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

export function createNewsletterDesk({doc=document,snapshot,identity,getClient}) {
 const dialog=$ (doc,'newsletterDesk'); if(!dialog)return {open(){},close(){},render(){}};
 const list=$ (doc,'newsletterSources'),status=$ (doc,'newsletterStatus'),subject=$ (doc,'newsletterSubject'),body=$ (doc,'newsletterBody'),preview=$ (doc,'newsletterPreview'),factCheck=$ (doc,'newsletterFactCheck');
 const KEY='ch:newsletter-editor:v1', selected=new Set(); let items=[],devpostItems=[],loaded=false,generationBusy=false;
  function setGenerationBusy(busy){generationBusy=busy;['newsletterRefresh','newsletterDevpostOpen','newsletterDevpostTitle','newsletterDevpostUrl','newsletterDevpostDescription','newsletterDevpostAdd','newsletterAssemble','newsletterSave','newsletterAiBrief','newsletterCopyEmail','newsletterCopyWeb','newsletterSubject','newsletterBody'].forEach(id=>{const el=$(doc,id);if(el)el.disabled=busy;});const generate=$(doc,'newsletterGenerate');if(generate)generate.disabled=busy;const form=$(doc,'newsletterDevpostForm');if(form)form.querySelectorAll('button,input,select,textarea').forEach(el=>el.disabled=busy);if(list)list.querySelectorAll('input[type=checkbox]').forEach(el=>el.disabled=busy);}
 function read(){try{const v=JSON.parse(localStorage.getItem(KEY));return v&&typeof v==='object'?v:null;}catch(_){return null;}}
 function save(){try{localStorage.setItem(KEY,JSON.stringify({subject:subject.value.slice(0,180),body:body.value.slice(0,30000),factCheck:factCheck?.textContent||'',devpostProjects:devpostItems,savedAt:new Date().toISOString()}));status.textContent='Draft saved in this browser. It has not been published or sent.';}catch(_){status.textContent='This browser could not save the draft. Copy your work somewhere safe.';}}
 function renderSources(){
  list.replaceChildren(); const data=snapshot(), ev=data.events||{}, news=data.news||{}, needs=data.needs||{}, gh=data.github||{};
  const curated=curateNewsletterSources({
   events:ev.status==='ok'?(ev.all||[]):[],
   news:news.status==='ok'?(news.items||[]):[],
   needs:needs.status==='ok'?(needs.items||[]):[],
   github:gh.status==='ok'?(gh.items||[]):[],
   devpost:devpostItems,
  });
  items=curated;
  selected.clear();
  curated.forEach(item=>selected.add(item.id));
  const summary=doc.createElement('p');summary.className='newsletter-source-summary';
  const storyCount=curated.filter(x=>x.type==='Devpost project'||x.type==='Build update').length;
  const needCount=curated.filter(x=>x.type==='From the Unclaimed').length;
  const eventCount=curated.filter(x=>x.type==='Event').length;
  summary.textContent=curated.length
   ? storyCount
    ? 'Ama found '+storyCount+' project or detailed build source'+(storyCount===1?'':'s')+(needCount?' and '+needCount+' published community notice'+(needCount===1?'':'s'):'')+', plus '+eventCount+' event listing'+(eventCount===1?'':'s')+'. Notices stay brief; events stay separate.'
    : 'Ama found no detailed project or build story material.'+(needCount?' '+needCount+' published community notice'+(needCount===1?'':'s')+' will be presented as a short notice, not expanded into a feature.':'')+' She will keep this issue concise rather than invent a human story. '+eventCount+' event listing'+(eventCount===1?'':'s')+' available.'
   : 'No sufficiently current public material was found. Nothing has been invented to fill the issue.';
  list.appendChild(summary);
  if(!items.length){const p=doc.createElement('p');p.textContent='Try again later or add a public Devpost project. The desk will not pad the newsletter with stale material.';list.appendChild(p);}
  items.forEach(item=>{const label=doc.createElement('label');label.className='newsletter-source';const check=doc.createElement('input');check.type='checkbox';check.checked=true;check.addEventListener('change',()=>{if(!check.checked){selected.delete(item.id);return;}if(selected.size>=12){check.checked=false;status.textContent='Choose up to 12 source items for one issue.';return;}selected.add(item.id);});const content=doc.createElement('span');const h=doc.createElement('strong');h.textContent=item.type+': '+item.title;const d=doc.createElement('small');d.textContent=item.detail||'No additional details supplied by source.';content.append(h,d);if(item.url){const a=doc.createElement('a');a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Open source';content.appendChild(a);}label.append(check,content);check.disabled=generationBusy;list.appendChild(label);});
 }
 function compose(){
  const chosen=items.filter(x=>selected.has(x.id)),events=chosen.filter(x=>x.type==='Event'),news=chosen.filter(x=>x.type==='News'),needs=chosen.filter(x=>x.type==='From the Unclaimed');
  const lines=['NOTES FROM THE CLUBHOUSE','A CharlestonHacks dispatch','','Hello from the Clubhouse,','','Ama here. I have a habit of asking people what brought them through the door. The answers are rarely just about technology. Usually there is a person, a question, or an idea somewhere in the story. Here are a few things worth passing along this week.',''];
  const add=(heading,arr)=>{if(!arr.length)return;lines.push(heading.toUpperCase());arr.forEach(x=>{lines.push(x.title);if(x.detail)lines.push(x.detail);if(x.url)lines.push(x.url);lines.push('');});};
  add('Things worth showing up for',events);add('What people have been making',chosen.filter(x=>x.type==='Devpost project'));add('What we have been building',chosen.filter(x=>x.type==='Build update'||x.type==='Release'));add('Around CharlestonHacks',news);add('From the Unclaimed',needs);
  lines.push('A NOTE BEFORE YOU GO','','If something here catches your attention, follow the source and take the next step. Better still, bring someone with you. A community is mostly made of people who decide to show up.','','See you around,','Ama◇','Clubhouse correspondent (fictional character)','','---','Editorial note: This is an assembled draft. Verify dates, links and details before publication. Member profiles, quotes and project spotlights are absent until their owners opt in.');
  subject.value='Notes from the Clubhouse · '+dateLabel(new Date());body.value=lines.join('\n');if(factCheck)factCheck.textContent='No fact-check notes yet. Verify all dates, links and details before publication.';preview.textContent=body.value;status.textContent='Draft assembled from '+chosen.length+' selected public items. Review every fact before use.';
 }
 function open(){const who=identity();dialog.showModal();if(!who||who.state!=='member'){status.textContent='Sign in with an active CharlestonHacks member account to use the editorial desk.';return;}if(!who.isAdmin){status.textContent='The Editor’s Desk is limited to CharlestonHacks administrators.';return;}const saved=read();if(saved&&!loaded){devpostItems=(Array.isArray(saved.devpostProjects)?saved.devpostProjects:[]).map(x=>validDevpostProject({title:x.title,url:x.url,description:x.detail})).filter(Boolean);}renderSources();if(saved&&!loaded){subject.value=saved.subject||'';body.value=saved.body||'';if(factCheck)factCheck.textContent=saved.factCheck||'';status.textContent='Your previous local draft is loaded. Last saved: '+(dateLabel(saved.savedAt)||'unknown date')+'.';}else if(!loaded)status.textContent='Choose public items, then assemble a draft. Nothing is published or sent from here.';loaded=true;preview.textContent=body.value;}
 $(doc,'newsletterDeskClose').addEventListener('click',()=>dialog.close());$(doc,'newsletterRefresh').addEventListener('click',renderSources);
 $(doc,'newsletterDevpostOpen').addEventListener('click',()=>{const target=$(doc,'newsletterDevpostGallery').value;const allowed=['https://innovation-engine.devpost.com/project-gallery','https://harborhack-2026.devpost.com/project-gallery','https://harborhack-24.devpost.com/project-gallery','https://hackops.devpost.com/project-gallery','https://hack-nights.devpost.com/project-gallery','https://charlestonhacks-hfg.devpost.com/project-gallery','https://charlestonhacksharborhack.devpost.com/project-gallery'];if(allowed.includes(target))window.open(target,'_blank','noopener,noreferrer');});
 $(doc,'newsletterDevpostForm').addEventListener('submit',(event)=>{event.preventDefault();const item=validDevpostProject({title:$(doc,'newsletterDevpostTitle').value,url:$(doc,'newsletterDevpostUrl').value,description:$(doc,'newsletterDevpostDescription').value});if(!item){status.textContent='Enter a title and a valid public Devpost project URL (devpost.com/software/…).';return;}if(devpostItems.some(x=>x.url===item.url)){status.textContent='That Devpost project is already in this issue’s source list.';return;}if(selected.size>=20){status.textContent='Choose up to 12 source items for one issue.';return;}devpostItems.push(item);selected.add(item.id);$(doc,'newsletterDevpostTitle').value='';$(doc,'newsletterDevpostUrl').value='';$(doc,'newsletterDevpostDescription').value='';renderSources();status.textContent='Devpost project added and selected. It will be included in Ama’s writing brief.';});$(doc,'newsletterAssemble').addEventListener('click',compose);$(doc,'newsletterSave').addEventListener('click',save);
 $(doc,'newsletterAiBrief').addEventListener('click',async()=>{const chosen=items.filter(x=>selected.has(x.id));if(!chosen.length){status.textContent='Select at least one source item before preparing Ama’s writing brief.';return;}const prompt=buildAmaPrompt({items:chosen});try{await navigator.clipboard.writeText(prompt);status.textContent='Ama’s source-grounded writing brief is copied. Paste it into your AI assistant, then paste the subject and newsletter body back here for review.';}catch(_){status.textContent='Clipboard blocked. Try again from a secure browser context, or copy the source material manually.';}});
 $(doc,'newsletterGenerate').addEventListener('click',async()=>{
  const who=identity(),chosen=items.filter(x=>selected.has(x.id));
  if(!who||who.state!=='member'||!who.isAdmin){status.textContent='Newsletter generation is limited to CharlestonHacks administrators.';return;}
  if(!chosen.length){status.textContent='Select at least one public source item first.';return;}
  const button=$(doc,'newsletterGenerate');setGenerationBusy(true);
  status.textContent='Ama is writing from the selected public sources using Gemini’s free tier. This may take a little while.';
  try{
   if(typeof getClient!=='function')throw new Error('Newsletter AI is not connected.');
   const sb=await getClient();
   const {data,error}=await sb.functions.invoke('newsletter-generate',{body:{date:(()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');})(),items:chosen.map(x=>({type:x.type,title:x.title,detail:x.detail||'',url:x.url||''}))}});
   if(error){
    const code=error.context?.status;
    if(code===429)throw new Error('The free-tier daily limit has been reached. Try again later.');
    if(code===404)throw new Error('The Gemini newsletter function is not deployed yet. The manual writing brief is still available.');
    if(code===401||code===403)throw new Error('Please sign in again with an active CharlestonHacks member account.');
    throw new Error('Gemini could not generate the issue. No paid fallback was attempted; your current draft is unchanged.');
   }
   if(!data?.draft?.subject||!data?.draft?.body)throw new Error('Gemini returned an incomplete draft. Your current draft is unchanged.');
   subject.value=data.draft.subject;body.value=data.draft.body;
   if(factCheck)factCheck.textContent=(data.draft.factCheck||[]).map((x,i)=>(i+1)+'. '+x).join('\n')||'No additional fact-check notes returned.';
   preview.textContent=body.value;save();
   status.textContent='Ama has drafted the issue with Gemini Free. Review the fact-check notes, edit the copy, and save when ready. Nothing has been published or sent.';
  }catch(error){status.textContent=error?.message||'Newsletter generation is unavailable. Your current draft is unchanged.';}
  finally{setGenerationBusy(false);}
 });$(doc,'newsletterBody').addEventListener('input',()=>preview.textContent=body.value);
 $(doc,'newsletterCopyEmail').addEventListener('click',async()=>{try{await navigator.clipboard.writeText('Subject: '+subject.value+'\n\n'+body.value);status.textContent='Email draft copied. Paste it into your email editor or Mailchimp.';}catch(_){status.textContent='Clipboard blocked. Select and copy the subject and draft manually.';}});
 $(doc,'newsletterCopyWeb').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(body.value);status.textContent='Web edition text copied.';}catch(_){status.textContent='Clipboard blocked. Select and copy the draft manually.';}});
 return {open,close:()=>dialog.close(),render:renderSources};
}
