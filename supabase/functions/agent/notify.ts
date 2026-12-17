// deno-lint-ignore-file no-explicit-any
// Email notifications to Petros (via Resend). Every attempt is logged in the notifications table.
import { db, RESEND, setting } from "./config.ts";

export async function notify(kind: string, subject: string, text: string, cc_lui = false) {
  const n = await setting("notify");
  const to: string | null = n?.to ?? null;
  let status = "not_sent: email not connected yet";
  if (RESEND && to) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND}`, "content-type": "application/json" },
      body: JSON.stringify({ from: "Athenaic Agent <onboarding@resend.dev>", to: [to], subject, text }),
    });
    status = res.ok ? "sent" : `failed: ${res.status}`;
  }
  await db.from("notifications").insert({
    kind,
    to_address: to,
    subject,
    status,
    detail: cc_lui ? "lui to be copied" : null,
  });
}
