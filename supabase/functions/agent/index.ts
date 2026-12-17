// deno-lint-ignore-file no-explicit-any
// The Athenaic Agent: the front door of athenaic.com, and the first part of Athenaic's own Company Agent.
//
//   Spirit = rules from the database, enforced in code and by a second check on every reply (spirit.ts)
//   Soul   = the model, reading the approved knowledge and its working instructions (prompt.ts)
//   Body   = the tools, each locked in code (tools.ts)
//
// Every step is written to an append-only record (the events table), so any conversation can be replayed.
import "jsr:@supabase/functions-js@2/edge-runtime.d.ts";
import { ALLOWED_ORIGINS, db, MAX_TOKENS, PRICES, record, setting } from "./config.ts";
import { athens, cleanPage, cors, json, sha, UUID } from "./util.ts";
import { notify } from "./notify.ts";
import { callModel, creditWarnings } from "./model.ts";
import { buildSystem, TOOLS } from "./prompt.ts";
import { runTool } from "./tools.ts";
import { safeFallback, spiritCheck } from "./spirit.ts";
import { loadHistory, stripThinking } from "./history.ts";

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(origin) });
  if (origin && !ALLOWED_ORIGINS.includes(origin)) return json({ error: "not allowed" }, origin, 403);
  if (req.method !== "POST") return json({ error: "POST only" }, origin, 405);

  let body: any = {};
  try {
    body = await req.json();
  } catch (_) {
    return json({ error: "bad request" }, origin, 400);
  }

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
    return json({
      conversation_id: body.conversation_id ?? null,
      reply: rest?.message ?? "The Athenaic Agent rests on Saturdays.",
      resting: true,
    }, origin);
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
    const { count } = await db.from("conversations").select("id", { count: "exact", head: true }).eq(
      "visitor_key",
      visitor_key,
    ).neq("channel", "test").gte("started_at", dayAgo);
    if (!isTest && (count ?? 0) >= (limits?.new_conversations_per_visitor_per_day ?? 5)) {
      return json({
        conversation_id: null,
        reply:
          "You've started a lot of conversations today. Please use the contact form at https://athenaic.com/contact/ and Petros will reply.",
        limited: true,
      }, origin);
    }
    const { data } = await db.from("conversations").insert({ channel, visitor_key, demo: isTest }).select("*").single();
    conv = data;
  }
  if (conv.message_count >= (limits?.messages_per_conversation ?? 40)) {
    await record(conv.id, "spirit", "message_limit", {});
    return json({
      conversation_id: conv.id,
      reply:
        "We've reached the length limit for one conversation. To carry on, please use the contact form at https://athenaic.com/contact/ and Petros will reply within 2 working days.",
      limited: true,
    }, origin);
  }
  const turn = conv.message_count + 1;
  await db.from("conversations").update({ message_count: turn, last_at: new Date().toISOString() }).eq("id", conv.id);

  // demo mode switch
  const demoCode = (await setting("demo_code"))?.code;
  if (demoCode && message.toLowerCase() === demoCode) {
    await db.from("conversations").update({ demo: true }).eq("id", conv.id);
    await record(conv.id, "petros", "demo_mode_on", {});
    return json({
      conversation_id: conv.id,
      reply:
        "Demo mode is on for this conversation. I'll behave exactly the same, but nothing will be booked or sent for real.",
    }, origin);
  }
  // Test conversations never book, save or send anything as real.
  const demo = !!conv.demo || isTest;

  await record(conv.id, "visitor", "visitor_message", { text: message, channel, from_page: fromPage });

  // rebuild history (earlier turns, without thinking blocks)
  const { data: past } = await db.from("events").select("payload").eq("conversation_id", conv.id).eq("type", "msg")
    .order("id");
  const history: any[] = (past ?? []).map((e: any) => stripThinking(e.payload));
  const pageNote = fromPage && turn === 1 ? ` The visitor opened the agent from the page ${fromPage}.` : "";
  const userMsg = {
    role: "user",
    content: `[Context: ${weekday} ${now.date}, ${now.time} Athens time. Channel: ${channel}.${pageNote}${
      demo ? " DEMO MODE." : ""
    }]\n\n${message}`,
  };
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
      const j = await callModel(soulModel, "soul", conv.id, {
        max_tokens: MAX_TOKENS,
        system,
        tools: TOOLS,
        messages: [...history, ...turnMsgs],
      });
      turnMsgs.push({ role: "assistant", content: j.content });
      if (j.stop_reason !== "tool_use") {
        reply = (j.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim();
        break;
      }
      const toolResults: any[] = [];
      for (const c of j.content) {
        if (c.type !== "tool_use") continue;
        const out = await runTool(c.name, c.input ?? {}, {
          conv: conv.id,
          demo,
          turn,
          simToday: isTest && typeof body.simulate_bookings_today === "number"
            ? body.simulate_bookings_today
            : undefined,
        });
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
        max_tokens: MAX_TOKENS,
        system,
        tools: TOOLS,
        tool_choice: { type: "none" },
        messages: [
          ...history,
          userMsg,
          { role: "assistant", content: [{ type: "text", text: reply || "(no reply)" }] },
          {
            role: "user",
            content: `[Internal check, not from the visitor] Your last reply broke this rule: ${check.problem}${
              actions.length ? ` Actions you took this turn: ${actions.join("; ")}.` : " You took no actions this turn."
            } Write the reply again so it follows every rule. Reply with the new text only.`,
          },
        ],
      });
      const rewritten = (fix.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n")
        .trim();
      check = await spiritCheck(conv.id, message, rewritten, actions, system[1]);
      await record(conv.id, "spirit", "reply_check_after_rewrite", {
        ...check,
        draft: check.ok ? undefined : rewritten,
      });
      reply = check.ok ? rewritten : safeFallback(results);
      turnMsgs.splice(1);
      turnMsgs.push({ role: "assistant", content: [{ type: "text", text: reply }] });
    }

    for (const m of turnMsgs) await record(conv.id, m.role === "user" ? "visitor" : "soul", "msg", m);
    await record(conv.id, "soul", "reply", { text: reply, model: soulModel });
    await creditWarnings();
    return json({ conversation_id: conv.id, reply }, origin);
  } catch (e: any) {
    await record(conv.id, "system", "model_failed", {
      message: String(e?.message ?? e),
      status: e?.status ?? null,
      type: e?.type ?? null,
    });
    const hourAgo = new Date(Date.now() - 3600000).toISOString();
    const { count } = await db.from("notifications").select("id", { count: "exact", head: true }).eq(
      "kind",
      "model_failed",
    ).gte("at", hourAgo);
    if (!count) {
      await notify("model_failed", "The agent could not reply", `The model call failed: ${String(e?.message ?? e)}`);
    }
    const msg = results.length ? safeFallback(results) : (await setting("unavailable_message"))?.text;
    return json({ conversation_id: conv.id, reply: msg, unavailable: !results.length }, origin);
  }
});
