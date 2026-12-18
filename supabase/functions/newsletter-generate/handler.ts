import {
  buildNewsletterPrompt,
  normalizeNewsletterItems,
  validateNewsletterDraft,
} from "../../../clubhouse/newsletter-ai-core.js";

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

export interface Dependencies {
  env: (name: string) => string | undefined;
  authenticate: (url: string, anon: string, token: string) => Promise<string | null>;
  isMember: (url: string, service: string, actor: string) => Promise<boolean | null>;
  reserve: (url: string, service: string, actor: string) => Promise<boolean | null>;
  fetch: typeof fetch;
}

const headersFor = (origin: string) => ({
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const reply = (origin: string, status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...headersFor(origin), "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  const reader = req.body?.getReader();
  if (!reader) return null;
  let size = 0, raw = "";
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 32_768) {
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

export function createNewsletterHandler(deps: Dependencies): (req: Request) => Promise<Response> {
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
      const member = await deps.isMember(url, service, actor);
      if (member !== true) return reply(origin, 403, { error: "An active CharlestonHacks member account is required." });

      const body = await readBody(req);
      if (!body || Object.keys(body).sort().join(",") !== "date,items"
        || typeof body.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) {
        return reply(origin, 400, { error: "Invalid newsletter request." });
      }
      const items = normalizeNewsletterItems(body.items);
      if (!items) return reply(origin, 400, { error: "Select valid public source items first." });

      // Shared with the existing Discover AI quota: max 8 requests/member/day,
      // 150 total/day, and a 15-second per-member interval.
      const reserved = await deps.reserve(url, service, actor);
      if (reserved === null) return reply(origin, 503, { error: "AI usage limit is unavailable." });
      if (!reserved) return reply(origin, 429, { error: "The shared daily free-tier AI limit has been reached. Try again later." });

      let result: Response;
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
        console.warn("Newsletter Gemini HTTP status", result.status);
        if (result.status === 429) return reply(origin, 429, { error: "Gemini's free-tier quota is temporarily exhausted. Try again later." });
        return reply(origin, 502, { error: "Gemini could not generate this issue. No paid fallback was attempted." });
      }

      try {
        const response = await result.json();
        const candidate = response.candidates?.[0];
        if (candidate?.finishReason !== "STOP") return reply(origin, 502, { error: "Gemini returned an incomplete draft. Try again later." });
        const text = candidate.content.parts.filter((part: { thought?: boolean }) => !part.thought)
          .map((part: { text?: string }) => part.text || "").join("");
        const draft = validateNewsletterDraft(JSON.parse(text));
        if (!draft) return reply(origin, 502, { error: "Gemini's response did not pass newsletter checks. Your existing draft is unchanged." });
        return reply(origin, 200, { source: "gemini-free", draft });
      } catch {
        return reply(origin, 502, { error: "Gemini returned an unreadable draft. Your existing draft is unchanged." });
      }
    } catch {
      return reply(origin, 503, { error: "Newsletter generation is temporarily unavailable." });
    }
  };
}
