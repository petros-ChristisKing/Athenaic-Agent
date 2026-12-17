// deno-lint-ignore-file no-explicit-any
// Small helpers: time in Athens, hashing, input cleaning and HTTP responses.
import { ALLOWED_ORIGINS } from "./config.ts";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function cors(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

export function athens(d = new Date()) {
  const f = (o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Athens", ...o }).format(d);
  return {
    weekday: f({ weekday: "long" }),
    date: f({ year: "numeric", month: "long", day: "numeric" }),
    time: f({ hour: "2-digit", minute: "2-digit" }),
  };
}
export function athensWhen(iso: string) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Athens",
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d) + " Athens time";
}
export function addWorkingDays(n: number): string {
  const d = new Date();
  let added = 0;
  while (added < n) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Athens", weekday: "short" }).format(d);
    if (wd !== "Sat" && wd !== "Sun") added++;
  }
  return d.toISOString().slice(0, 10);
}
export async function sha(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
// The site page the visitor opened the agent from, e.g. "/ai-front-desk/". Anything else is ignored.
export function cleanPage(p: any): string | null {
  const s = String(p ?? "").trim().toLowerCase();
  return /^\/[a-z0-9\-\/]{0,80}$/.test(s) ? s : null;
}

export function json(body: any, origin: string | null, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(origin), "content-type": "application/json" },
  });
}
