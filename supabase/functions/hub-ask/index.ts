// Answers "Ask for guidance". Holds the Anthropic key so the page never sees it.
// Secrets: ANTHROPIC_API_KEY, HUB_ORIGIN (e.g. https://dgorman29.github.io)
import Anthropic from "npm:@anthropic-ai/sdk@1.25.0";
import { createClient } from "npm:@supabase/supabase-js@2.119.2";

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("HUB_ORIGIN") ?? "null",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const stop = (status: number, error: string) => Response.json({ error }, { status, headers: cors });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const auth = req.headers.get("Authorization") ?? "";
  // Runs as the caller, so the database rules decide whether they are a member.
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { db: { schema: "life_hub" }, global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const member = await db.rpc("is_member");
  if (member.error || member.data !== true) return stop(403, "Not a member of this hub");
  if (!Deno.env.get("ANTHROPIC_API_KEY")) return stop(404, "Guidance is not set up");

  const { prompt } = await req.json().catch(() => ({}));
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 200_000) return stop(400, "Bad prompt");

  const stream = new Anthropic().beta.messages.stream({
    model: "claude-opus-5-6",
    max_tokens: 16000,
    output_config: { effort: "medium" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages: [{ role: "user", content: prompt }],
  }, { signal: req.signal });

  const enc = new TextEncoder();
  const body = new ReadableStream({
    async start(out) {
      let any = false;
      try {
        for await (const e of stream) {
          if (e.type === "content_block_delta" && e.delta.type === "text_delta") { any = true; out.enqueue(enc.encode(e.delta.text)); }
        }
        const done = await stream.finalMessage();
        if (done.stop_reason === "refusal") out.enqueue(enc.encode(any ? "\n\nClaude stopped before finishing this answer." : "Claude could not answer that one. Try asking it another way."));
        out.close();
      } catch (e) {
        console.error(e instanceof Anthropic.APIError ? `Claude API error ${e.status}` : e);
        out.error(e);
      }
    },
    cancel() { stream.abort(); },
  });
  return new Response(body, { headers: { ...cors, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
});
