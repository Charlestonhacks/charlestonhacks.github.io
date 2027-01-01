import { createClient } from "npm:@supabase/supabase-js@2.49.4";
const cors={"Access-Control-Allow-Origin":"https://charlestonhacks.com","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:cors});
const authOptions={persistSession:false,autoRefreshToken:false};
function b64url(value:Uint8Array|string){const bytes=typeof value==="string"?new TextEncoder().encode(value):value;let binary="";for(const byte of bytes)binary+=String.fromCharCode(byte);return btoa(binary).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");}
async function googleToken(email:string,pem:string){const now=Math.floor(Date.now()/1000),unsigned=b64url(JSON.stringify({alg:"RS256",typ:"JWT"}))+"."+b64url(JSON.stringify({iss:email,scope:"https://www.googleapis.com/auth/analytics.readonly",aud:"https://oauth2.googleapis.com/token",iat:now,exp:now+3600}));const clean=pem.replace(/\\n/g,"\n").replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,"");const der=Uint8Array.from(atob(clean),c=>c.charCodeAt(0));const key=await crypto.subtle.importKey("pkcs8",der,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"]);const sig=new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5",key,new TextEncoder().encode(unsigned)));const response=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:unsigned+"."+b64url(sig)})});if(!response.ok)throw new Error("Google authorization failed. Check the service-account credentials.");const payload=await response.json();if(!payload.access_token)throw new Error("Google did not return an access token.");return payload.access_token as string;}
async function runReport(token:string,property:string,body:Record<string,unknown>){const response=await fetch("https://analyticsdata.googleapis.com/v1beta/properties/"+property+":runReport",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw new Error((data?.error?.message||"Google Analytics report failed.").slice(0,350));return data;}
const val=(row:any,i=0)=>Number(row?.metricValues?.[i]?.value||0),dim=(row:any)=>row?.dimensionValues?.[0]?.value||"";
Deno.serve(async(req:Request)=>{if(req.method==="OPTIONS")return new Response("ok",{headers:cors});if(req.method!=="POST")return json({error:"Method not allowed."},405);
const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),property=Deno.env.get("GA4_PROPERTY_ID"),email=Deno.env.get("GA4_SERVICE_ACCOUNT_EMAIL"),privateKey=Deno.env.get("GA4_SERVICE_ACCOUNT_PRIVATE_KEY");
if(!url||!anon||!service)return json({error:"Server authentication is not configured."},503);
const bearer=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");if(!bearer)return json({error:"Sign in with a CharlestonHacks admin account."},401);
const userClient=createClient(url,anon,{auth:authOptions}),{data:userData,error:userError}=await userClient.auth.getUser(bearer),user=userData?.user;if(userError||!user)return json({error:"Your session could not be verified. Please sign in again."},401);
const admin=createClient(url,service,{auth:authOptions}),{data:profile,error:profileError}=await admin.from("community").select("user_role,role,is_disabled").eq("user_id",user.id).maybeSingle();if(profileError)return json({error:"Admin access could not be verified."},503);
const isAdmin=String(profile?.user_role||"").toLowerCase()==="admin"||String(profile?.role||"").toLowerCase()==="admin";if(!profile||profile.is_disabled===true||!isAdmin)return json({error:"This page is available to CharlestonHacks administrators only."},403);
if(!property||!email||!privateKey)return json({configured:false,setup:"Google Analytics is not connected yet. Add GA4_PROPERTY_ID, GA4_SERVICE_ACCOUNT_EMAIL and GA4_SERVICE_ACCOUNT_PRIVATE_KEY as Supabase function secrets, then share the Analytics property with the service-account email as Viewer."});
let days:number|"baseline"="baseline";try{const body=await req.json();if(body?.days==="baseline")days="baseline";else if([7,30,90].includes(Number(body?.days)))days=Number(body.days);}catch(_){}
try {
  const token=await googleToken(email,privateKey);
  // GA4 ranges are inclusive: today plus N-1 previous calendar days.
  const baselineDate="2026-12-19";
  const dateRanges=[{startDate:days==="baseline"?baselineDate:(days-1)+"daysAgo",endDate:"today"}];
  const previousRange=days==="baseline"?null:[{startDate:(2*days-1)+"daysAgo",endDate:days+"daysAgo"}];
  const eventFilter=(names:string[])=>({filter:{fieldName:"eventName",inListFilter:{values:names}}});
  const visitFilter=eventFilter(["clubhouse_visit"]);
  const activityNames=["clubhouse_visit","clubhouse_room","guestbook_open","guestbook_post","yarn_wall_open","workshop_action","coop_activity"];
  // Home screen buttons are reported on their own and never added to participation: a press isn't taking part.
  const homeNames=["home_guestbook","home_build","home_event","home_explore","home_roof","home_more","home_charleston","home_news","home_swag","home_support","home_follow","play_adventure","play_lantern_hour","play_sound_lab","play_mural","play_cabinet","play_yarn_wall"];
  const report=(body:Record<string,unknown>)=>runReport(token,property,{dateRanges,...body});
  const optional=async(body:Record<string,unknown>)=>{try{return await report(body);}catch(_){return null;}};
  const base=await report({dimensions:[{name:"eventName"}],metrics:[{name:"eventCount"},{name:"totalUsers"},{name:"sessions"}],dimensionFilter:eventFilter(activityNames),limit:100});
  const rows=base.rows||[],find=(name:string)=>rows.find((row:any)=>dim(row)===name),visits=find("clubhouse_visit"),roomEvent=find("clubhouse_room");
  const participationTypes=activityNames.slice(2).map(name=>({name,events:val(find(name))}));
  const participation=participationTypes.reduce((sum,item)=>sum+item.events,0);
  const split=(parameter:string)=>optional({dimensions:[{name:"customEvent:"+parameter}],metrics:[{name:"eventCount"}],dimensionFilter:visitFilter,limit:100});
  const [prior,daily,roomReport,visitReport,memberReport,engagement,homeReport]=await Promise.all([
    previousRange?optional({dateRanges:previousRange,metrics:[{name:"eventCount"},{name:"totalUsers"},{name:"sessions"}],dimensionFilter:visitFilter}):Promise.resolve(null),
    optional({dimensions:[{name:"date"}],metrics:[{name:"eventCount"}],dimensionFilter:visitFilter,orderBys:[{dimension:{dimensionName:"date"}}],limit:100}),
    optional({dimensions:[{name:"customEvent:room"}],metrics:[{name:"eventCount"}],dimensionFilter:eventFilter(["clubhouse_room"]),limit:100}),
    split("visit"),
    split("member"),
    optional({metrics:[{name:"userEngagementDuration"},{name:"sessions"}],dimensionFilter:eventFilter([...activityNames,...homeNames])}),
    optional({dimensions:[{name:"eventName"}],metrics:[{name:"eventCount"}],dimensionFilter:eventFilter(homeNames),limit:100})
  ]);
  const homeActions=homeReport?homeNames.map(name=>({name,events:val((homeReport.rows||[]).find((row:any)=>dim(row)===name))})):null;
  const breakdown=(result:any,keys:string[])=>{
    if(!result)return null;
    const counts=Object.fromEntries(keys.map(key=>[key,0])) as Record<string,number>;
    let unknown=0;
    for(const row of result.rows||[]){const name=dim(row);if(keys.includes(name))counts[name]+=val(row);else unknown+=val(row);}
    return {counts,unknown};
  };
  const types=breakdown(visitReport,["first","returning"]);
  const memberTypes=breakdown(memberReport,["yes","no"]);
  const roomTypes=breakdown(roomReport,["porch","lobby","lounge","workshop","sandbox","roof","cellar"]);
  const rooms=roomTypes?Object.entries(roomTypes.counts).filter(([,views])=>views>0).map(([name,views])=>({name,views})).sort((a,b)=>b.views-a.views):[];
  const knownVisits=types?types.counts.first+types.counts.returning:0;
  const engagementRow=engagement?.rows?.[0];
  const engagementSeconds=engagementRow&&val(engagementRow,1)>0?val(engagementRow)/val(engagementRow,1):null;
  return json({configured:true,days,periodLabel:days==="baseline"?"Since Dec 19, 2026":"Last "+days+" days",visits:val(visits),visitors:val(visits,1),sessions:val(visits,2),
    returningVisits:knownVisits?types!.counts.returning:null,returnBreakdownAvailable:!!visitReport,visitTypes:types,
    roomEvents:val(roomEvent),rooms,roomsAvailable:!!roomReport,unknownRooms:roomTypes?.unknown??null,
    participation,participationTypes,homeActions,memberTypes,engagementSeconds,
    previous:prior?{visits:val(prior.rows?.[0]),visitors:val(prior.rows?.[0],1),sessions:val(prior.rows?.[0],2)}:null,
    daily:daily?(daily.rows||[]).filter((row:any)=>/^\d{8}$/.test(dim(row))).map((row:any)=>({date:dim(row),visits:val(row)})):null,
    reportVersion:3,updatedAt:new Date().toISOString()});
}catch(error){console.error("[clubhouse-insights] report failed:",error);return json({error:error instanceof Error?error.message:"Unable to retrieve Google Analytics data."},502);}
});
