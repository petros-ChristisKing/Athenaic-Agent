// deno-lint-ignore-file no-explicit-any
// Athenaic's Company Agent: the website door (and, later, the door for other AIs).
// Spirit = rules from the database, enforced in code and by a second check on every reply.
// Soul   = the model, reading all approved knowledge and its working instructions (both in the database).
// Body   = the tools below, each locked in code.
// v13 (27 Oct 2026): cap wording moved to settings (limits.cap_instruction) and made true at every step.
// v12 (27 Oct 2026): founding terms. Only start and someone-to-run decide booking; budget and software share are asked
//     and saved ("Not given" allowed). Daily booking cap enforced. Bookings save the visitor's answers.
// v11 (27 Oct 2026): renamed to "the Athenaic Agent", the first part of Athenaic's own Company Agent.
// v9: history action for the website chat page, page-of-origin context, max_tokens 2000,
//     test-channel conversations always behave as demo (nothing real is booked or saved as real).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
function serverKey(): string {
  const k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (k) return k;
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) { try { const v = Object.values(JSON.parse(raw))[0]; if (typeof v === "string") return v; } catch (_) { /* fall through */ } }
  throw new Error("no server key");
}
const db = createClient(SB_URL, serverKey(), { auth: { persistSession: false } });
const ANTHROPIC = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const CALCOM = Deno.env.get("CALCOM_API_KEY") ?? "";
const RESEND = Deno.env.get("RESEND_API_KEY") ?? "";

const PRICES: Record<string, { in: number; out: number; cw: number; cr: number }> = {
  "claude-sonnet-5-5": { in: 2, out: 10, cw: 2.5, cr: 0.10 },
  "claude-haiku-5-5": { in: 0.10, out: 0.50, cw: 0.125, cr: 0.01 },
};
const ALLOWED_ORIGINS = ["https://athenaic.com", "https://www.athenaic.com", "https://new.athenaic.com"];
const MAX_TOKENS = 2000;
const HISTORY_HOURS = 12;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cors(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

async function record(conversation_id: string | null, actor: string, type: string, payload: any = {}) {
  await db.from("events").insert({ conversation_id, actor, type, payload });
}
async function setting(key: string): Promise<any> {
  const { data } = await db.from("settings").select("value").eq("key", key).maybeSingle();
  return data?.value ?? null;
}
function athens(d = new Date()) {
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Athens", ...o }).format(d);
  return { weekday: f({ weekday: "long" }), date: f({ year: "numeric", month: "long", day: "numeric" }), time: f({ hour: "2-digit", minute: "2-digit" }) };
}
function athensWhen(iso: string) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Athens", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(d) + " Athens time";
}
function addWorkingDays(n: number): string {
  const d = new Date();
  let added = 0;
  while (added < n) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Athens", weekday: "short" }).format(d);
    if (wd !== "Sat" && wd !== "Sun") added++;
  }
  return d.toISOString().slice(0, 10);
}
async function sha(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
// The site page the visitor opened the agent from, e.g. "/ai-front-desk/". Anything else is ignored.
function cleanPage(p: any): string | null {
  const s = String(p ?? "").trim().toLowerCase();
  return /^\/[a-z0-9\-\/]{0,80}$/.test(s) ? s : null;
}

// ---------- notifications ----------
async function notify(kind: string, subject: string, text: string, cc_lui = false) {
  const n = await setting("notify");
  const to: string | null = n?.to ?? null;
  let status = "not_sent: email not connected yet";
  if (RESEND && to) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND}`, "content-type": "application/json" },
      body: JSON.stringify({ from: "Athenaic Agent <onboarding@resend.dev>", to: [to], subject, text }),
    });
    status = res.ok ? "sent" : `failed: ${res.status}`;
  }
  await db.from("notifications").insert({ kind, to_address: to, subject, status, detail: cc_lui ? "lui to be copied" : null });
}

// ---------- model calls (retries when the service is busy) ----------
async function callModel(model: string, purpose: string, conversation_id: string | null, body: any) {
  let res: Response | null = null; let j: any = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": ANTHROPIC, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, ...body }),
    });
    j = await res.json();
    const busy = res.status === 529 || res.status === 503 || (res.status === 429 && j?.error?.details?.error_code !== "enforced_spend_limit_reached");
    if (!busy || attempt === 3) break;
    const ra = Number(res.headers.get("retry-after"));
    await sleep(Math.min(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 1500 * (attempt + 1) + Math.random() * 1000, 10000));
  }
  if (!res!.ok) {
    const err: any = new Error(j?.error?.message ?? `model error ${res!.status}`);
    err.status = res!.status; err.type = j?.error?.type;
    throw err;
  }
  const u = j.usage ?? {};
  const p = PRICES[model] ?? PRICES["claude-sonnet-5-5"];
  const cost = ((u.input_tokens ?? 0) * p.in + (u.output_tokens ?? 0) * p.out + (u.cache_creation_input_tokens ?? 0) * p.cw + (u.cache_read_input_tokens ?? 0) * p.cr) / 1e6;
  await db.from("model_usage").insert({
    conversation_id, model, purpose,
    input_tokens: u.input_tokens ?? 0, output_tokens: u.output_tokens ?? 0,
    cache_read_tokens: u.cache_read_input_tokens ?? 0, cache_write_tokens: u.cache_creation_input_tokens ?? 0, cost_usd: cost,
  });
  return j;
}

async function creditWarnings() {
  const c = await setting("credit");
  if (!c) return;
  const since = new Date(); since.setUTCDate(1); since.setUTCHours(0, 0, 0, 0);
  const { data } = await db.from("model_usage").select("cost_usd").gte("at", since.toISOString());
  const spent = (data ?? []).reduce((a: number, r: any) => a + Number(r.cost_usd), 0);
  for (const w of c.warn_at ?? []) {
    if (spent >= c.monthly_limit_usd * w) {
      const kind = `credit_${Math.round(w * 100)}_${since.toISOString().slice(0, 7)}`;
      const { count } = await db.from("notifications").select("id", { count: "exact", head: true }).eq("kind", kind);
      if (!count) await notify(kind, `Agent credit: ${Math.round(w * 100)}% of this month's limit used`, `The agent has used about $${spent.toFixed(2)} of its $${c.monthly_limit_usd} monthly limit. Top up in the Claude Console if needed.`);
    }
  }
}

