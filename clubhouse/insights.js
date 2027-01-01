import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
const supabase=createClient("https://mqbsjlgnsirqsmfnreqd.supabase.co","sb_publishable_hKGoZiLtCe6BxgQjG23h2Q_hbGC-At3",{auth:{autoRefreshToken:true,persistSession:true}});
const $=id=>document.getElementById(id);let days="baseline",requestId=0;
function message(value,error=false){$("status").textContent=value;$("status").style.borderColor=error?"#a65b67":"#334260";}
const number=value=>value==null?"—":Number(value).toLocaleString();
const set=(id,value)=>{$(id).textContent=value;};
function line(parent,label,value){
  const li=document.createElement("li"),name=document.createElement("span"),count=document.createElement("strong");
  name.textContent=label;count.textContent=number(value);li.append(name,count);parent.append(li);
}
function note(parent,text){const li=document.createElement("li");li.className="muted";li.textContent=text;parent.append(li);}
function breakdown(id,data,labels,unavailable){
  const list=$(id);list.replaceChildren();
  if(!data){note(list,unavailable);return;}
  const known=Object.keys(labels).reduce((sum,key)=>sum+(data.counts[key]||0),0);
  if(known){for(const [key,label] of Object.entries(labels))line(list,label,data.counts[key]||0);}
  else note(list,"No classified visits yet.");
  if(data.unknown>0)line(list,"Not classified",data.unknown);
}
function delta(current,previous){
  if(previous==null)return "";
  if(previous===0)return current===0?"No change vs prior period":"+"+number(current)+" vs prior period";
  const percent=Math.round((current-previous)/previous*100);
  return (percent>0?"+":"")+percent+"% vs prior period";
}
function drawTrend(data){
  const chart=$("trend");chart.replaceChildren();
  if(!Array.isArray(data)||!data.length){chart.textContent=data?"No visits recorded in this period.":"Daily report unavailable.";return;}
  const max=Math.max(1,...data.map(item=>item.visits));
  for(const item of data){
    const row=document.createElement("div"),label=document.createElement("span"),track=document.createElement("span"),bar=document.createElement("span"),count=document.createElement("strong");
    row.className="trend-row";label.textContent=item.date.slice(4,6)+"/"+item.date.slice(6,8);track.className="trend-track";track.setAttribute("aria-hidden","true");bar.className="trend-fill";bar.style.width=(100*item.visits/max)+"%";track.append(bar);count.textContent=number(item.visits);row.append(label,track,count);chart.append(row);
  }
}
function render(data){
  set("visits",number(data.visits));set("visitors",number(data.visitors));set("sessions",number(data.sessions));
  set("returning",data.visitTypes?(data.returningVisits==null?"Pending":number(data.returningVisits)):"—");
  set("participation-total",number(data.participation));
  const secs=data.engagementSeconds;
  set("engagement",secs==null?"—":Math.floor(secs/60)+"m "+Math.floor(secs%60)+"s");
  for(const key of ["visits","visitors","sessions"])set(key+"-delta",delta(data[key],data.previous?.[key]));
  drawTrend(data.daily);
  breakdown("visit-types",data.visitTypes,{first:"First visits",returning:"Returning visits"},"Visit type report unavailable or awaiting custom dimension setup.");
  breakdown("member-types",data.memberTypes,{yes:"Member visits",no:"Guest visits"},"Register the event-scoped member dimension in GA4 to enable this report (or check later if already registered).");
  const rooms=$("rooms");rooms.replaceChildren();
  const knownRooms=(data.rooms||[]).filter(room=>room.name!=="(not set)");
  if(!data.roomsAvailable)note(rooms,"Room report unavailable or awaiting custom dimension setup.");
  else if(!knownRooms.length)note(rooms,"No classified room visits yet.");
  for(const room of knownRooms)line(rooms,room.name,room.views);
  const unknown=data.unknownRooms??(data.rooms||[]).filter(room=>room.name==="(not set)").reduce((n,room)=>n+room.views,0);
  if(unknown>0)line(rooms,"Not classified",unknown);
  const part=$("participation");part.replaceChildren();
  const names={guestbook_open:"Guestbook opens",guestbook_post:"Guestbook posts",yarn_wall_open:"Yarn Wall opens",workshop_action:"Workshop actions",coop_activity:"Cooperative activity events"};
  if(data.participationTypes)for(const item of data.participationTypes){if(names[item.name])line(part,names[item.name],item.events);}
  else line(part,"Recorded participation events",data.participation);
  const homeNames={home_guestbook:"Say hello (Lounge)",home_build:"Build something (Workshop)",home_event:"See what's on (Front Porch)",home_explore:"Play (Sandbox)",home_roof:"Meet people (Roof)",home_more:"Second building",home_charleston:"Explore Charleston (Harbor)",home_news:"Catch up (Newsstand)",home_swag:"Pick a favorite (Swag Shop)",home_support:"Help us grow (Garden)",home_follow:"Stay in touch (Mailroom)",play_adventure:"Text adventure",play_lantern_hour:"Lantern Hour",play_sound_lab:"Sound Lab",play_mural:"Mural",play_cabinet:"Arcade",play_yarn_wall:"See it as a map"};
  const home=$("home-actions");
  if(home){home.replaceChildren();
    if(!Array.isArray(data.homeActions))note(home,data.reportVersion>=3?"Home screen report unavailable.":"Needs the updated Edge Function.");
    else for(const item of data.homeActions)if(homeNames[item.name])line(home,homeNames[item.name],item.events);}
  $("report").hidden=false;
  message((data.periodLabel||("Last "+data.days+" days"))+" · Updated "+new Date(data.updatedAt).toLocaleString()+" · Consent-based counts only."+(!data.reportVersion?" Expanded reporting requires the updated Edge Function.":(days==="baseline"?" Earlier activity is not included.":" Includes today; the current period may be incomplete.")));
}
async function load(){
  const id=++requestId;
  message("Loading visitor data…");$("report").hidden=true;
  try{
    const {data,error}=await supabase.functions.invoke("clubhouse-insights",{body:{days}});
    if(id!==requestId)return;
    if(error){message(error.message||"Could not reach the insights service.",true);return;}
    if(data?.configured===false){message(data.setup||"Google Analytics is not connected yet.");return;}
    if(!data||data.error){message(data?.error||"No report returned.",true);return;}
    render(data);
  }catch(error){if(id===requestId)message(error.message||"Could not load Insights.",true);}
}
async function start(){const {data:{session}}=await supabase.auth.getSession();if(!session){$("auth").textContent="Sign in with your CharlestonHacks account through the Admin Hub, then open Insights again.";const a=document.createElement("a");a.href="/admin/";a.textContent=" Open Admin Hub";$("auth").append(a);return;}$("auth").textContent="Your admin access is verified securely when the report is requested.";$("dashboard").hidden=false;await load();}
document.querySelectorAll("[data-days]").forEach(button=>button.addEventListener("click",()=>{days=button.dataset.days==="baseline"?"baseline":Number(button.dataset.days);document.querySelectorAll("[data-days]").forEach(item=>item.setAttribute("aria-pressed",String(item===button)));void load();}));
$("refresh").addEventListener("click",()=>void load());start().catch(error=>message(error.message||"Could not start Clubhouse Insights.",true));
