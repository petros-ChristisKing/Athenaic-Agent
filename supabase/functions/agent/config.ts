// deno-lint-ignore-file no-explicit-any
// Environment, database client and the two helpers every module uses: reading a setting and writing to the record.
import { createClient } from "npm:@supabase/supabase-js@2";

export const SB_URL = Deno.env.get("SUPABASE_URL")!;
function serverKey(): string {
  const k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (k) return k;
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const v = Object.values(JSON.parse(raw))[0];
      if (typeof v === "string") return v;
    } catch (_) { /* fall through */ }
  }
  throw new Error("no server key");
}
export const db = createClient(SB_URL, serverKey(), { auth: { persistSession: false } });
export const ANTHROPIC = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
export const CALCOM = Deno.env.get("CALCOM_API_KEY") ?? "";
export const RESEND = Deno.env.get("RESEND_API_KEY") ?? "";

export const PRICES: Record<string, { in: number; out: number; cw: number; cr: number }> = {
  "claude-sonnet-5-5": { in: 2, out: 10, cw: 2.5, cr: 0.10 },
  "claude-haiku-5-5": { in: 0.10, out: 0.50, cw: 0.125, cr: 0.01 },
};
export const ALLOWED_ORIGINS = ["https://athenaic.com", "https://www.athenaic.com", "https://new.athenaic.com"];
export const MAX_TOKENS = 2000;
export const HISTORY_HOURS = 12;

export async function record(conversation_id: string | null, actor: string, type: string, payload: any = {}) {
  await db.from("events").insert({ conversation_id, actor, type, payload });
}
export async function setting(key: string): Promise<any> {
  const { data } = await db.from("settings").select("value").eq("key", key).maybeSingle();
  return data?.value ?? null;
}
