// deno-lint-ignore-file no-explicit-any
// Conversation history: for the model (without thinking blocks) and for the website chat page (text only).
import { db, HISTORY_HOURS } from "./config.ts";
import { UUID } from "./util.ts";

export const stripThinking = (m: any) =>
  (m.role === "assistant" && Array.isArray(m.content))
    ? { ...m, content: m.content.filter((b: any) => b.type !== "thinking" && b.type !== "redacted_thinking") }
    : m;

// The website keeps only the conversation's code in the visitor's tab. When they move to another page
// and come back, it asks for the messages again. Only recent website conversations, only their text.
export async function loadHistory(convId: string) {
  if (!UUID.test(convId)) return { messages: [] };
  const { data: conv } = await db.from("conversations").select("id,channel,last_at,started_at").eq("id", convId)
    .maybeSingle();
  if (!conv || conv.channel !== "web") return { messages: [] };
  const last = new Date(conv.last_at ?? conv.started_at).getTime();
  if (Date.now() - last > HISTORY_HOURS * 3600000) return { messages: [], expired: true };
  const { data } = await db.from("events").select("type,payload,redacted").eq("conversation_id", convId).in("type", [
    "visitor_message",
    "reply",
  ]).order("id");
  const messages = (data ?? []).filter((e: any) => !e.redacted).map((e: any) => ({
    from: e.type === "reply" ? "agent" : "visitor",
    text: String(e.payload?.text ?? ""),
  })).filter((m: any) => m.text);
  return { conversation_id: convId, messages };
}
