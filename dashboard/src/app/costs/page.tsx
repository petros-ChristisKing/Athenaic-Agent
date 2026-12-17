"use client";
import { supabase } from "@/lib/supabase";
import { rows, useQuery } from "@/lib/use-query";
import { athensDate, usd } from "@/lib/format";
import { Card, ErrorNote, Loading, Stat, Table, Td, Title } from "@/components/ui";

type Usage = {
  at: string;
  model: string;
  purpose: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cost_usd: number;
};

const PURPOSE: Record<string, string> = {
  soul: "Replies (Soul)",
  soul_rewrite: "Rewrites after a blocked draft",
  spirit_check: "Rule checks (Spirit)",
  daily_health: "Daily health check",
};

async function load() {
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const data = rows<Usage>(
    await supabase.from("model_usage").select("at,model,purpose,input_tokens,output_tokens,cache_read_tokens,cost_usd")
      .gte("at", since).order("at"),
  );
  const total = data.reduce((a, r) => a + Number(r.cost_usd), 0);
  const tokensIn = data.reduce((a, r) => a + r.input_tokens + r.cache_read_tokens, 0);
  const cached = data.reduce((a, r) => a + r.cache_read_tokens, 0);

  const days: { date: string; cost: number }[] = [];
  for (let i = 29; i >= 0; i--) days.push({ date: athensDate(new Date(Date.now() - i * 86400000).toISOString()), cost: 0 });
  for (const r of data) {
    const d = days.find((x) => x.date === athensDate(r.at));
    if (d) d.cost += Number(r.cost_usd);
  }

  const groups = new Map<string, { purpose: string; model: string; calls: number; cost: number }>();
  for (const r of data) {
    const k = `${r.purpose}|${r.model}`;
    const g = groups.get(k) ?? { purpose: r.purpose, model: r.model, calls: 0, cost: 0 };
    g.calls++;
    g.cost += Number(r.cost_usd);
    groups.set(k, g);
  }
  return {
    total,
    calls: data.length,
    cacheShare: tokensIn ? cached / tokensIn : 0,
    days,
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
            <Stat label="Spend" value={usd(data.total)} />
            <Stat label="Model calls" value={data.calls} />
            <Stat
              label="Input read from cache"
              value={`${Math.round(data.cacheShare * 100)}%`}
              note="Cached knowledge is billed at a fraction of the price"
            />
          </div>
          <Card>
            <div className="mb-3 font-mono text-xs uppercase tracking-wider text-muted">Spend per day</div>
            <div className="flex h-40 items-end gap-1">
              {data.days.map((d) => (
                <div key={d.date} className="group flex flex-1 flex-col items-center justify-end">
                  <span className="mb-1 font-mono text-[10px] text-muted opacity-0 group-hover:opacity-100">
                    {usd(d.cost)}
                  </span>
                  <div
                    className="w-full bg-blue/80"
                    style={{ height: `${(d.cost / max) * 100}%`, minHeight: d.cost ? 2 : 0 }}
                    title={`${d.date}: ${usd(d.cost)}`}
                  />
                </div>
              ))}
            </div>
            <div className="mt-1 flex justify-between font-mono text-[10px] text-muted">
              <span>{data.days[0].date}</span>
              <span>{data.days[data.days.length - 1].date}</span>
            </div>
          </Card>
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
        </div>
      )}
    </>
  );
}
