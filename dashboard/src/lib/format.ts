const TZ = "Europe/Athens";
const DAY = 86400000;

export function when(iso: string | null | undefined) {
  if (!iso) return "-";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** Formats a timestamp, or a plain YYYY-MM-DD date, as "29 Oct 2026". */
export function day(value: string | null | undefined) {
  if (!value) return "-";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + "T12:00:00Z") : new Date(value);
  return new Intl.DateTimeFormat("en-GB", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" }).format(d);
}

/** Athens calendar date as YYYY-MM-DD. */
export function athensDate(d: Date | string = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(d));
}

/** The last n Athens dates, oldest first. */
export function lastDays(n: number) {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(athensDate(new Date(Date.now() - i * DAY)));
  return out;
}

export function usd(n: number) {
  return "$" + n.toFixed(n > 0 && n < 1 ? 3 : 2);
}

export function short(text: string | null | undefined, max: number) {
  if (!text) return "(no message)";
  return text.length > max ? text.slice(0, max).trimEnd() + "…" : text;
}
