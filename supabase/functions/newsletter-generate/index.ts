import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { fetchArchiveHistory } from "../newsletter-generate/core.js";
import { createNewsletterHandler } from "./handler.js";

const auth = { persistSession: false, autoRefreshToken: false };
Deno.serve(createNewsletterHandler({
  env: (name) => Deno.env.get(name),
  async authenticate(url, anon, token) {
    const { data, error } = await createClient(url, anon, { auth }).auth.getUser(token);
    return error ? null : data.user?.id ?? null;
  },
  async isEditor(url, service, actor) {
    const { data, error } = await createClient(url, service, { auth })
      .from("community").select("user_id,is_disabled,role,user_role").eq("user_id", actor).maybeSingle();
    if (error) return null;
    return !!data && data.is_disabled !== true && (String(data.role || '').toLowerCase() === 'admin' || String(data.user_role || '').toLowerCase() === 'admin');
  },
  async listPublishedHistory(url, service) {
    const { data, error } = await createClient(url, service, { auth })
      .from("newsletter_story_history").select("canonical_url,title").order("last_published_at", { ascending: false }).limit(500);
    if (error || !Array.isArray(data)) return null;
    return [...data, ...await fetchArchiveHistory(fetch)];
  },
  async reserve(url, service, actor) {
    const { data, error } = await createClient(url, service, { auth })
      .rpc("newsletter_reserve_ai", { p_actor: actor });
    return error ? null : data === true;
  },
  async release(url, service, actor) {
    const { data, error } = await createClient(url, service, { auth })
      .rpc("newsletter_release_ai", { p_actor: actor });
    return error ? null : data === true;
  },
  fetch,
}));
