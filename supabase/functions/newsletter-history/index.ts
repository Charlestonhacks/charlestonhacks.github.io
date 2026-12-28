import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { fetchArchiveHistory } from "../newsletter-generate/core.js";
import { createNewsletterHistoryHandler } from "./handler.js";
const auth={persistSession:false,autoRefreshToken:false};
Deno.serve(createNewsletterHistoryHandler({
 env:(name)=>Deno.env.get(name),
 async authenticate(url,anon,token){const {data,error}=await createClient(url,anon,{auth}).auth.getUser(token);return error?null:data.user?.id??null;},
 async isEditor(url,service,actor){const {data,error}=await createClient(url,service,{auth}).from("community").select("user_id,is_disabled,role,user_role").eq("user_id",actor).maybeSingle();if(error)return null;return !!data&&data.is_disabled!==true&&(String(data.role||"").toLowerCase()==="admin"||String(data.user_role||"").toLowerCase()==="admin");},
 async list(url,service){const {data,error}=await createClient(url,service,{auth}).from("newsletter_story_history").select("canonical_url,title,last_published_at").order("last_published_at",{ascending:false}).limit(500);if(error||!Array.isArray(data))return null;return [...data,...await fetchArchiveHistory(fetch)];},
 async record(url,service,actor,subject,items){const db=createClient(url,service,{auth});for(const item of items){const {data:prior,error:readError}=await db.from("newsletter_story_history").select("appearances").eq("canonical_url",item.canonical_url).maybeSingle();if(readError)return false;const {error}=await db.from("newsletter_story_history").upsert({canonical_url:item.canonical_url,title:item.title,last_published_at:new Date().toISOString(),last_published_by:actor,last_subject:subject,appearances:(prior?.appearances||0)+1},{onConflict:"canonical_url"});if(error)return false;}return true;},
}));
