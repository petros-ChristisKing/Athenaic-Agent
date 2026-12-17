"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { supabase } from "@/lib/supabase";
import { rows, useQuery } from "@/lib/use-query";
import { day, usd, when } from "@/lib/format";
import { Card, ErrorNote, Loading, Tag, Title } from "@/components/ui";

type Event = { id: number; at: string; actor: string; type: string; payload: Record<string, unknown>; redacted: boolean };

async function load(id: string) {
  const [conv, events, usage] = await Promise.all([
    supabase.from("conversations").select("*").eq("id", id).maybeSingle(),
    supabase.from("events").select("id,at,actor,type,payload,redacted").eq("conversation_id", id).neq("type", "msg")
      .order("id"),
    supabase.from("model_usage").select("cost_usd").eq("conversation_id", id),
  ]);
  if (conv.error) throw new Error(conv.error.message);
  if (!conv.data) throw new Error("Conversation not found");
  return {
    conv: conv.data as { channel: string; demo: boolean; started_at: string; message_count: number },
    events: rows<Event>(events),
    cost: rows<{ cost_usd: number }>(usage).reduce((a, r) => a + Number(r.cost_usd), 0),
  };
}

// The steps between messages: what Spirit checked and what Body did.
function stepLabel(e: Event): { text: string; tone: "ok" | "warn" | "bad" | "blue" | "muted" } {
  const p = e.payload ?? {};
  switch (e.type) {
    case "reply_check":
      return p.ok === false
        ? { text: `Spirit blocked the draft and asked for a rewrite: ${p.problem ?? "rule broken"}`, tone: "warn" }
        : { text: `Spirit check passed${p.unchecked ? " (code check only)" : ""}`, tone: "ok" };
    case "reply_check_after_rewrite":
      return p.ok === false
        ? { text: `Rewrite blocked too, so the visitor got the safe fallback: ${p.problem ?? "rule broken"}`, tone: "bad" }
        : { text: "Rewrite passed Spirit's check", tone: "ok" };
    case "fit_check": {
      const r = (p.result ?? {}) as Record<string, unknown>;
      return {
        text: r.complete ? `Fit check: ${r.clear_fit ? "clear fit" : "not a clear fit"}` : "Fit check: answers still missing",
        tone: r.clear_fit ? "ok" : "muted",
      };
    }
    case "find_slots":
      return { text: `Read the calendar (${p.status === 200 ? "ok" : `status ${p.status}`})`, tone: "blue" };
    case "booking_prepared":
      return { text: "Held a time and asked the visitor to confirm", tone: "blue" };
    case "booking_confirmed":
      return { text: `Call booked${p.demo ? " (test, nothing real)" : ""}`, tone: "ok" };
    case "booking_cap_reached":
      return { text: "Daily booking limit reached", tone: "warn" };
    case "enquiry_saved":
      return { text: `Enquiry saved for Petros, reply due ${day(p.reply_due as string)}`, tone: "blue" };
    case "model_failed":
      return { text: `Model call failed: ${String(p.message ?? "").slice(0, 140)}`, tone: "bad" };
    case "message_limit":
      return { text: "Conversation length limit reached", tone: "warn" };
    case "demo_mode_on":
      return { text: "Demo mode switched on", tone: "muted" };
    default:
      return { text: e.type.replace(/_/g, " "), tone: "muted" };
  }
}

function Detail() {
  const id = useSearchParams().get("id") ?? "";
  const { data, error, loading } = useQuery(() => load(id), [id]);

  return (
    <>
      <Link href="/conversations/" className="font-mono text-xs uppercase text-muted hover:text-white">
        ← All conversations
      </Link>
      <div className="mt-4" />
      {error && <ErrorNote error={error} />}
      {loading && <Loading />}
      {data && (
        <>
          <Title
            eyebrow="Conversation"
            right={
              <div className="flex gap-2">
                {(data.conv.demo || data.conv.channel === "test") && <Tag>test</Tag>}
                <Tag tone="blue">{data.conv.channel}</Tag>
              </div>
            }
          >
            {when(data.conv.started_at)}
          </Title>
          <div className="mb-6 flex flex-wrap gap-6 font-mono text-xs uppercase text-muted">
            <span>{data.conv.message_count} messages</span>
            <span>Model cost {usd(data.cost)}</span>
            <span>{data.events.length} recorded steps</span>
          </div>
          <div className="space-y-3">
            {data.events.map((e) => {
              if (e.redacted) {
                return <div key={e.id} className="font-mono text-xs text-muted">· Personal details removed</div>;
              }
              if (e.type === "visitor_message" || e.type === "reply") {
                const agent = e.type === "reply";
                return (
                  <div key={e.id} className={`flex ${agent ? "justify-start" : "justify-end"}`}>
                    <Card className={`max-w-[80%] ${agent ? "" : "border-blue/40 bg-blue/10"}`}>
                      <div className="mb-1 font-mono text-[11px] uppercase text-muted">
                        {agent ? "Agent" : "Visitor"} · {when(e.at)}
                      </div>
                      <div className="whitespace-pre-wrap text-sm leading-relaxed">{String(e.payload?.text ?? "")}</div>
                    </Card>
                  </div>
                );
              }
              const s = stepLabel(e);
              return (
                <div key={e.id} className="flex items-center gap-2 pl-2 text-xs">
                  <Tag tone={s.tone}>{e.actor}</Tag>
                  <span className="text-muted">{s.text}</span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

export default function ConversationPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Detail />
    </Suspense>
  );
}
