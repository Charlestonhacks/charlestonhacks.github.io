import {
  buildNewsletterPrompt,
  normalizeNewsletterItems,
  validateNewsletterDraft,
} from "./core.js";

export const FREE_TEXT_MODELS = new Set([
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-2.5-flash-lite",
]);
export const PROVIDER_TIMEOUT_MS = 25_000;
const ALLOWED_ORIGINS = new Set([
  "https://charlestonhacks.com",
  "https://www.charlestonhacks.com",
]);
const SCHEMA = {
  type: "OBJECT",
  properties: {
    subject: { type: "STRING" },
    body: { type: "STRING" },
    factCheck: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["subject", "body", "factCheck"],
};

const headersFor = (origin) => ({
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const reply = (origin, status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...headersFor(origin), "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

async function readBody(req) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  let size = 0, raw = "";
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 48_000) {
      await reader.cancel();
      return null;
    }
    raw += decoder.decode(value, { stream: true });
  }
  raw += decoder.decode();
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

export function filterPublished(items, history) {
 const context = new Set(['office','offices','headquarters','operations','center','facility','charleston','lowcountry','morrison','yard','east','bay','county','selects','opening','opens','first']);
 const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 const canonical = s => { try { const u=new URL(s); if(u.protocol!=='https:') return ''; for(const k of [...u.searchParams.keys()]) if(/^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$)/i.test(k)) u.searchParams.delete(k); u.hash=''; u.pathname=u.pathname.replace(/\/$/,'')||'/'; return u.href; } catch { return ''; } };
 const isRepeat = item => history.some(prior => {
  if(canonical(item.url) && canonical(item.url)===canonical(prior.canonical_url)) return true;
  if(norm(item.title)===norm(prior.title)) return true;
  const incoming=norm(item.title+' '+item.detail).split(' ');
  const title=String(prior.title||'');
  const names=(title.match(/[A-Z][A-Za-z0-9]{2,}/g)||[]).map(x=>x.toLowerCase()).filter(x=>!['charleston','county','south','carolina','office','headquarters','new','york','austin','we'].includes(x));
  let host=''; try { host=new URL(prior.canonical_url).hostname.replace(/^www\./,'').split('.')[0].toLowerCase(); } catch {}
  const identity=[...names,...(host.length>=5&&!['governor','charleston','scbiz','scra','google','meetup'].includes(host)?[host]:[])];
  if(!identity.some(x=>incoming.includes(x))) return false;
  const priorWords=norm(title).split(' ').map(x=>x==='offices'?'office':x).filter(x=>context.has(x));
  const incomingWords=incoming.map(x=>x==='offices'?'office':x).filter(x=>context.has(x));
  return priorWords.some(x=>incomingWords.includes(x));
 });
 return items.filter(item => {
  if(['Event','From the Unclaimed'].includes(item.type)) return true;
  const text=norm(item.title+' '+item.detail);
  const ambiguous=/microsoft/.test(text) && /(data center|data centre|hyperscale)/.test(text) && /mount pleasant/.test(text) && !/(south carolina|mount pleasant sc|sc 29\d{3})/.test(text);
  return !ambiguous && !isRepeat(item);
 });
}

export function createNewsletterHandler(deps) {
  return async (req) => {
    const origin = req.headers.get("Origin") || "";
    if (!ALLOWED_ORIGINS.has(origin)) return new Response("Origin not allowed", { status: 403 });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: headersFor(origin) });
    if (req.method !== "POST") return reply(origin, 405, { error: "POST required" });

    try {
      const url = deps.env("SUPABASE_URL");
      const anon = deps.env("SUPABASE_ANON_KEY");
      const service = deps.env("SUPABASE_SERVICE_ROLE_KEY");
      const key = deps.env("GEMINI_API_KEY");
      const model = deps.env("DISCOVER_GEMINI_MODEL");
      // Reuse the existing Gemini configuration. The free-tier confirmation is
      // mandatory; there is no paid model, retry, or provider fallback.
      if (!url || !anon || !service || !key || !model || !FREE_TEXT_MODELS.has(model)
        || deps.env("DISCOVER_AI_ENABLED") !== "true"
        || deps.env("DISCOVER_AI_FREE_TIER_CONFIRMED") !== "true") {
        return reply(origin, 503, { error: "Newsletter AI is not available." });
      }

      const token = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
      if (!token) return reply(origin, 401, { error: "Sign in required." });
      const actor = await deps.authenticate(url, anon, token);
      if (!actor) return reply(origin, 401, { error: "Sign in required." });
      const editor = await deps.isEditor(url, service, actor);
      if (editor !== true) return reply(origin, 403, { error: "A CharlestonHacks administrator account is required." });

      const body = await readBody(req);
      if (!body || Object.keys(body).sort().join(",") !== "date,items"
        || typeof body.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) {
        return reply(origin, 400, { error: "Invalid newsletter request." });
      }
      const normalized = normalizeNewsletterItems(body.items);
      if (!normalized) return reply(origin, 400, { error: "Select valid public source items first." });
      const history = await deps.listPublishedHistory(url, service);
      if (!Array.isArray(history)) return reply(origin, 503, { error: "Published-story history could not be checked. No draft was generated." });
      const items = filterPublished(normalized, history);
      if (!items.length) return reply(origin, 409, { error: "All selected stories were previously published or failed geographic verification. Refresh sources and select different material." });

      // Dedicated newsletter quota: max 8 requests/member/day, 150 total/day,
      // and a 15-second per-member interval. Discover usage is independent.
      const reserved = await deps.reserve(url, service, actor);
      if (reserved === null) return reply(origin, 503, { error: "AI usage limit is unavailable." });
      if (!reserved) return reply(origin, 429, { code: "APP_AI_QUOTA_EXHAUSTED", error: "The newsletter-specific daily AI allowance has been reached. Discover has its own separate allowance; try again after the daily reset." });

      let result;
      try {
        result = await deps.fetch(
          "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent",
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": key },
            signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
            body: JSON.stringify({
              contents: [{ parts: [{ text: buildNewsletterPrompt(items, body.date) }] }],
              generationConfig: {
                responseMimeType: "application/json",
                responseSchema: SCHEMA,
                maxOutputTokens: 5000,
                temperature: 0.75,
              },
            }),
          },
        );
      } catch {
        console.warn("Newsletter Gemini transport failure");
        return reply(origin, 502, { error: "Gemini is temporarily unavailable. Your selected sources and draft are unchanged." });
      }
      if (!result.ok) {
        if (result.status === 429) {
          let providerError = null;
          try { providerError = await result.clone().json(); } catch {}
          const providerMessage = String(providerError?.error?.message || "").slice(0, 500);
          const quotaDetails = Array.isArray(providerError?.error?.details)
            ? providerError.error.details.filter((detail) => detail && typeof detail === "object")
              .map((detail) => ({
                quotaId: String(detail.quotaId || "").slice(0, 160),
                quotaMetric: String(detail.quotaMetric || "").slice(0, 160),
                quotaDimensions: detail.quotaDimensions && typeof detail.quotaDimensions === "object"
                  ? detail.quotaDimensions : undefined,
              })).slice(0, 5)
            : [];
          console.warn("Newsletter Gemini quota response", JSON.stringify({
            model, status: result.status, message: providerMessage, quotaDetails,
          }));
          try {
            const released = await deps.release(url, service, actor);
            if (released !== true) console.warn("Newsletter Gemini quota reservation release failed");
          } catch {
            console.warn("Newsletter Gemini quota reservation release failed");
          }
          return reply(origin, 429, {
            code: "GEMINI_FREE_TIER_QUOTA_EXHAUSTED",
            error: "Google has temporarily exhausted the Gemini free-tier quota for this project. No draft was generated, and this failed attempt did not use a CharlestonHacks AI request allowance. Try again later.",
          });
        }
        console.warn("Newsletter Gemini HTTP status", result.status);
        return reply(origin, 502, { code: "GEMINI_GENERATION_FAILED", error: "Gemini could not generate this issue. No paid fallback was attempted." });
      }

      try {
        const response = await result.json();
        const candidate = response.candidates?.[0];
        if (candidate?.finishReason !== "STOP") return reply(origin, 502, { error: "Gemini returned an incomplete draft. Try again later." });
        const text = candidate.content.parts.filter((part) => !part.thought)
          .map((part) => part.text || "").join("");
        const draft = validateNewsletterDraft(JSON.parse(text));
        if (!draft) return reply(origin, 502, { error: "Gemini's response did not pass newsletter checks. Your existing draft is unchanged." });
        return reply(origin, 200, { source: "gemini-free", draft, withheld: normalized.length - items.length });
      } catch {
        return reply(origin, 502, { error: "Gemini returned an unreadable draft. Your existing draft is unchanged." });
      }
    } catch {
      return reply(origin, 503, { error: "Newsletter generation is temporarily unavailable." });
    }
  };
}