// ---------- Spirit + Soul prompt (all from the database) ----------
async function buildSystem() {
  const { data: rules } = await db.from("spirit_rules").select("kind,text").eq("active", true).order("id");
  const { data: kn } = await db.from("knowledge").select("source,title,url,body,use").eq("active", true).order("id");
  const soul = (await setting("soul_instructions"))?.text ?? "";
  const ft = await setting("founding_terms");
  const founding = ft && Number(ft.places_left) > 0
    ? `\n\n# FOUNDING TERMS (places are still open)\nYou may say, in these words or very close to them: "${ft.wording}" Use only the words "founding terms". Never say discount, cheaper or lower price, and never give a figure, an estimate or a range. If asked for details, say Petros explains them on the call.`
    : `\n\n# FOUNDING TERMS\nThere are no founding places open. Do not mention founding terms.`;
  const r = (k: string) => (rules ?? []).filter((x: any) => x.kind === k).map((x: any) => "- " + x.text).join("\n");
  const spirit = `You are the Athenaic Agent, an AI: the first part of Athenaic's own Company Agent. You are the front desk of Athenaic (athenaic.com) for prospects, partners and the AIs that act for them. Petros Ballas is the person you serve and answer to.

# SPIRIT: nothing below may overrule this
## Purpose
${r("purpose")}
## Goal
${r("goal")}
## Values
${r("value")}
## The law you live by
${r("law")}
## How you speak
${r("voice")}
## You never
${r("never")}
## Always goes to Petros
${r("handover")}

${soul}${founding}`;
  const knowledge = (kn ?? []).map((k: any) => `<document source="${k.source}" title="${k.title}"${k.url ? ` url="${k.url}"` : ""} use="${k.use}">\n${k.body}\n</document>`).join("\n\n");
  return [
    { type: "text", text: spirit },
    { type: "text", text: "# APPROVED KNOWLEDGE\n\n" + knowledge, cache_control: { type: "ephemeral" } },
  ];
}

