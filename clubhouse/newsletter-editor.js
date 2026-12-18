/**
 * Draft-only Clubhouse newsletter workspace. Reads public snapshots from real.js.
 * Local browser draft only: no publishing, Mailchimp calls, or subscriber access.
 */
const $ = (doc, id) => doc.getElementById(id);
const safeLink = (value) => { const raw=String(value||''); if(raw.startsWith('/')&&!raw.startsWith('//'))return raw; try{const u=new URL(raw);return u.protocol==='https:'?u.href:'';}catch(_){return '';} };
const dateLabel = (value) => { if(!value)return ''; const d=new Date(value); return Number.isNaN(d.getTime())?String(value):new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric'}).format(d); };
const plain = (s) => String(s||'').replace(/\s+/g,' ').trim();
export function createNewsletterDesk({doc=document,snapshot,identity}) {
 const dialog=$ (doc,'newsletterDesk'); if(!dialog)return {open(){},close(){},render(){}};
 const list=$ (doc,'newsletterSources'),status=$ (doc,'newsletterStatus'),subject=$ (doc,'newsletterSubject'),body=$ (doc,'newsletterBody'),preview=$ (doc,'newsletterPreview');
 const KEY='ch:newsletter-editor:v1', selected=new Set(); let items=[],loaded=false;
 function read(){try{const v=JSON.parse(localStorage.getItem(KEY));return v&&typeof v==='object'?v:null;}catch(_){return null;}}
 function save(){try{localStorage.setItem(KEY,JSON.stringify({subject:subject.value.slice(0,180),body:body.value.slice(0,30000),savedAt:new Date().toISOString()}));status.textContent='Draft saved in this browser. It has not been published or sent.';}catch(_){status.textContent='This browser could not save the draft. Copy your work somewhere safe.';}}
 function renderSources(){
  list.replaceChildren(); const data=snapshot(), ev=data.events||{}, news=data.news||{}, needs=data.needs||{}, gh=data.github||{}; items=[];
  if(ev.status==='ok')(ev.all||[]).forEach(e=>{if(e&&plain(e.title))items.push({id:'event:'+(e.link||e.title),type:'Event',title:plain(e.title),detail:[e.when,e.location].filter(Boolean).join(' · '),url:safeLink(e.link)});});
  if(news.status==='ok')(news.items||[]).forEach(n=>{if(n&&plain(n.title))items.push({id:'news:'+(n.url||n.title),type:'News',title:plain(n.title),detail:[n.publisher,n.date].filter(Boolean).join(' · '),url:safeLink(n.url)});});
  if(needs.status==='ok')(needs.items||[]).forEach(n=>{if(n&&plain(n.title))items.push({id:'need:'+(n.actionUrl||n.title),type:'From the Unclaimed',title:plain(n.title),detail:[n.organization,n.summary,(n.capabilities||[]).join(', ')].filter(Boolean).join(' · '),url:safeLink(n.actionUrl)});});
  if(gh.status==='ok')(gh.items||[]).forEach(x=>{if(x&&plain(x.title))items.push({id:'github:'+x.url,type:x.type||'GitHub',title:plain(x.title),detail:x.detail||'',url:safeLink(x.url)});});
  const summary=doc.createElement('p');summary.className='newsletter-source-summary';summary.textContent='Source status: events '+ev.status+' · news '+news.status+' · published needs '+needs.status+' · GitHub '+gh.status+'. Unavailable is not treated as empty.';list.appendChild(summary);
  if(!items.length){const p=doc.createElement('p');p.textContent='No eligible public items are available right now. Nothing has been invented to fill the issue.';list.appendChild(p);}
  items.forEach(item=>{const label=doc.createElement('label');label.className='newsletter-source';const check=doc.createElement('input');check.type='checkbox';check.checked=selected.has(item.id);check.addEventListener('change',()=>check.checked?selected.add(item.id):selected.delete(item.id));const content=doc.createElement('span');const h=doc.createElement('strong');h.textContent=item.type+': '+item.title;const d=doc.createElement('small');d.textContent=item.detail||'No additional details supplied by source.';content.append(h,d);if(item.url){const a=doc.createElement('a');a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Open source';content.appendChild(a);}label.append(check,content);list.appendChild(label);});
  const note=doc.createElement('p');note.className='newsletter-permission';note.textContent='Member profiles, quotes, Guestbook posts, private messages, presence and identifiable activity are excluded. Hacker of the Week and member project features require specific opt-in.';list.appendChild(note);
 }
 function compose(){
  const chosen=items.filter(x=>selected.has(x.id)),events=chosen.filter(x=>x.type==='Event'),news=chosen.filter(x=>x.type==='News'),needs=chosen.filter(x=>x.type==='From the Unclaimed');
  const lines=['NOTES FROM THE CLUBHOUSE','A CharlestonHacks dispatch','','Hello from the Clubhouse,','','Ama here. I have a habit of asking people what brought them through the door. The answers are rarely just about technology. Usually there is a person, a question, or an idea somewhere in the story. Here are a few things worth passing along this week.',''];
  const add=(heading,arr)=>{if(!arr.length)return;lines.push(heading.toUpperCase());arr.forEach(x=>{lines.push(x.title);if(x.detail)lines.push(x.detail);if(x.url)lines.push(x.url);lines.push('');});};
  add('Things worth showing up for',events);add('What we have been building',chosen.filter(x=>x.type==='Build update'||x.type==='Release'));add('Around CharlestonHacks',news);add('From the Unclaimed',needs);
  lines.push('A NOTE BEFORE YOU GO','','If something here catches your attention, follow the source and take the next step. Better still, bring someone with you. A community is mostly made of people who decide to show up.','','See you around,','Ama◇','Clubhouse correspondent (fictional character)','','---','Editorial note: This is an assembled draft. Verify dates, links and details before publication. Member profiles, quotes and project spotlights are absent until their owners opt in.');
  subject.value='Notes from the Clubhouse · '+dateLabel(new Date());body.value=lines.join('\n');preview.textContent=body.value;status.textContent='Draft assembled from '+chosen.length+' selected public items. Review every fact before use.';
 }
 function open(){const who=identity();dialog.showModal();if(!who||who.state!=='member'){status.textContent='Sign in with an active CharlestonHacks member account to use the editorial desk.';return;}renderSources();const saved=read();if(saved&&!loaded){subject.value=saved.subject||'';body.value=saved.body||'';status.textContent='Your previous local draft is loaded. Last saved: '+(dateLabel(saved.savedAt)||'unknown date')+'.';}else if(!loaded)status.textContent='Choose public items, then assemble a draft. Nothing is published or sent from here.';loaded=true;preview.textContent=body.value;}
 $(doc,'newsletterDeskClose').addEventListener('click',()=>dialog.close());$(doc,'newsletterRefresh').addEventListener('click',renderSources);$(doc,'newsletterAssemble').addEventListener('click',compose);$(doc,'newsletterSave').addEventListener('click',save);$(doc,'newsletterBody').addEventListener('input',()=>preview.textContent=body.value);
 $(doc,'newsletterCopyEmail').addEventListener('click',async()=>{try{await navigator.clipboard.writeText('Subject: '+subject.value+'\n\n'+body.value);status.textContent='Email draft copied. Paste it into your email editor or Mailchimp.';}catch(_){status.textContent='Clipboard blocked. Select and copy the subject and draft manually.';}});
 $(doc,'newsletterCopyWeb').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(body.value);status.textContent='Web edition text copied.';}catch(_){status.textContent='Clipboard blocked. Select and copy the draft manually.';}});
 return {open,close:()=>dialog.close(),render:renderSources};
}
