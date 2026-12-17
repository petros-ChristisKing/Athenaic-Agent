"use client";
import { supabase } from "@/lib/supabase";
import { rows, useQuery } from "@/lib/use-query";
import { lastDays, usd } from "@/lib/format";
import type { UsageDay } from "@/lib/types";
import { Card, ErrorNote, Loading, Stat, Table, Td, Title } from "@/components/ui";

const PURPOSE: Record<string, string> = {
  soul: "Replies (Soul)",
  soul_rewrite: "Rewrites after a blocked draft",
  spirit_check: "Rule checks (Spirit)",
  daily_health: "Daily health check",
};

async function load() {
  const days = lastDays(30);
  const data = rows<UsageDay>(await supabase.from("model_usage_daily").select("*").gte("day", days[0]));

  const perDay = new Map(days.map((d) => [d, 0]));
  const groups = new Map<string, { purpose: string; model: string; calls: number; cost: number }>();
  let total = 0, calls = 0, cached = 0, allInput = 0;

  for (const r of data) {
    const cost = Number(r.cost_usd);
    total += cost;
    calls += r.calls;
    cached += Number(r.cache_read_tokens);
    allInput += Number(r.input_tokens) + Number(r.cache_read_tokens) + Number(r.cache_write_tokens);
    if (perDay.has(r.day)) perDay.set(r.day, perDay.get(r.day)! + cost);
    const k = `${r.purpose}|${r.model}`;
    const g = groups.get(k) ?? { purpose: r.purpose, model: r.model, calls: 0, cost: 0 };
    g.calls += r.calls;
    g.cost += cost;
    groups.set(k, g);
  }

  return {
    total,
    calls,
    cacheShare: allInput ? cached / allInput : 0,
    days: days.map((date) => ({ date, cost: perDay.get(date)! })),
    groups: [...groups.values()].sort((a, b) => b.cost - a.cost),
  };
}

export default function Costs() {
  const { data, error, loading } = useQuery(load);
  const max = data ? Math.max(0.0001, ...data.days.map((d) => d.cost)) : 1;

  return (
    <>
      <Title eyebrow="Costs">Model spend, last 30 days</Title>
      {error && <ErrorNote error={error} />}
      {loading && <Loading />}
      {data && (
        <div className="space-y-8">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Stat label="Spend" value={usd(data.total)} note="Tests included" />
            <Stat label="Model calls" value={data.calls} />
            <Stat
              label="Input read from cache"
              value={`${Math.round(data.cacheShare * 100)}%`}
              note="Cached knowledge is billed at a small fraction of normal input"
            />
          </div>
          <Card>
            <div className="mb-3 font-mono text-xs uppercase tracking-wider text-muted">Spend per day</div>
            <div className="flex h-40 items-end gap-1">
              {data.days.map((d) => (
                <div key={d.date} className="flex h-full flex-1 items-end" title={`${d.date}: ${usd(d.cost)}`}>
                  <div className="w-full bg-blue/80" style={{ height: `${(d.cost / max) * 100}%`, minHeight: d.cost ? 2 : 0 }} />
                </div>
              ))}
            </div>
            <div className="mt-1 flex justify-between font-mono text-[10px] text-muted">
              <span>{data.days[0].date}</span>
              <span>{data.days[data.days.length - 1].date}</span>
            </div>
          </Card>
          {data.groups.length > 0 && (
            <Table head={["What", "Model", "Calls", "Cost"]}>
              {data.groups.map((g) => (
                <tr key={g.purpose + g.model}>
                  <Td>{PURPOSE[g.purpose] ?? g.purpose}</Td>
                  <Td className="font-mono text-xs text-muted">{g.model}</Td>
                  <Td>{g.calls}</Td>
                  <Td>{usd(g.cost)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </div>
      )}
    </>
  );
}
