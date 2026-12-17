"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { rows, useQuery } from "@/lib/use-query";
import { athensDate, lastDays, short, usd, when } from "@/lib/format";
import type { ConversationSummary } from "@/lib/types";
import { Card, Empty, ErrorNote, Loading, Stat, Table, Tag, Td, TestToggle, Title } from "@/components/ui";

async function loadOverview(includeTests: boolean) {
  const today = athensDate();
  const days = lastDays(14);
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  // Every query on the summary view applies the same test filter.
  const conv = (columns: string, head = false) => {
    const q = supabase.from("conversation_summary").select(columns, head ? { count: "exact", head: true } : undefined);
    return includeTests ? q : q.eq("is_test", false);
  };

  const [total, week, recent, chart, blocked, failed, enquiries, bookings, spend] = await Promise.all([
    conv("id", true),
    conv("id", true).gte("started_at", weekAgo),
    conv("id,first_message,message_count,is_test,started_at").order("started_at", { ascending: false }).limit(10),
    conv("started_at").gte("started_at", new Date(Date.now() - 15 * 86400000).toISOString()),
    conv("blocked").gt("blocked", 0),
    conv("id", true).eq("failed", true),
    supabase.from("enquiries").select("status,demo,reply_due"),
    supabase.from("bookings").select("status,demo,starts_at"),
    supabase.from("model_usage_daily").select("cost_usd").gte("day", today.slice(0, 8) + "01"),
  ]);
  for (const r of [total, week, failed]) if (r.error) throw new Error(r.error.message);

  const perDay = new Map(days.map((d) => [d, 0]));
  for (const c of rows<{ started_at: string }>(chart)) {
    const d = athensDate(c.started_at);
    if (perDay.has(d)) perDay.set(d, perDay.get(d)! + 1);
  }
  const e = rows<{ status: string; demo: boolean; reply_due: string | null }>(enquiries).filter((x) =>
    includeTests || !x.demo
  );
  const b = rows<{ status: string; demo: boolean; starts_at: string }>(bookings).filter((x) => includeTests || !x.demo);
  const waiting = e.filter((x) => x.status === "waiting_reply");
  const now = new Date().toISOString();

  return {
    total: total.count ?? 0,
    week: week.count ?? 0,
    waiting: waiting.length,
    overdue: waiting.filter((x) => x.reply_due && x.reply_due < today).length,
    booked: b.filter((x) => x.status === "booked").length,
    upcoming: b.filter((x) => x.status === "booked" && x.starts_at > now).length,
    spend: rows<{ cost_usd: number }>(spend).reduce((a, r) => a + Number(r.cost_usd), 0),
    blocked: rows<{ blocked: number }>(blocked).reduce((a, r) => a + r.blocked, 0),
    failed: failed.count ?? 0,
    recent: rows<Pick<ConversationSummary, "id" | "first_message" | "message_count" | "is_test" | "started_at">>(recent),
    days: days.map((date) => ({ date, n: perDay.get(date)! })),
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
            <Stat label="Spend this month" value={usd(data.spend)} note="All model calls, tests included" href="/costs/" />
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <Card className="md:col-span-2">
              <div className="mb-3 font-mono text-xs uppercase tracking-wider text-muted">Conversations, last 14 days</div>
              <Bars days={data.days} />
            </Card>
            <div className="grid gap-3">
              <Stat
                label="Drafts blocked by Spirit"
                value={data.blocked}
                note="Broke a rule and were rewritten before the visitor saw them"
                tone={data.blocked ? "warn" : undefined}
              />
              <Stat
                label="Model failures"
                value={data.failed}
                note={data.failed ? "Conversations where the visitor saw the fallback" : "Every reply went through"}
                tone={data.failed ? "bad" : undefined}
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
                          {short(r.first_message, 110)}
                        </Link>
                      </Td>
                      <Td>{r.message_count}</Td>
                      <Td>{r.is_test && <Tag>test</Tag>}</Td>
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
        <div key={d.date} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${d.date}: ${d.n}`}>
          <span className="font-mono text-[10px] text-muted">{d.n || ""}</span>
          <div className="w-full bg-blue/80" style={{ height: `${(d.n / max) * 75}%`, minHeight: d.n ? 2 : 0 }} />
          <span className="font-mono text-[10px] text-muted">{d.date.slice(8)}</span>
        </div>
      ))}
    </div>
  );
}