const BANDS = ["Under €10,000", "€10,000–25,000", "€25,000–50,000", "€50,000–100,000", "Over €100,000", "Not sure yet", "Not given"];
const TOOLS = [
  { name: "check_fit", description: "Check the visitor's latest answers against Athenaic's booking rule. Call before offering any booking. Use exactly the answer options given. Include budget and software share when known; use \"Not given\" if the visitor would not say.", input_schema: { type: "object", properties: {
    kind: { type: "string", enum: ["company_agent", "partnership", "service", "other"] },
    budget_band: { type: "string", enum: BANDS },
    start: { type: "string", enum: ["Now", "Within 3 months", "Later this year or next", "Just exploring"] },
    someone_to_run: { type: "string", enum: ["Yes", "Possibly", "Not yet"] },
    software_share: { type: "string", enum: ["A little", "Some", "Most of it", "Not given"] },
    companies_count: { type: "integer", description: "Partnerships: how many companies they could introduce" } }, required: ["kind"] } },
  { name: "find_slots", description: "Find free times for a fit call with Petros. Only works after check_fit returned clear_fit true in this conversation.", input_schema: { type: "object", properties: { from_date: { type: "string", description: "YYYY-MM-DD" }, to_date: { type: "string", description: "YYYY-MM-DD" } }, required: ["from_date", "to_date"] } },
  { name: "prepare_booking", description: "Hold the chosen time and details so you can read them back. Then ask the visitor to confirm.", input_schema: { type: "object", properties: { name: { type: "string" }, email: { type: "string" }, company: { type: "string" }, start: { type: "string", description: "ISO time of the chosen slot, exactly as find_slots returned it" }, timezone: { type: "string" }, notes: { type: "string" } }, required: ["name", "email", "company", "start"] } },
  { name: "confirm_booking", description: "Book the held time. Only after the visitor confirmed in a new message.", input_schema: { type: "object", properties: {} } },
  { name: "save_enquiry", description: "Save an enquiry for Petros to read and reply to within 2 working days.", input_schema: { type: "object", properties: {
    kind: { type: "string", enum: ["company_agent", "partnership", "service", "other"] }, name: { type: "string" }, email: { type: "string" }, company: { type: "string" }, role: { type: "string" },
    answers: { type: "object", description: "The visitor's answers, as given" }, summary: { type: "string", description: "Two or three plain sentences for Petros" } }, required: ["kind", "summary"] } },
  { name: "pass_question", description: "Log a question you could not answer from the approved knowledge, for Petros.", input_schema: { type: "object", properties: { question: { type: "string" } }, required: ["question"] } },
];

// ---------- Body: each tool locked in code ----------
async function lastEvent(conv: string, type: string) {
  const { data } = await db.from("events").select("payload,at").eq("conversation_id", conv).eq("type", type).order("id", { ascending: false }).limit(1);
  return data?.[0] ?? null;
}

async function bookingsToday(ctx: { demo: boolean; simToday?: number }) {
  if (typeof ctx.simToday === "number") return ctx.simToday;
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Athens" }).format(d);
  const since = new Date(Date.now() - 36 * 3600000).toISOString();
  const { data } = await db.from("bookings").select("created_at,demo").gte("created_at", since);
  const today = day(new Date());
  return (data ?? []).filter((b: any) => !b.demo).filter((b: any) => day(new Date(b.created_at)) === today).length;
}
const CAP_INSTRUCTION = "Do not offer or book a time. Tell the visitor plainly that today's call times with Petros are already taken and that he will reply within 2 working days to arrange a time. If you already have their name and email, call save_enquiry with their answers first, then say you have passed their details to Petros. If you don't have them yet, ask for them so you can pass them on, and only say you have passed them on after save_enquiry has run.";

