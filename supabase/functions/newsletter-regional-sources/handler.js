import { collectRegionalNews } from "./core.js";
const ALLOWED_ORIGINS = new Set(["https://charlestonhacks.com","https://www.charlestonhacks.com"]);
const headersFor = (origin) => ({ "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin" });
const reply = (origin,status,body) => new Response(JSON.stringify(body),{status,headers:{...headersFor(origin),"Content-Type":"application/json","Cache-Control":"no-store"}});
export function createRegionalNewsHandler(deps) {
 return async (req) => {
  const origin=req.headers.get("Origin")||"";
  if(!ALLOWED_ORIGINS.has(origin)) return new Response("Origin not allowed",{status:403});
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers:headersFor(origin)});
  if(req.method!=="POST") return reply(origin,405,{error:"POST required"});
  try {
   const url=deps.env("SUPABASE_URL"),anon=deps.env("SUPABASE_ANON_KEY"),service=deps.env("SUPABASE_SERVICE_ROLE_KEY");
   if(!url||!anon||!service) return reply(origin,503,{error:"Regional sources are unavailable."});
   const token=req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
   if(!token) return reply(origin,401,{error:"Sign in required."});
   const actor=await deps.authenticate(url,anon,token);
   if(!actor) return reply(origin,401,{error:"Sign in required."});
   if(await deps.isEditor(url,service,actor)!==true) return reply(origin,403,{error:"A CharlestonHacks administrator account is required."});
   const raw=await req.text();
   if(raw.length>1000 || (raw.trim() && raw.trim()!=="{}")) return reply(origin,400,{error:"Invalid regional source request."});
   const items=await collectRegionalNews(deps.fetch);
   return reply(origin,200,{items,refreshedAt:new Date().toISOString()});
  } catch {
   return reply(origin,503,{error:"Regional news discovery is temporarily unavailable."});
  }
 };
}
