// AI help for buyers (Phase 7b):
//   action "boq_matches"   — suggest a catalogue product for BOQ lines that aren't linked yet
//   action "quote_summary" — a plain-language read of the quote comparison for an RFQ
// Every database read runs as the signed-in user, so the user's own permissions apply.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { aiConfigured, chatCompletion } from "../_shared/ai.ts";
import { corsHeaders, errorResponse, HttpError, json, rateLimit, requireUser } from "../_shared/guard.ts";

const STOP = new Set(["the", "and", "for", "with", "type", "nos", "set", "make", "approved", "equivalent", "supply", "installation", "of", "to", "in", "as", "per"]);

function userClient(req: Request) {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
}

function parseJson<T>(text: string, fallback: T): T {
  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (m ? m[1] : text).trim();
  try { return JSON.parse(body) as T; } catch { /* fall through */ }
  const start = body.search(/[[{]/);
  if (start >= 0) { try { return JSON.parse(body.slice(start)) as T; } catch { /* ignore */ } }
  return fallback;
}

async function ask(system: string, user: string): Promise<string> {
  const res = await chatCompletion({ messages: [{ role: "system", content: system }, { role: "user", content: user }], temperature: 0.1 });
  if (!res.ok) throw new HttpError(502, `The AI service returned an error (${res.status}). Try again in a minute.`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content ?? "";
}

// ------------------------------------------------------------ BOQ matching
type Line = { id: string; description: string | null; specification: string | null; brand: string | null; model_number: string | null;
  item_code: string | null; component_type: string | null; rated_current: string | null; poles: string | null; unit: string | null };
type Cand = { id: string; name: string; brand: string | null; model_number: string | null; category: string | null; price: number | null };

function queriesFor(l: Line): string[] {
  const q: string[] = [];
  if (l.model_number) q.push(l.model_number);
  if (l.item_code) q.push(l.item_code);
  const words = `${l.description ?? ""} ${l.specification ?? ""} ${l.component_type ?? ""}`
    .split(/[^A-Za-z0-9.]+/).map((w) => w.trim()).filter((w) => w.length >= 3 && !STOP.has(w.toLowerCase()));
  // product-type words first (letters only), then ratings like 32A / 4P
  for (const w of words.filter((w) => /^[A-Za-z]+$/.test(w)).slice(0, 3)) q.push(w);
  if (l.brand) q.push(l.brand);
  return [...new Set(q)].slice(0, 5);
}

async function boqMatches(req: Request, projectId: string) {
  const db = userClient(req);
  const { data: lines, error } = await db.from("project_bom_items")
    .select("id, description, specification, brand, model_number, item_code, component_type, rated_current, poles, unit")
    .eq("project_id", projectId).is("product_id", null).order("line_no").limit(40);
  if (error) throw new HttpError(403, "You can't see this project's BOQ");
  if (!lines?.length) return { suggestions: [], note: "Every line is already linked to a catalogue product." };

  // Candidate products per line, from the catalogue search the BOQ editor already uses.
  const cands: Record<string, Cand[]> = {};
  for (const l of lines as Line[]) {
    const seen = new Map<string, { c: Cand; hits: number }>();
    for (const q of queriesFor(l)) {
      const { data } = await db.rpc("catalogue_lookup", { p_query: q, p_limit: 12 });
      for (const c of (data ?? []) as Cand[]) {
        const e = seen.get(c.id); if (e) e.hits++; else seen.set(c.id, { c, hits: 1 });
      }
    }
    cands[l.id] = [...seen.values()].sort((a, b) => b.hits - a.hits).slice(0, 8).map((x) => x.c);
  }
  const withCands = (lines as Line[]).filter((l) => cands[l.id].length);
  if (!withCands.length) return { suggestions: [], note: "No similar products were found in the catalogue for the unlinked lines." };

  const prompt = withCands.map((l, i) => {
    const desc = [l.description, l.specification, l.brand && `brand ${l.brand}`, l.model_number && `model ${l.model_number}`,
      l.rated_current && `${l.rated_current}`, l.poles && `${l.poles}`].filter(Boolean).join("; ");
    const opts = cands[l.id].map((c, j) => `   ${j + 1}. [${c.id}] ${c.name}${c.brand ? ` — ${c.brand}` : ""}${c.model_number ? ` (${c.model_number})` : ""}`).join("\n");
    return `LINE ${i + 1} id=${l.id}\n  needs: ${desc}\n  candidates:\n${opts}`;
  }).join("\n\n");

  const text = await ask(
    "You match bill-of-quantity lines to catalogue products for an Indian building-materials marketplace. Be strict: ratings (amps, poles, kA, size, thickness, wattage), type and brand must agree. If no candidate truly fits, answer null. Reply with JSON only.",
    `${prompt}\n\nReturn a JSON array, one object per line: {"line_id": "...", "product_id": "<candidate id or null>", "confidence": 0-1, "reason": "<10 words max, e.g. 'same rating and poles, different brand'>"}`,
  );
  const raw = parseJson<{ line_id: string; product_id: string | null; confidence: number; reason: string }[]>(text, []);
  const suggestions = raw.filter((s) => s && s.product_id && cands[s.line_id]?.some((c) => c.id === s.product_id))
    .map((s) => {
      const c = cands[s.line_id].find((x) => x.id === s.product_id)!;
      const l = withCands.find((x) => x.id === s.line_id)!;
      return { line_id: s.line_id, line: [l.description, l.specification].filter(Boolean).join(" — "), product_id: c.id,
        product: `${c.name}${c.brand ? ` — ${c.brand}` : ""}${c.model_number ? ` (${c.model_number})` : ""}`, price: c.price,
        confidence: Math.max(0, Math.min(1, Number(s.confidence) || 0)), reason: String(s.reason ?? "").slice(0, 120) };
    }).sort((a, b) => b.confidence - a.confidence);
  return { suggestions, checked: lines.length };
}

// ----------------------------------------------------------- quote summary
async function quoteSummary(req: Request, rfqId: string) {
  const db = userClient(req);
  const [lines, totals] = await Promise.all([db.rpc("compare_quotes", { p_rfq: rfqId }), db.rpc("compare_quote_totals", { p_rfq: rfqId })]);
  if (lines.error || totals.error) throw new HttpError(403, (lines.error ?? totals.error)!.message);
  if (!totals.data?.length) return { summary: "No quotes have come in yet." };
  const slim = (lines.data ?? []).slice(0, 200).map((r: Record<string, unknown>) => {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) if (v !== null && !/(_id|^id)$/.test(k)) o[k] = v;
    return o;
  });
  const text = await ask(
    "You are a procurement analyst for an Indian construction and facilities company. Write plainly for a busy buyer. Use ₹ with Indian digit grouping. Never invent numbers that aren't in the data.",
    `Quote totals per supplier:\n${JSON.stringify(totals.data)}\n\nLine-by-line comparison (landed cost includes freight; spec_issues lists mismatches):\n${JSON.stringify(slim)}\n\n` +
    `Write 4 to 6 short bullet points (start each with "- "): who is cheapest overall on landed cost and by how much; where splitting lines between suppliers saves money; any spec mismatches or missing lines to check before ordering; lead time and payment-term differences that matter. End with one line starting "Suggested next step:". No headings, no preamble.`,
  );
  return { summary: text.trim(), suppliers: totals.data.length };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const caller = await requireUser(req);
    await rateLimit(`ai-assist:${caller.user.id}`, 40, 3600);
    if (!aiConfigured()) throw new HttpError(503, "AI isn't set up yet (GEMINI_API_KEY missing).");
    const body = await req.json().catch(() => ({}));
    if (body.action === "boq_matches" && typeof body.project_id === "string") return json(await boqMatches(req, body.project_id));
    if (body.action === "quote_summary" && typeof body.rfq_id === "string") return json(await quoteSummary(req, body.rfq_id));
    throw new HttpError(400, "Unknown request");
  } catch (e) {
    return errorResponse(e);
  }
});
