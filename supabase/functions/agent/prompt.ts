// deno-lint-ignore-file no-explicit-any
// Spirit + Soul: the system prompt, built from the database on every turn, and the tools the model may call.
import { db, setting } from "./config.ts";

export async function buildSystem() {
  const { data: rules } = await db.from("spirit_rules").select("kind,text").eq("active", true).order("id");
  const { data: kn } = await db.from("knowledge").select("source,title,url,body,use").eq("active", true).order("id");
  const soul = (await setting("soul_instructions"))?.text ?? "";
  const ft = await setting("founding_terms");
  const founding = ft && Number(ft.places_left) > 0
    ? `\n\n# FOUNDING TERMS (places are still open)\nYou may say, in these words or very close to them: "${ft.wording}" Use only the words "founding terms". Never say discount, cheaper or lower price, and never give a figure, an estimate or a range. If asked for details, say Petros explains them on the call.`
    : `\n\n# FOUNDING TERMS\nThere are no founding places open. Do not mention founding terms.`;
  const r = (k: string) => (rules ?? []).filter((x: any) => x.kind === k).map((x: any) => "- " + x.text).join("\n");
  const spirit =
    `You are the Athenaic Agent, an AI: the first part of Athenaic's own Company Agent. You are the front desk of Athenaic (athenaic.com) for prospects, partners and the AIs that act for them. Petros Ballas is the person you serve and answer to.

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
  const knowledge = (kn ?? []).map((k: any) =>
    `<document source="${k.source}" title="${k.title}"${
      k.url ? ` url="${k.url}"` : ""
    } use="${k.use}">\n${k.body}\n</document>`
  ).join("\n\n");
  return [
    { type: "text", text: spirit },
    { type: "text", text: "# APPROVED KNOWLEDGE\n\n" + knowledge, cache_control: { type: "ephemeral" } },
  ];
}

export const BANDS = [
  "Under €10,000",
  "€10,000–25,000",
  "€25,000–50,000",
  "€50,000–100,000",
  "Over €100,000",
  "Not sure yet",
  "Not given",
];
export const TOOLS = [
  {
    name: "check_fit",
    description:
      "Check the visitor's latest answers against Athenaic's booking rule. Call before offering any booking. Use exactly the answer options given. Include budget and software share when known; use \"Not given\" if the visitor would not say.",
    input_schema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["company_agent", "partnership", "service", "other"] },
        budget_band: { type: "string", enum: BANDS },
        start: { type: "string", enum: ["Now", "Within 3 months", "Later this year or next", "Just exploring"] },
        someone_to_run: { type: "string", enum: ["Yes", "Possibly", "Not yet"] },
        software_share: { type: "string", enum: ["A little", "Some", "Most of it", "Not given"] },
        companies_count: { type: "integer", description: "Partnerships: how many companies they could introduce" },
      },
      required: ["kind"],
    },
  },
  {
    name: "find_slots",
    description:
      "Find free times for a fit call with Petros. Only works after check_fit returned clear_fit true in this conversation.",
    input_schema: {
      type: "object",
      properties: {
        from_date: { type: "string", description: "YYYY-MM-DD" },
        to_date: { type: "string", description: "YYYY-MM-DD" },
      },
      required: ["from_date", "to_date"],
    },
  },
  {
    name: "prepare_booking",
    description: "Hold the chosen time and details so you can read them back. Then ask the visitor to confirm.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        email: { type: "string" },
        company: { type: "string" },
        start: { type: "string", description: "ISO time of the chosen slot, exactly as find_slots returned it" },
        timezone: { type: "string" },
        notes: { type: "string" },
      },
      required: ["name", "email", "company", "start"],
    },
  },
  {
    name: "confirm_booking",
    description: "Book the held time. Only after the visitor confirmed in a new message.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "save_enquiry",
    description: "Save an enquiry for Petros to read and reply to within 2 working days.",
    input_schema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["company_agent", "partnership", "service", "other"] },
        name: { type: "string" },
        email: { type: "string" },
        company: { type: "string" },
        role: { type: "string" },
        answers: { type: "object", description: "The visitor's answers, as given" },
        summary: { type: "string", description: "Two or three plain sentences for Petros" },
      },
      required: ["kind", "summary"],
    },
  },
  {
    name: "pass_question",
    description: "Log a question you could not answer from the approved knowledge, for Petros.",
    input_schema: { type: "object", properties: { question: { type: "string" } }, required: ["question"] },
  },
];