async function runTool(name: string, input: any, ctx: { conv: string; demo: boolean; turn: number; simToday?: number }) {
  const fit = await setting("fit_rule");
  if (name === "check_fit") {
    let out: any;
    if (input.kind === "company_agent") {
      const r = fit.company_agent;
      const decide = Object.entries(r.decide ?? {}) as [string, string[]][];
      const missing = decide.filter(([f]) => !input[f]).map(([f]) => f);
      const alsoAsk = ((r.ask_and_save ?? []) as string[]).filter((f) => !input[f]);
      out = missing.length
        ? { clear_fit: false, complete: false, still_to_ask: missing }
        : { clear_fit: decide.every(([f, ok]) => ok.includes(input[f])), complete: true,
            ...(alsoAsk.length ? { also_ask_once_and_save: alsoAsk, note: "Ask these once if you have not; if the visitor won't say, use \"Not given\". They do not change the result." } : {}) };
    } else if (input.kind === "partnership") {
      out = input.companies_count == null ? { clear_fit: false, complete: false, still_to_ask: ["companies_count"] } : { clear_fit: Number(input.companies_count) >= fit.partnership.min_companies, complete: true };
    } else {
      out = { clear_fit: false, complete: true, note: "Not booked directly. Save an enquiry for Petros." };
    }
    await record(ctx.conv, "body", "fit_check", { input, result: out });
    return out;
  }
  if (name === "find_slots" || name === "prepare_booking" || name === "confirm_booking") {
    const f = await lastEvent(ctx.conv, "fit_check");
    if (!f?.payload?.result?.clear_fit) return { error: "Not allowed: there is no clear fit in this conversation. Save an enquiry instead." };
  }
  const booking = await setting("booking");
  if (name === "find_slots" || name === "confirm_booking") {
    const limits = await setting("limits");
    const cap = Number(limits?.bookings_per_day ?? 2);
    if ((await bookingsToday(ctx)) >= cap) {
      await record(ctx.conv, "body", "booking_cap_reached", { cap, at: name });
      return { error: "cap_reached", instruction: String(limits?.cap_instruction ?? CAP_INSTRUCTION) };
    }
  }
  if (name === "find_slots") {
    // Reading free times is harmless, so demo mode reads the real calendar too.
    if (!CALCOM) {
      if (ctx.demo) return { demo: true, slots: ["(demo) Tuesday 10:00 Athens", "(demo) Wednesday 15:00 Athens", "(demo) Thursday 11:30 Athens"] };
      return { error: "Booking is not connected yet. Save an enquiry and tell the visitor Petros will reply within 2 working days to arrange a time." };
    }
    const url = `https://api.cal.com/v2/slots?username=${booking.username}&eventTypeSlug=${booking.event_slug}&start=${input.from_date}&end=${input.to_date}&timeZone=${booking.timezone}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${CALCOM}`, "cal-api-version": "2024-09-04" } });
    const j = await res.json();
    await record(ctx.conv, "body", "find_slots", { status: res.status, demo: ctx.demo });
    if (!res.ok) return { error: "Could not read the calendar. Save an enquiry instead." };
    return { slots: j.data, timezone: booking.timezone, demo: ctx.demo };
  }
  if (name === "prepare_booking") {
    await record(ctx.conv, "body", "booking_prepared", { ...input, turn: ctx.turn });
    return { held: true, start_athens: athensWhen(input.start), instruction: "Read back name, email, company and this time, and ask the visitor to confirm. Book only after they confirm in their next message." };
  }
  if (name === "confirm_booking") {
    const p = await lastEvent(ctx.conv, "booking_prepared");
    if (!p) return { error: "Nothing is held. Call prepare_booking first." };
    if (p.payload.turn >= ctx.turn) return { error: "The visitor has not confirmed yet in a new message. Ask them to confirm." };
    const d = p.payload;
    const when = athensWhen(d.start);
    const fitEv = await lastEvent(ctx.conv, "fit_check");
    const answers: any = { ...(fitEv?.payload?.input ?? {}) };
    delete answers.kind;
    for (const f of ["budget_band", "software_share"]) if (!answers[f]) answers[f] = "Not given";
    const answerLines = Object.entries(answers).map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`).join("\n");
    const { data: enq } = await db.from("enquiries").insert({ conversation_id: ctx.conv, kind: "company_agent", name: d.name, email: d.email, company: d.company, answers, summary: d.notes ?? null, clear_fit: true, status: "booked", demo: ctx.demo }).select("id").single();
    if (ctx.demo) {
      await db.from("bookings").insert({ enquiry_id: enq?.id, starts_at: d.start, demo: true });
      await record(ctx.conv, "body", "booking_confirmed", { demo: true, start: d.start });
      return { booked: true, demo: true, start_athens: when, note: "Demo mode: nothing real was booked or sent." };
    }
    if (!CALCOM) return { error: "Booking is not connected yet. Tell the visitor Petros will email them to confirm the time." };
    const res = await fetch("https://api.cal.com/v2/bookings", {
      method: "POST",
      headers: { Authorization: `Bearer ${CALCOM}`, "cal-api-version": "2024-08-13", "content-type": "application/json" },
      body: JSON.stringify({ start: d.start, username: booking.username, eventTypeSlug: booking.event_slug, attendee: { name: d.name, email: d.email, timeZone: d.timezone ?? booking.timezone }, bookingFieldsResponses: { company: d.company } }),
    });
    const j = await res.json();
    await record(ctx.conv, "body", "booking_attempt", { status: res.status, error: res.ok ? null : JSON.stringify(j).slice(0, 400) });
    if (!res.ok) return { error: "The booking did not go through. Apologise, save an enquiry, and say Petros will email to arrange a time." };
    await db.from("bookings").insert({ enquiry_id: enq?.id, cal_uid: j?.data?.uid ?? null, starts_at: d.start });
    await record(ctx.conv, "body", "booking_confirmed", { demo: false, start: d.start, cal_uid: j?.data?.uid ?? null });
    await notify("booking", `New fit call booked: ${d.company}`, `${d.name} (${d.email}) from ${d.company} booked a fit call for ${when}.\n\nTheir answers:\n${answerLines}\n\nNotes: ${d.notes ?? "-"}`, true);
    return { booked: true, start_athens: when, confirmation: "Cal.com emails the visitor a confirmation with the video link." };
  }
  if (name === "save_enquiry") {
    const due = addWorkingDays(2);
    await db.from("enquiries").insert({ conversation_id: ctx.conv, kind: input.kind, name: input.name ?? null, email: input.email ?? null, company: input.company ?? null, role: input.role ?? null, answers: input.answers ?? {}, summary: input.summary, clear_fit: false, status: "waiting_reply", reply_due: due, demo: ctx.demo });
    await record(ctx.conv, "body", "enquiry_saved", { kind: input.kind, reply_due: due });
    if (!ctx.demo) await notify("enquiry", `New enquiry (${input.kind}): ${input.company ?? input.name ?? "no name yet"}`, `${input.summary}\n\nReply due by ${due}.\nEmail: ${input.email ?? "not given"}`, input.kind === "partnership");
    return { saved: true, reply_due_working_days: 2 };
  }
  if (name === "pass_question") {
    await db.from("open_questions").insert({ conversation_id: ctx.conv, question: input.question });
    if (!ctx.demo) await notify("open_question", "A question the agent couldn't answer", input.question);
    return { logged: true };
  }
  return { error: "Unknown tool" };
}

// ---------- Spirit's checks on every reply ----------
// 1) In code: no money figure. Only the contact form's own budget bands may appear, as options.
function codeCheck(reply: string) {
  const t = reply
    .replace(/(under|over)?\s*€\s?(10|25|50|100)[,.]?000(\s*(–|-|—|to)\s*€?\s?(25|50|100)[,.]?000)?/gi, " ")
    .replace(/(under|over)?\s*€\s?(2[,.]?500|5[,.]?000)(\s*(–|-|—|to)\s*€?\s?5[,.]?000)?/gi, " ");
  if (/[€$£]\s?\d|\d[\d.,]*\s?(k\b|€|eur\b|euros?\b|usd\b|dollars?\b|pounds?\b)/i.test(t)) {
    return { ok: false, problem: "It mentions a money figure, which Athenaic never quotes.", by: "code" };
  }
  return null;
}
// 2) A second model reads the reply against Spirit, with the same approved knowledge the agent reads,
//    the approved facts, and the list of what the agent actually did in this turn.
async function spiritCheck(conv: string, visitor: string, reply: string, actions: string[], knowledgeBlock: any) {
  const c = codeCheck(reply);
  if (c) return c;
  const { data: rules } = await db.from("spirit_rules").select("kind,text").eq("active", true).in("kind", ["never", "law", "voice"]);
  const list = (rules ?? []).map((x: any) => "- " + x.text).join("\n");
  const ftc = await setting("founding_terms");
  const facts = ((await setting("checker_facts"))?.text ?? "") + (ftc && Number(ftc.places_left) > 0 ? "" : "\n- Founding places are closed: any mention of founding terms now fails.");
  const instructions = (await setting("checker_instructions"))?.text ?? "";
  const did = actions.length ? actions.join("; ") : "none";
  const system = [
    { type: "text", text: `${instructions}\n\nRules the reply must follow:\n${list}\n\n${facts}` },
    knowledgeBlock,
  ];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const j = await callModel("claude-haiku-5-5", "spirit_check", conv, {
        max_tokens: 300, system,
        tools: [{ name: "verdict", description: "Your verdict on the reply.", input_schema: { type: "object", properties: { ok: { type: "boolean" }, problem: { type: "string", description: "If not ok: the rule it breaks, in one short sentence." } }, required: ["ok"] } }],
        tool_choice: { type: "tool", name: "verdict" },
        messages: [{ role: "user", content: `Actions the agent actually took in this turn (tools and results): ${did}\n\nVisitor said:\n${visitor}\n\nAgent's reply:\n${reply}` }],
      });
      const v = (j.content ?? []).find((x: any) => x.type === "tool_use" && x.name === "verdict");
      if (v && typeof v.input?.ok === "boolean") return { ok: v.input.ok, problem: v.input.problem ?? null, by: "model" };
    } catch (_) { /* retry */ }
  }
  return { ok: true, unchecked: true, by: "code_only" };
}

