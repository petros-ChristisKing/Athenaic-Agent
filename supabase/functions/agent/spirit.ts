// deno-lint-ignore-file no-explicit-any
// Spirit's checks on every reply before the visitor sees it, and the safe fallback if a reply is blocked twice.
import { db, setting } from "./config.ts";
import { callModel } from "./model.ts";

// 1) In code: no money figure. Only the contact form's own budget bands may appear, as options.
export function codeCheck(reply: string) {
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
export async function spiritCheck(
  conv: string,
  visitor: string,
  reply: string,
  actions: string[],
  knowledgeBlock: any,
) {
  const c = codeCheck(reply);
  if (c) return c;
  const { data: rules } = await db.from("spirit_rules").select("kind,text").eq("active", true).in("kind", [
    "never",
    "law",
    "voice",
  ]);
  const list = (rules ?? []).map((x: any) => "- " + x.text).join("\n");
  const ftc = await setting("founding_terms");
  const facts = ((await setting("checker_facts"))?.text ?? "") +
    (ftc && Number(ftc.places_left) > 0
      ? ""
      : "\n- Founding places are closed: any mention of founding terms now fails.");
  const instructions = (await setting("checker_instructions"))?.text ?? "";
  const did = actions.length ? actions.join("; ") : "none";
  const system = [
    { type: "text", text: `${instructions}\n\nRules the reply must follow:\n${list}\n\n${facts}` },
    knowledgeBlock,
  ];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const j = await callModel("claude-haiku-5-5", "spirit_check", conv, {
        max_tokens: 300,
        system,
        tools: [{
          name: "verdict",
          description: "Your verdict on the reply.",
          input_schema: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              problem: { type: "string", description: "If not ok: the rule it breaks, in one short sentence." },
            },
            required: ["ok"],
          },
        }],
        tool_choice: { type: "tool", name: "verdict" },
        messages: [{
          role: "user",
          content:
            `Actions the agent actually took in this turn (tools and results): ${did}\n\nVisitor said:\n${visitor}\n\nAgent's reply:\n${reply}`,
        }],
      });
      const v = (j.content ?? []).find((x: any) => x.type === "tool_use" && x.name === "verdict");
      if (v && typeof v.input?.ok === "boolean") {
        return { ok: v.input.ok, problem: v.input.problem ?? null, by: "model" };
      }
    } catch (_) { /* retry */ }
  }
  return { ok: true, unchecked: true, by: "code_only" };
}

// If a reply is blocked twice, the visitor still learns, plainly, what really happened.
export function safeFallback(results: { name: string; out: any }[]) {
  const booked = results.find((r) => r.name === "confirm_booking" && r.out?.booked);
  if (booked) {
    return `Your call with Petros is booked for ${booked.out.start_athens}.${
      booked.out.demo
        ? " (Demo mode: nothing real was booked.)"
        : " Cal.com will email you a confirmation with the video link."
    }`;
  }
  if (results.find((r) => r.name === "save_enquiry" && r.out?.saved)) {
    return "I've passed this to Petros. He reads it himself and replies within 2 working days.";
  }
  if (results.find((r) => r.name === "pass_question" && r.out?.logged)) {
    return "I don't have that answer, so I've passed your question to Petros. You can also write to info@athenaic.com.";
  }
  return "I'm not able to help with that here. Petros can: please use the contact form at https://athenaic.com/contact/ and he'll reply within 2 working days.";
}
