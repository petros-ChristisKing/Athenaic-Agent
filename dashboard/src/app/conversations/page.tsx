"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { rows, useQuery } from "@/lib/use-query";
import { short, when } from "@/lib/format";
import type { ConversationSummary } from "@/lib/types";
import { Empty, ErrorNote, Loading, Table, Tag, Td, TestToggle, Title } from "@/components/ui";

const LIMIT = 200;

async function load(includeTests: boolean, search: string) {
  let q = supabase.from("conversation_summary").select("*").order("started_at", { ascending: false }).limit(LIMIT);
  if (!includeTests) q = q.eq("is_test", false);
  // Commas and brackets would break the filter syntax, so they're removed from the search text.
  const term = search.replace(/[%,()]/g, " ").trim();
  if (term) q = q.ilike("first_message", `%${term}%`);
  return rows<ConversationSummary>(await q);
}

function outcomes(r: ConversationSummary) {
  const tags: { label: string; tone: "ok" | "blue" | "warn" | "bad" | "muted" }[] = [];
  if (r.is_test) tags.push({ label: "test", tone: "muted" });
  if (r.booked) tags.push({ label: "booked", tone: "ok" });
  if (r.enquiry) tags.push({ label: "enquiry", tone: "blue" });
  if (r.blocked) tags.push({ label: `${r.blocked} rewritten`, tone: "warn" });
  if (r.fallbacks) tags.push({ label: "fallback sent", tone: "bad" });
  if (r.failed) tags.push({ label: "model failed", tone: "bad" });
  return tags;
}

export default function Conversations() {
  const [tests, setTests] = useState(false);
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const { data, error, loading } = useQuery(() => load(tests, search), [tests, search]);

  return (
    <>
      <Title eyebrow="Conversations" right={<TestToggle on={tests} set={setTests} />}>Every conversation</Title>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(input);
        }}
        className="mb-4 flex gap-2"
      >
        <input
          aria-label="Search first messages"
          placeholder="Search first messages…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          className="flex-1 border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-blue"
        />
        <button className="border border-line px-4 font-mono text-xs uppercase text-muted hover:border-blue hover:text-white">
          Search
        </button>
      </form>
      {error && <ErrorNote error={error} />}
      {loading && <Loading />}
      {data && (data.length
        ? (
          <>
            <Table head={["Started", "First message", "From page", "Msgs", "Outcome"]}>
              {data.map((r) => (
                <tr key={r.id} className="hover:bg-panel">
                  <Td className="whitespace-nowrap text-muted">{when(r.started_at)}</Td>
                  <Td>
                    <Link href={`/conversation/?id=${r.id}`} className="hover:text-blue">{short(r.first_message, 120)}</Link>
                  </Td>
                  <Td className="font-mono text-xs text-muted">{r.from_page ?? "-"}</Td>
                  <Td>{r.message_count}</Td>
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {outcomes(r).map((t) => <Tag key={t.label} tone={t.tone}>{t.label}</Tag>)}
                    </div>
                  </Td>
                </tr>
              ))}
            </Table>
            {data.length === LIMIT && (
              <p className="mt-3 font-mono text-xs text-muted">Showing the latest {LIMIT}. Search to find older ones.</p>
            )}
          </>
        )
        : <Empty>{search ? "No conversations match that search." : "No conversations yet."}</Empty>)}
    </>
  );
}