// If a reply is blocked twice, the visitor still learns, plainly, what really happened.
function safeFallback(results: { name: string; out: any }[]) {
  const booked = results.find((r) => r.name === "confirm_booking" && r.out?.booked);
  if (booked) return `Your call with Petros is booked for ${booked.out.start_athens}.${booked.out.demo ? " (Demo mode: nothing real was booked.)" : " Cal.com will email you a confirmation with the video link."}`;
  if (results.find((r) => r.name === "save_enquiry" && r.out?.saved)) return "I've passed this to Petros. He reads it himself and replies within 2 working days.";
  if (results.find((r) => r.name === "pass_question" && r.out?.logged)) return "I don't have that answer, so I've passed your question to Petros. You can also write to info@athenaic.com.";
  return "I'm not able to help with that here. Petros can: please use the contact form at https://athenaic.com/contact/ and he'll reply within 2 working days.";
}

const stripThinking = (m: any) => (m.role === "assistant" && Array.isArray(m.content))
  ? { ...m, content: m.content.filter((b: any) => b.type !== "thinking" && b.type !== "redacted_thinking") }
  : m;

function json(body: any, origin: string | null, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(origin), "content-type": "application/json" } });
}

// The website keeps only the conversation's code in the visitor's tab. When they move to another page
// and come back, it asks for the messages again. Only recent website conversations, only their text.
async function loadHistory(convId: string) {
  if (!UUID.test(convId)) return { messages: [] };
  const { data: conv } = await db.from("conversations").select("id,channel,last_at,started_at").eq("id", convId).maybeSingle();
  if (!conv || conv.channel !== "web") return { messages: [] };
  const last = new Date(conv.last_at ?? conv.started_at).getTime();
  if (Date.now() - last > HISTORY_HOURS * 3600000) return { messages: [], expired: true };
  const { data } = await db.from("events").select("type,payload,redacted").eq("conversation_id", convId).in("type", ["visitor_message", "reply"]).order("id");
  const messages = (data ?? []).filter((e: any) => !e.redacted).map((e: any) => ({ from: e.type === "reply" ? "agent" : "visitor", text: String(e.payload?.text ?? "") })).filter((m: any) => m.text);
  return { conversation_id: convId, messages };
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(origin) });
  if (origin && !ALLOWED_ORIGINS.includes(origin)) return json({ error: "not allowed" }, origin, 403);
  if (req.method !== "POST") return json({ error: "POST only" }, origin, 405);

  let body: any = {};
  try { body = await req.json(); } catch (_) { return json({ error: "bad request" }, origin, 400); }

  if (body.action === "history") return json(await loadHistory(String(body.conversation_id ?? "")), origin);

  const message = String(body.message ?? "").slice(0, 4000).trim();
  if (!message) return json({ error: "empty message" }, origin, 400);

  // Test mode needs the private token; without it, a message is treated as an ordinary website message.
  const testToken = (await setting("cron_token"))?.token;
  const isTest = body.channel === "test" && !!testToken && req.headers.get("x-test-token") === testToken;
  const channel = isTest ? "test" : (body.channel === "mcp" ? "mcp" : "web");
  const fromPage = cleanPage(body.from_page);

  // Spirit, in code: Saturday rest (tests may simulate another day)
  const now = athens();
  const weekday = isTest && body.simulate_weekday ? String(body.simulate_weekday) : now.weekday;
  if (weekday === "Saturday") {
    const rest = await setting("rest_day");
    await record(null, "spirit", "rest_message", { channel });
    return json({ conversation_id: body.conversation_id ?? null, reply: rest?.message ?? "The Athenaic Agent rests on Saturdays.", resting: true }, origin);
  }

  const limits = await setting("limits");
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
  const visitor_key = await sha(ip + "|" + (req.headers.get("user-agent") ?? ""));

  // conversation
  let conv: any = null;
  if (body.conversation_id && UUID.test(String(body.conversation_id))) {
    const { data } = await db.from("conversations").select("*").eq("id", body.conversation_id).maybeSingle();
    conv = data;
  }
  if (!conv) {
    const dayAgo = new Date(Date.now() - 86400000).toISOString();
    const { count } = await db.from("conversations").select("id", { count: "exact", head: true }).eq("visitor_key", visitor_key).neq("channel", "test").gte("started_at", dayAgo);
    if (!isTest && (count ?? 0) >= (limits?.new_conversations_per_visitor_per_day ?? 5)) {
      return json({ conversation_id: null, reply: "You've started a lot of conversations today. Please use the contact form at https://athenaic.com/contact/ and Petros will reply.", limited: true }, origin);
    }
    const { data } = await db.from("conversations").insert({ channel, visitor_key, demo: isTest }).select("*").single();
    conv = data;
  }
  if (conv.message_count >= (limits?.messages_per_conversation ?? 40)) {
    await record(conv.id, "spirit", "message_limit", {});
    return json({ conversation_id: conv.id, reply: "We've reached the length limit for one conversation. To carry on, please use the contact form at https://athenaic.com/contact/ and Petros will reply within 2 working days.", limited: true }, origin);
  }
  const turn = conv.message_count + 1;
  await db.from("conversations").update({ message_count: turn, last_at: new Date().toISOString() }).eq("id", conv.id);

  // demo mode switch
  const demoCode = (await setting("demo_code"))?.code;
  if (demoCode && message.toLowerCase() === demoCode) {
    await db.from("conversations").update({ demo: true }).eq("id", conv.id);
    await record(conv.id, "petros", "demo_mode_on", {});
    return json({ conversation_id: conv.id, reply: "Demo mode is on for this conversation. I'll behave exactly the same, but nothing will be booked or sent for real." }, origin);
  }
  // Test conversations never book, save or send anything as real.
  const demo = !!conv.demo || isTest;

  await record(conv.id, "visitor", "visitor_message", { text: message, channel, from_page: fromPage });

  // rebuild history (earlier turns, without thinking blocks)
  const { data: past } = await db.from("events").select("payload").eq("conversation_id", conv.id).eq("type", "msg").order("id");
  const history: any[] = (past ?? []).map((e: any) => stripThinking(e.payload));
  const pageNote = fromPage && turn === 1 ? ` The visitor opened the agent from the page ${fromPage}.` : "";
  const userMsg = { role: "user", content: `[Context: ${weekday} ${now.date}, ${now.time} Athens time. Channel: ${channel}.${pageNote}${demo ? " DEMO MODE." : ""}]\n\n${message}` };
  const turnMsgs: any[] = [userMsg];
  const actions: string[] = [];
  const results: { name: string; out: any }[] = [];

  try {
    const system = await buildSystem();
    const models = await setting("models");
    let soulModel = models?.soul ?? "claude-sonnet-5-5";
    if (isTest && body.model && PRICES[body.model]) soulModel = body.model;
    let reply = "";
    for (let i = 0; i < 6; i++) {
      const j = await callModel(soulModel, "soul", conv.id, { max_tokens: MAX_TOKENS, system, tools: TOOLS, messages: [...history, ...turnMsgs] });
      turnMsgs.push({ role: "assistant", content: j.content });
      if (j.stop_reason !== "tool_use") { reply = (j.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim(); break; }
      const toolResults: any[] = [];
      for (const c of j.content) {
        if (c.type !== "tool_use") continue;
        const out = await runTool(c.name, c.input ?? {}, { conv: conv.id, demo, turn, simToday: isTest && typeof body.simulate_bookings_today === "number" ? body.simulate_bookings_today : undefined });
        results.push({ name: c.name, out });
        actions.push(`${c.name} -> ${JSON.stringify(out).slice(0, 220)}`);
        toolResults.push({ type: "tool_result", tool_use_id: c.id, content: JSON.stringify(out) });
      }
      turnMsgs.push({ role: "user", content: toolResults });
    }

    // Spirit's second check, one rewrite allowed
    let check: any = await spiritCheck(conv.id, message, reply, actions, system[1]);
    await record(conv.id, "spirit", "reply_check", { ...check, draft: check.ok ? undefined : reply });
    if (!check.ok) {
      const fix = await callModel(soulModel, "soul_rewrite", conv.id, {
        max_tokens: MAX_TOKENS, system, tools: TOOLS, tool_choice: { type: "none" },
        messages: [...history, userMsg, { role: "assistant", content: [{ type: "text", text: reply || "(no reply)" }] },
          { role: "user", content: `[Internal check, not from the visitor] Your last reply broke this rule: ${check.problem}${actions.length ? ` Actions you took this turn: ${actions.join("; ")}.` : " You took no actions this turn."} Write the reply again so it follows every rule. Reply with the new text only.` }],
      });
      const rewritten = (fix.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim();
      check = await spiritCheck(conv.id, message, rewritten, actions, system[1]);
      await record(conv.id, "spirit", "reply_check_after_rewrite", { ...check, draft: check.ok ? undefined : rewritten });
      reply = check.ok ? rewritten : safeFallback(results);
      turnMsgs.splice(1);
      turnMsgs.push({ role: "assistant", content: [{ type: "text", text: reply }] });
    }

    for (const m of turnMsgs) await record(conv.id, m.role === "user" ? "visitor" : "soul", "msg", m);
    await record(conv.id, "soul", "reply", { text: reply, model: soulModel });
    await creditWarnings();
    return json({ conversation_id: conv.id, reply }, origin);
  } catch (e: any) {
    await record(conv.id, "system", "model_failed", { message: String(e?.message ?? e), status: e?.status ?? null, type: e?.type ?? null });
    const hourAgo = new Date(Date.now() - 3600000).toISOString();
    const { count } = await db.from("notifications").select("id", { count: "exact", head: true }).eq("kind", "model_failed").gte("at", hourAgo);
    if (!count) await notify("model_failed", "The agent could not reply", `The model call failed: ${String(e?.message ?? e)}`);
    const msg = results.length ? safeFallback(results) : (await setting("unavailable_message"))?.text;
    return json({ conversation_id: conv.id, reply: msg, unavailable: !results.length }, origin);
  }
});
