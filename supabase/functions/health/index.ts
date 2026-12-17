// deno-lint-ignore-file no-explicit-any
// Daily housekeeping for the Athenaic Agent (the first part of Athenaic's own Company Agent). Locked: only the schedule (with the private token) can run it.
// 1. Health check: one tiny model call; emails Petros if it fails.
// 2. Reply reminders: enquiries due today or tomorrow, in one email.
// 3. Records what it did. A test email can be requested with {"test_email": true}.
import "jsr:@supabase/functions-js@2/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
function serverKey(): string {
  const k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (k) return k;
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const v = Object.values(JSON.parse(raw))[0];
      if (typeof v === "string") return v;
    } catch (_) { /* */ }
  }
  throw new Error("no server key");
}
const db = createClient(SB_URL, serverKey(), { auth: { persistSession: false } });
const ANTHROPIC = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const RESEND = Deno.env.get("RESEND_API_KEY") ?? "";

async function setting(key: string): Promise<any> {
  const { data } = await db.from("settings").select("value").eq("key", key).maybeSingle();
  return data?.value ?? null;
}
async function notify(kind: string, subject: string, text: string) {
  const to: string | null = (await setting("notify"))?.to ?? null;
  let status = "not_sent: email not connected yet";
  let detail: string | null = null;
  if (RESEND && to) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND}`, "content-type": "application/json" },
      body: JSON.stringify({ from: "Athenaic Agent <onboarding@resend.dev>", to: [to], subject, text }),
    });
    status = res.ok ? "sent" : `failed: ${res.status}`;
    if (!res.ok) detail = (await res.text()).slice(0, 300);
  }
  await db.from("notifications").insert({ kind, to_address: to, subject, status, detail });
  return status;
}
function athensDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Athens" }).format(d); // YYYY-MM-DD
}

Deno.serve(async (req) => {
  const token = (await setting("cron_token"))?.token;
  if (!token || req.headers.get("x-cron-token") !== token) {
    return new Response(JSON.stringify({ error: "not allowed" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }
  let body: any = {};
  try {
    body = await req.json();
  } catch (_) { /* no body */ }
  const report: any = { date: athensDate() };

  if (body.test_email) {
    report.test_email = await notify(
      "test_email",
      "Athenaic Agent: test email",
      "This is a test from the Athenaic Agent. If you can read this, the agent can email you about bookings, enquiries, questions it couldn't answer, and anything that breaks.",
    );
    return new Response(JSON.stringify(report), { headers: { "content-type": "application/json" } });
  }

  // 1. Health check
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": ANTHROPIC, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: "claude-haiku-5-5",
        max_tokens: 5,
        messages: [{ role: "user", content: "Reply with the single word: ok" }],
      }),
    });
    const j = await res.json();
    report.model_ok = res.ok;
    if (res.ok) {
      const u = j.usage ?? {};
      await db.from("model_usage").insert({
        model: "claude-haiku-5-5",
        purpose: "daily_health",
        input_tokens: u.input_tokens ?? 0,
        output_tokens: u.output_tokens ?? 0,
        cost_usd: ((u.input_tokens ?? 0) * 0.10 + (u.output_tokens ?? 0) * 0.50) / 1e6,
      });
    } else {
      report.model_error = j?.error?.message ?? res.status;
      await notify(
        "health_failed",
        "Daily check: the agent cannot reach its model",
        `The daily check failed: ${report.model_error}\n\nVisitors are seeing the \"unavailable\" message and being sent to the contact form. Usual causes: credit used up, spend limit reached, or the API key expired.`,
      );
    }
  } catch (e) {
    report.model_ok = false;
    report.model_error = String(e);
    await notify(
      "health_failed",
      "Daily check: the agent cannot reach its model",
      `The daily check failed: ${String(e)}`,
    );
  }
  report.calcom_connected = !!Deno.env.get("CALCOM_API_KEY");
  report.email_connected = !!RESEND && !!(await setting("notify"))?.to;

  // 2. Reply reminders (due today or tomorrow, or overdue)
  const tomorrow = athensDate(1);
  const { data: due } = await db.from("enquiries").select("kind,name,company,email,summary,reply_due")
    .eq("status", "waiting_reply").eq("demo", false).lte("reply_due", tomorrow).order("reply_due");
  report.replies_due = due?.length ?? 0;
  if (due && due.length) {
    const lines = due.map((e: any) =>
      `- ${e.reply_due}: ${e.company ?? e.name ?? "(no name)"} (${e.kind}) ${e.email ?? ""}\n  ${e.summary ?? ""}`
    ).join("\n");
    await notify(
      `reply_due_${report.date}`,
      `${due.length} enquir${due.length === 1 ? "y" : "ies"} waiting for your reply`,
      `These enquiries were promised a reply within 2 working days:\n\n${lines}`,
    );
  }

  await db.from("events").insert({ actor: "system", type: "daily_check", payload: report });
  return new Response(JSON.stringify(report), { headers: { "content-type": "application/json" } });
});
