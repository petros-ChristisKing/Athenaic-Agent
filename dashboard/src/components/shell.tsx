"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";

const NAV = [
  { href: "/", label: "Overview" },
  { href: "/conversations/", label: "Conversations" },
  { href: "/enquiries/", label: "Enquiries" },
  { href: "/costs/", label: "Costs" },
  { href: "/rules/", label: "Rules & knowledge" },
];

type State = "loading" | "signed_out" | "not_admin" | "ready";

/** Sign-in gate plus the page frame. Data is protected in the database; this only decides what to show. */
export default function Shell({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined); // undefined = not checked yet
  const [admin, setAdmin] = useState<{ userId: string; ok: boolean; error?: string } | null>(null);
  const path = usePathname();

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) return;
    supabase.rpc("is_admin").then(({ data, error }) => setAdmin({ userId, ok: data === true, error: error?.message }));
  }, [userId]);

  const state: State = session === undefined
    ? "loading"
    : !session
    ? "signed_out"
    : admin?.userId !== session.user.id
    ? "loading"
    : admin.ok
    ? "ready"
    : "not_admin";

  if (state === "loading") return <Centered><span className="font-mono text-sm text-muted">Loading…</span></Centered>;
  if (state === "signed_out") return <SignIn />;
  if (state === "not_admin") {
    return (
      <Centered>
        <p className="text-sm">
          {admin?.error
            ? `Couldn't check access: ${admin.error}`
            : "This account doesn't have access to the dashboard."}
        </p>
        <button onClick={() => supabase.auth.signOut()} className="mt-4 font-mono text-xs uppercase text-blue">
          Sign out
        </button>
      </Centered>
    );
  }

  return (
    <div className="min-h-screen">
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-4">
          <div>
            <div className="font-semibold">Athenaic Agent</div>
            <div className="font-mono text-[11px] uppercase tracking-widest text-muted">Admin dashboard</div>
          </div>
          <nav className="flex flex-1 flex-wrap gap-1">
            {NAV.map((n) => {
              const here = path.endsWith("/") ? path : path + "/";
              const active = n.href === "/"
                ? here === "/"
                : here.startsWith(n.href) || (n.href === "/conversations/" && here.startsWith("/conversation/"));
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={`border px-3 py-1.5 font-mono text-xs uppercase tracking-wider ${
                    active ? "border-blue bg-blue text-white" : "border-transparent text-muted hover:text-white"
                  }`}
                >
                  {n.label}
                </Link>
              );
            })}
          </nav>
          <button
            onClick={() => supabase.auth.signOut()}
            className="font-mono text-xs uppercase tracking-wider text-muted hover:text-white"
          >
            Sign out
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-screen flex-col items-center justify-center px-6 text-center">{children}</div>;
}

function SignIn() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setError(error.message);
    setBusy(false);
  }

  return (
    <Centered>
      <form onSubmit={submit} className="w-full max-w-sm border border-line bg-panel p-6 text-left">
        <div className="font-mono text-xs uppercase tracking-widest text-blue">Athenaic Agent</div>
        <h1 className="mt-1 mb-6 text-xl font-semibold">Admin sign in</h1>
        <label htmlFor="email" className="block font-mono text-xs uppercase text-muted">Email</label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1 mb-4 w-full border border-line bg-ink px-3 py-2 text-sm outline-none focus:border-blue"
        />
        <label htmlFor="password" className="block font-mono text-xs uppercase text-muted">Password</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1 mb-6 w-full border border-line bg-ink px-3 py-2 text-sm outline-none focus:border-blue"
        />
        {error && <p className="mb-4 text-sm text-bad">{error}</p>}
        <button
          disabled={busy}
          className="w-full bg-blue py-2 font-mono text-xs uppercase tracking-wider text-white disabled:opacity-50"
        >
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </Centered>
  );
}
