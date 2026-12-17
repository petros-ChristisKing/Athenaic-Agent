// deno-lint-ignore-file no-explicit-any
// Calls to the Anthropic API: retries when the service is busy, logs tokens and cost for every call,
// and warns by email as the monthly credit limit is approached.
import { ANTHROPIC, db, PRICES, setting } from "./config.ts";
import { sleep } from "./util.ts";
import { notify } from "./notify.ts";

export async function callModel(model: string, purpose: string, conversation_id: string | null, body: any) {
  let res: Response | null = null;
  let j: any = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": ANTHROPIC, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, ...body }),
    });
    j = await res.json();
    const busy = res.status === 529 || res.status === 503 ||
      (res.status === 429 && j?.error?.details?.error_code !== "enforced_spend_limit_reached");
    if (!busy || attempt === 3) break;
    const ra = Number(res.headers.get("retry-after"));
    await sleep(
      Math.min(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 1500 * (attempt + 1) + Math.random() * 1000, 10000),
    );
  }
  if (!res!.ok) {
    const err: any = new Error(j?.error?.message ?? `model error ${res!.status}`);
    err.status = res!.status;
    err.type = j?.error?.type;
    throw err;
  }
  const u = j.usage ?? {};
  const p = PRICES[model] ?? PRICES["claude-sonnet-5-5"];
  const cost =
    ((u.input_tokens ?? 0) * p.in + (u.output_tokens ?? 0) * p.out + (u.cache_creation_input_tokens ?? 0) * p.cw +
      (u.cache_read_input_tokens ?? 0) * p.cr) / 1e6;
  await db.from("model_usage").insert({
    conversation_id,
    model,
    purpose,
    input_tokens: u.input_tokens ?? 0,
    output_tokens: u.output_tokens ?? 0,
    cache_read_tokens: u.cache_read_input_tokens ?? 0,
    cache_write_tokens: u.cache_creation_input_tokens ?? 0,
    cost_usd: cost,
  });
  return j;
}

export async function creditWarnings() {
  const c = await setting("credit");
  if (!c) return;
  const since = new Date();
  since.setUTCDate(1);
  since.setUTCHours(0, 0, 0, 0);
  const { data } = await db.from("model_usage").select("cost_usd").gte("at", since.toISOString());
  const spent = (data ?? []).reduce((a: number, r: any) => a + Number(r.cost_usd), 0);
  for (const w of c.warn_at ?? []) {
    if (spent >= c.monthly_limit_usd * w) {
      const kind = `credit_${Math.round(w * 100)}_${since.toISOString().slice(0, 7)}`;
      const { count } = await db.from("notifications").select("id", { count: "exact", head: true }).eq("kind", kind);
      if (!count) {
        await notify(
          kind,
          `Agent credit: ${Math.round(w * 100)}% of this month's limit used`,
          `The agent has used about $${
            spent.toFixed(2)
          } of its $${c.monthly_limit_usd} monthly limit. Top up in the Claude Console if needed.`,
        );
      }
    }
  }
}
