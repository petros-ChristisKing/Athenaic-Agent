"use client";
import { supabase } from "@/lib/supabase";
import { rows, useQuery } from "@/lib/use-query";
import { day } from "@/lib/format";
import { Card, ErrorNote, Loading, Tag, Title } from "@/components/ui";

type Rule = { id: number; kind: string; text: string; source: string | null };
type Doc = { id: number; title: string; source: string; url: string | null; use: string; body: string; updated_at: string };

// Same order and headings the agent's system prompt uses.
const KINDS: { kind: string; label: string }[] = [
  { kind: "purpose", label: "Purpose" },
  { kind: "goal", label: "Goal" },
  { kind: "value", label: "Values" },
  { kind: "law", label: "The law it lives by" },
  { kind: "voice", label: "How it speaks" },
  { kind: "never", label: "It never" },
  { kind: "handover", label: "Always goes to Petros" },
  { kind: "rest", label: "Rest" },
];

async function load() {
  const [r, k] = await Promise.all([
    supabase.from("spirit_rules").select("id,kind,text,source").eq("active", true).order("id"),
    supabase.from("knowledge").select("id,title,source,url,use,body,updated_at").eq("active", true).order("id"),
  ]);
  return { rules: rows<Rule>(r), docs: rows<Doc>(k) };
}

export default function Rules() {
  const { data, error, loading } = useQuery(load);

  return (
    <>
      <Title eyebrow="Spirit & Soul">Rules and approved knowledge</Title>
      <p className="-mt-3 mb-6 max-w-2xl text-sm text-muted">
        What the agent is allowed to say and do. Rules are read from the database on every message, enforced in code and
        checked again on every reply. This view is read-only.
      </p>
      {error && <ErrorNote error={error} />}
      {loading && <Loading />}
      {data && (
        <div className="grid gap-8 lg:grid-cols-2">
          <section className="space-y-4">
            <h2 className="font-mono text-xs uppercase tracking-wider text-muted">Spirit · {data.rules.length} active rules</h2>
            {KINDS.map(({ kind, label }) => {
              const list = data.rules.filter((r) => r.kind === kind);
              if (!list.length) return null;
              return (
                <Card key={kind}>
                  <div className="mb-2 font-mono text-xs uppercase tracking-wider text-blue">{label}</div>
                  <ul className="space-y-2 text-sm leading-relaxed">
                    {list.map((r) => <li key={r.id} className="border-l-2 border-line pl-3">{r.text}</li>)}
                  </ul>
                </Card>
              );
            })}
          </section>
          <section className="space-y-3">
            <h2 className="font-mono text-xs uppercase tracking-wider text-muted">
              Soul · {data.docs.length} approved documents
            </h2>
            {data.docs.map((d) => (
              <details key={d.id} className="border border-line bg-panel p-4">
                <summary className="cursor-pointer text-sm">
                  <span className="font-medium">{d.title}</span>
                  <span className="ml-2 inline-flex gap-1 align-middle">
                    <Tag tone={d.use === "full" ? "blue" : "muted"}>{d.use.replace(/_/g, " ")}</Tag>
                  </span>
                  <span className="ml-2 text-xs text-muted">{d.source} · updated {day(d.updated_at)}</span>
                </summary>
                <div className="mt-3 max-h-96 overflow-y-auto whitespace-pre-wrap border-t border-line pt-3 text-xs leading-relaxed text-muted">
                  {d.body}
                </div>
              </details>
            ))}
          </section>
        </div>
      )}
    </>
  );
}
