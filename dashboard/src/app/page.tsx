"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { rows, useQuery } from "@/lib/use-query";
import { athensDate, usd, when } from "@/lib/format";
import { Card, Empty, ErrorNote, Loading, Stat, Table, Tag, Td, TestToggle, Title } from "@/components/ui";

type Conv = { id: string; channel: string; demo: boolean; started_at: string; message_count: number };

async function loadOverview(includeTests: boolean) {
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();

  let convQ = supabase.from("conversations").select("id,channel,demo,started_at,message_count").order("started_at", {
    ascending: false,
  }).limit(500);
  if (!includeTests) convQ = convQ.eq("demo", false).neq("channel", "test");

  const [convs, enquiries, bookings, usage, blocked, failures] = await Promise.all([
    convQ,
    supabase.from("enquiries").select("status,demo,reply_due"),
    supabase.from("bookings").select("status,demo,starts_at"),
    supabase.from("model_usage").select("cost_usd").gte("at", monthStart.toISOString()),
    supabase.from("events").select("id", { count: "exact", head: true }).eq("type", "reply_check").eq(
      "payload->>ok",
      "false",
    ),
    supabase.from("events").select("id", { count: "exact", head: true }).eq("type", "model_failed").gte("at", weekAgo),
  ]);

  const c = rows<Conv>(convs);
  const e = rows<{ status: string; demo: boolean; reply_due: string | null }>(enquiries).filter((x) =>
    includeTests || !x.demo
  );
  const b = rows<{ status: string; demo: boolean; starts_at: string }>(bookings).filter((x) => includeTests || !x.demo);
  const spend = rows<{ cost_usd: number }>(usage).reduce((a, r) => a + Number(r.cost_usd), 0);

  // First visitor message of the 10 latest conversations, as a preview.
  const recent = c.slice(0, 10);
  const firsts = recent.length
    ? rows<{ conversation_id: string; payload: { text?: string } }>(
      await supabase.from("events").select("conversation_id,payload").eq("type", "visitor_message").in(
        "conversation_id",
        recent.map((r) => r.id),
      ).order("id"),
    )
    : [];
  const preview = new Map<string, string>();
  for (const f of firsts) if (!preview.has(f.conversation_id)) preview.set(f.conversation_id, f.payload?.text ?? "");

  // Conversations per day, last 14 days.
  const days: { date: string; n: number }[] = [];
  for (let i = 13; i >= 0; i--) days.push({ date: athensDate(new Date(Date.now() - i * 86400000).toISOString()), n: 0 });
  for (const conv of c) {
    const d = days.find((x) => x.date === athensDate(conv.started_at));
    if (d) d.n++;
  }

  return {
    total: c.length,
    week: c.filter((x) => x.started_at >= weekAgo).length,
    waiting: e.filter((x) => x.status === "waiting_reply").length,
    overdue: e.filter((x) => x.status === "waiting_reply" && x.reply_due && x.reply_due < athensDate(new Date().toISOString()))
      .length,
    booked: b.filter((x) => x.status === "booked").length,
    upcoming: b.filter((x) => x.status === "booked" && x.starts_at > new Date().toISOString()).length,
    spend,
    blocked: blocked.count ?? 0,
    failures: failures.count ?? 0,
    recent: recent.map((r) => ({ ...r, preview: preview.get(r.id) ?? "" })),
    days,
  };
}

export default function Overview() {
  const [tests, setTests] = useState(false);
  const { data, error, loading } = useQuery(() => loadOverview(tests), [tests]);

  return (
    <>
      <Title eyebrow="Overview" right={<TestToggle on={tests} set={setTests} />}>How the agent is doing</Title>
      {error && <ErrorNote error={error} />}
      {loading && <Loading />}
      {data && (
        <div className="space-y-8">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Conversations" value={data.total} note={`${data.week} in the last 7 days`} href="/conversations/" />
            <Stat
              label="Waiting for reply"
              value={data.waiting}
              note={data.overdue ? `${data.overdue} overdue` : "None overdue"}
              tone={data.overdue ? "bad" : undefined}
              href="/enquiries/"
            />
            <Stat label="Calls booked" value={data.booked} note={`${data.upcoming} upcoming`} href="/enquiries/" />
            <Stat label="Spend this month" value={usd(data.spend)} note="Model calls, all channels" href="/costs/" />
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <Card className="md:col-span-2">
              <div className="mb-3 font-mono text-xs uppercase tracking-wider text-muted">Conversations, last 14 days</div>
              <Bars days={data.days} />
            </Card>
            <div className="grid gap-3">
              <Stat
                label="Replies blocked by Spirit"
                value={data.blocked}
                note="First drafts that broke a rule and were rewritten"
                tone={data.blocked ? "warn" : undefined}
              />
              <Stat
                label="Model failures (7 days)"
                value={data.failures}
                note={data.failures ? "Visitors saw the fallback message" : "All replies went through"}
                tone={data.failures ? "bad" : undefined}
              />
            </div>
          </div>

          <div>
            <div className="mb-3 font-mono text-xs uppercase tracking-wider text-muted">Latest conversations</div>
            {data.recent.length
              ? (
                <Table head={["Started", "First message", "Messages", ""]}>
                  {data.recent.map((r) => (
                    <tr key={r.id} className="hover:bg-panel">
                      <Td className="whitespace-nowrap text-muted">{when(r.started_at)}</Td>
                      <Td>
                        <Link href={`/conversation/?id=${r.id}`} className="hover:text-blue">
                          {r.preview ? r.preview.slice(0, 110) + (r.preview.length > 110 ? "…" : "") : "(no message)"}
                        </Link>
                      </Td>
                      <Td>{r.message_count}</Td>
                      <Td>{(r.demo || r.channel === "test") && <Tag>test</Tag>}</Td>
                    </tr>
                  ))}
                </Table>
              )
              : <Empty>No conversations yet.</Empty>}
          </div>
        </div>
      )}
    </>
  );
}

function Bars({ days }: { days: { date: string; n: number }[] }) {
  const max = Math.max(1, ...days.map((d) => d.n));
  return (
    <div className="flex h-40 items-end gap-1.5">
      {days.map((d) => (
        <div key={d.date} className="group flex flex-1 flex-col items-center justify-end gap-1">
          <span className="font-mono text-[10px] text-muted opacity-0 group-hover:opacity-100">{d.n}</span>
          <div className="w-full bg-blue/80" style={{ height: `${(d.n / max) * 100}%`, minHeight: d.n ? 2 : 0 }} />
          <span className="font-mono text-[10px] text-muted">{d.date.slice(8)}</span>
        </div>
      ))}
    </div>
  );
}
