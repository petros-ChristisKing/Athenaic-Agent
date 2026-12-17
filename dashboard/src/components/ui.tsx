import Link from "next/link";

export function Title({ eyebrow, children, right }: { eyebrow: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-6 flex items-end justify-between gap-4">
      <div>
        <div className="font-mono text-xs uppercase tracking-widest text-blue">{eyebrow}</div>
        <h1 className="mt-1 text-2xl font-semibold">{children}</h1>
      </div>
      {right}
    </div>
  );
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`border border-line bg-panel p-4 ${className}`}>{children}</div>;
}

export function Stat({ label, value, note, href, tone }: {
  label: string;
  value: React.ReactNode;
  note?: string;
  href?: string;
  tone?: "bad" | "warn";
}) {
  const color = tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : "";
  const inner = (
    <Card className={`h-full ${href ? "transition hover:border-blue" : ""}`}>
      <div className="font-mono text-xs uppercase tracking-wider text-muted">{label}</div>
      <div className={`mt-2 text-3xl font-semibold ${color}`}>{value}</div>
      {note && <div className="mt-1 text-xs text-muted">{note}</div>}
    </Card>
  );
  return href ? <Link href={href}>{inner}</Link> : inner;
}

const TONES = {
  ok: "border-ok/40 text-ok",
  warn: "border-warn/40 text-warn",
  bad: "border-bad/40 text-bad",
  blue: "border-blue/50 text-blue",
  muted: "border-line text-muted",
};

export function Tag({ tone = "muted", children }: { tone?: keyof typeof TONES; children: React.ReactNode }) {
  return (
    <span className={`inline-block whitespace-nowrap border px-1.5 py-0.5 font-mono text-[11px] uppercase ${TONES[tone]}`}>
      {children}
    </span>
  );
}

export function Loading() {
  return <div className="font-mono text-sm text-muted">Loading…</div>;
}

export function ErrorNote({ error }: { error: string }) {
  return <div className="border border-bad/50 p-3 text-sm text-bad">Couldn&apos;t load: {error}</div>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="border border-dashed border-line p-6 text-center text-sm text-muted">{children}</div>;
}

export function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto border border-line">
      <table className="w-full text-left text-sm">
        <thead className="bg-panel font-mono text-xs uppercase tracking-wider text-muted">
          <tr>{head.map((h) => <th key={h} className="px-3 py-2 font-normal">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}

export function Td({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <td className={`px-3 py-2 align-top ${className}`}>{children}</td>;
}

/** Show or hide test and demo conversations. */
export function TestToggle({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 font-mono text-xs uppercase text-muted">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="accent-blue" />
      Include tests
    </label>
  );
}
