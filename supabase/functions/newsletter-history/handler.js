const ALLOWED_ORIGINS = new Set(["https://charlestonhacks.com","https://www.charlestonhacks.com"]);
const headersFor = (origin) => ({ "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin" });
const reply = (origin,status,body) => new Response(JSON.stringify(body),{status,headers:{...headersFor(origin),"Content-Type":"application/json","Cache-Control":"no-store"}});
function canonicalUrl(value){try{const u=new URL(String(value||""));if(u.protocol!=="https:"||u.username||u.password||u.href.length>600)return null;for(const key of [...u.searchParams.keys()])if(/^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$)/i.test(key))u.searchParams.delete(key);u.hash="";u.pathname=u.pathname.replace(/\\/$/,"")||"/";return u.href;}catch{return null;}}
function clean(value,max){return typeof value==="string"?value.replace(/[\\u0000-\\u001f]/g," ").replace(/\\s+/g," ").trim().slice(0,max):"";}
export function createNewsletterHistoryHandler(deps){
 return async(req)=>{
  const origin=req.headers.get("Origin")||"";
  if(!ALLOWED_ORIGINS.has(origin))return new Response("Origin not allowed",{status:403});
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:headersFor(origin)});
  if(req.method!=="POST")return reply(origin,405,{error:"POST required"});
  try{
   const url=deps.env("SUPABASE_URL"),anon=deps.env("SUPABASE_ANON_KEY"),service=deps.env("SUPABASE_SERVICE_ROLE_KEY");
   if(!url||!anon||!service)return reply(origin,503,{error:"Published-story history is unavailable."});
   const token=req.headers.get("Authorization")?.match(/^Bearer (\\S+)$/i)?.[1];
   if(!token)return reply(origin,401,{error:"Sign in required."});
   const actor=await deps.authenticate(url,anon,token);
   if(!actor)return reply(origin,401,{error:"Sign in required."});
   if(await deps.isEditor(url,service,actor)!==true)return reply(origin,403,{error:"A CharlestonHacks administrator account is required."});
   const raw=await req.text();if(raw.length>12000)return reply(origin,400,{error:"Request too large."});
   const body=JSON.parse(raw||"{}");
   if(body.action==="history"&&Object.keys(body).length===1){
    const rows=await deps.list(url,service);
    if(!Array.isArray(rows))return reply(origin,503,{error:"Could not read published-story history."});
    return reply(origin,200,{items:rows});
   }
   if(body.action!=="publish"||Object.keys(body).sort().join(",")!=="action,items,subject"||!Array.isArray(body.items)||body.items.length<1||body.items.length>20||!clean(body.subject,180))
    return reply(origin,400,{error:"Invalid publication record."});
   const items=[];
   for(const rawItem of body.items){
    if(!rawItem||typeof rawItem!=="object")return reply(origin,400,{error:"Invalid story record."});
    const title=clean(rawItem.title,240),canonical_url=canonicalUrl(rawItem.url);
    if(!title||!canonical_url)return reply(origin,400,{error:"Each published story needs a title and HTTPS source URL."});
    if(!items.some(x=>x.canonical_url===canonical_url))items.push({title,canonical_url});
   }
   const saved=await deps.record(url,service,actor,clean(body.subject,180),items);
   if(saved!==true)return reply(origin,503,{error:"Could not save published-story history."});
   return reply(origin,200,{ok:true,recorded:items.length});
  }catch{return reply(origin,503,{error:"Published-story history is temporarily unavailable."});}
 };
}
