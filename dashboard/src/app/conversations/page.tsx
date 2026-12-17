"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { rows, useQuery } from "@/lib/use-query";
import { when } from "@/lib/format";
import { Empty, ErrorNote, Loading, Table, Tag, Td, TestToggle, Title } from "@/components/ui";

type Row = {
  id: string;
  channel: string;
  demo: boolean;
  started_at: string;
  last_at: string | null;
  message_count: number;
  first: string;
  from_page: string | null;
  outcome: string[];
};

async function load(includeTests: boolean): Promise<Row[]> {
  let q = supabase.from("conversations").select("id,channel,demo,started_at,last_at,message_count").order("started_at", {
    ascending: false,
  }).limit(200);
  if (!includeTests) q = q.eq("demo", false).neq("channel", "test");
  const convs = rows<Omit<Row, "first" | "from_page" | "outcome">>(await q);
  if (!convs.length) return [];

  const events = rows<{ conversation_id: string; type: string; payload: Record<string, unknown> }>(
    await supabase.from("events").select("conversation_id,type,payload").in("conversation_id", convs.map((c) => c.id))
      .in("type", ["visitor_message", "enquiry_saved", "booking_confirmed", "model_failed", "reply_check"]).order("id"),
  );

  const by = new Map<string, typeof events>();
  for (const e of events) by.set(e.conversation_id, [...(by.get(e.conversation_id) ?? []), e]);

  return convs.map((c) => {
    const ev = by.get(c.id) ?? [];
    const first = ev.find((e) => e.type === "visitor_message");
    const outcome: string[] = [];
    if (ev.some((e) => e.type === "booking_confirmed")) outcome.push("booked");
    if (ev.some((e) => e.type === "enquiry_saved")) outcome.push("enquiry");
    if (ev.some((e) => e.type === "reply_check" && e.payload?.ok === false)) outcome.push("rewritten");
    if (ev.some((e) => e.type === "model_failed")) outcome.push("failed");
    return {
      ...c,
      first: String(first?.payload?.text ?? ""),
      from_page: (first?.payload?.from_page as string) ?? null,
      outcome,
    };
  });
}

const TONE: Record<string, "ok" | "blue" | "warn" | "bad"> = {
  booked: "ok",
  enquiry: "blue",
  rewritten: "warn",
  failed: "bad",
};

export default function Conversations() {
  const [tests, setTests] = useState(false);
  const [search, setSearch] = useState("");
  const { data, error, loading } = useQuery(() => load(tests), [tests]);
  const shown = (data ?? []).filter((r) => !search || r.first.toLowerCase().includes(search.toLowerCase()));

  return (
    <>
      <Title eyebrow="Conversations" right={<TestToggle on={tests} set={setTests} />}>Every conversation</Title>
      <input
        placeholder="Search first messages…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="mb-4 w-full border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-blue"
      />
      {error && <ErrorNote error={error} />}
      {loading && <Loading />}
      {data && (shown.length
        ? (
          <Table head={["Started", "First message", "From page", "Msgs", "Outcome"]}>
            {shown.map((r) => (
              <tr key={r.id} className="hover:bg-panel">
                <Td className="whitespace-nowrap text-muted">{when(r.started_at)}</Td>
                <Td>
                  <Link href={`/conversation/?id=${r.id}`} className="hover:text-blue">
                    {r.first ? r.first.slice(0, 120) + (r.first.length > 120 ? "…" : "") : "(no message)"}
                  </Link>
                </Td>
                <Td className="font-mono text-xs text-muted">{r.from_page ?? "-"}</Td>
                <Td>{r.message_count}</Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {(r.demo || r.channel === "test") && <Tag>test</Tag>}
                    {r.outcome.map((o) => <Tag key={o} tone={TONE[o]}>{o}</Tag>)}
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        )
        : <Empty>No conversations match.</Empty>)}
    </>
  );
}
