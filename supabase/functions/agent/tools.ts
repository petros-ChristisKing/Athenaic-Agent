// deno-lint-ignore-file no-explicit-any
// Body: what each tool actually does. Every rule that matters (fit before booking, the daily booking cap,
// confirmation in a new message, demo mode) is enforced here in code, not left to the model.
import { CALCOM, db, record, setting } from "./config.ts";
import { addWorkingDays, athensWhen } from "./util.ts";
import { notify } from "./notify.ts";

export async function lastEvent(conv: string, type: string) {
  const { data } = await db.from("events").select("payload,at").eq("conversation_id", conv).eq("type", type).order(
    "id",
    { ascending: false },
  ).limit(1);
  return data?.[0] ?? null;
}

export async function bookingsToday(ctx: { demo: boolean; simToday?: number }) {
  if (typeof ctx.simToday === "number") return ctx.simToday;
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Athens" }).format(d);
  const since = new Date(Date.now() - 36 * 3600000).toISOString();
  const { data } = await db.from("bookings").select("created_at,demo").gte("created_at", since);
  const today = day(new Date());
  return (data ?? []).filter((b: any) => !b.demo).filter((b: any) => day(new Date(b.created_at)) === today).length;
}
export const CAP_INSTRUCTION =
  "Do not offer or book a time. Tell the visitor plainly that today's call times with Petros are already taken and that he will reply within 2 working days to arrange a time. If you already have their name and email, call save_enquiry with their answers first, then say you have passed their details to Petros. If you don't have them yet, ask for them so you can pass them on, and only say you have passed them on after save_enquiry has run.";

export async function runTool(
  name: string,
  input: any,
  ctx: { conv: string; demo: boolean; turn: number; simToday?: number },
) {
  if (name === "check_fit") {
    const fit = await setting("fit_rule");
    if (!fit) return { error: "The booking rule is not set up. Save an enquiry for Petros instead." };
    let out: any;
    if (input.kind === "company_agent") {
      const r = fit.company_agent;
      const decide = Object.entries(r.decide ?? {}) as [string, string[]][];
      const missing = decide.filter(([f]) => !input[f]).map(([f]) => f);
      const alsoAsk = ((r.ask_and_save ?? []) as string[]).filter((f) => !input[f]);
      out = missing.length ? { clear_fit: false, complete: false, still_to_ask: missing } : {
        clear_fit: decide.every(([f, ok]) => ok.includes(input[f])),
        complete: true,
        ...(alsoAsk.length
          ? {
            also_ask_once_and_save: alsoAsk,
            note:
              'Ask these once if you have not; if the visitor won\'t say, use "Not given". They do not change the result.',
          }
          : {}),
      };
    } else if (input.kind === "partnership") {
      out = input.companies_count == null
        ? { clear_fit: false, complete: false, still_to_ask: ["companies_count"] }
        : { clear_fit: Number(input.companies_count) >= fit.partnership.min_companies, complete: true };
    } else {
      out = { clear_fit: false, complete: true, note: "Not booked directly. Save an enquiry for Petros." };
    }
    await record(ctx.conv, "body", "fit_check", { input, result: out });
    return out;
  }
  if (name === "find_slots" || name === "prepare_booking" || name === "confirm_booking") {
    const f = await lastEvent(ctx.conv, "fit_check");
    if (!f?.payload?.result?.clear_fit) {
      return { error: "Not allowed: there is no clear fit in this conversation. Save an enquiry instead." };
    }
  }
  const booking = await setting("booking");
  if (name === "find_slots" || name === "confirm_booking") {
    const limits = await setting("limits");
    const cap = Number(limits?.bookings_per_day ?? 2);
    if ((await bookingsToday(ctx)) >= cap) {
      await record(ctx.conv, "body", "booking_cap_reached", { cap, at: name });
      return { error: "cap_reached", instruction: String(limits?.cap_instruction ?? CAP_INSTRUCTION) };
    }
  }
  if (name === "find_slots") {
    // Reading free times is harmless, so demo mode reads the real calendar too.
    if (!CALCOM) {
      if (ctx.demo) {
        return {
          demo: true,
          slots: ["(demo) Tuesday 10:00 Athens", "(demo) Wednesday 15:00 Athens", "(demo) Thursday 11:30 Athens"],
        };
      }
      return {
        error:
          "Booking is not connected yet. Save an enquiry and tell the visitor Petros will reply within 2 working days to arrange a time.",
      };
    }
    const params = new URLSearchParams({
      username: booking.username,
      eventTypeSlug: booking.event_slug,
      start: String(input.from_date ?? ""),
      end: String(input.to_date ?? ""),
      timeZone: booking.timezone,
    });
    const url = `https://api.cal.com/v2/slots?${params}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${CALCOM}`, "cal-api-version": "2024-09-04" } });
    const j = await res.json();
    await record(ctx.conv, "body", "find_slots", { status: res.status, demo: ctx.demo });
    if (!res.ok) return { error: "Could not read the calendar. Save an enquiry instead." };
    return { slots: j.data, timezone: booking.timezone, demo: ctx.demo };
  }
  if (name === "prepare_booking") {
    await record(ctx.conv, "body", "booking_prepared", { ...input, turn: ctx.turn });
    return {
      held: true,
      start_athens: athensWhen(input.start),
      instruction:
        "Read back name, email, company and this time, and ask the visitor to confirm. Book only after they confirm in their next message.",
    };
  }
  if (name === "confirm_booking") {
    const p = await lastEvent(ctx.conv, "booking_prepared");
    if (!p) return { error: "Nothing is held. Call prepare_booking first." };
    if (p.payload.turn >= ctx.turn) {
      return { error: "The visitor has not confirmed yet in a new message. Ask them to confirm." };
    }
    const d = p.payload;
    const when = athensWhen(d.start);
    const fitEv = await lastEvent(ctx.conv, "fit_check");
    const answers: any = { ...(fitEv?.payload?.input ?? {}) };
    delete answers.kind;
    for (const f of ["budget_band", "software_share"]) if (!answers[f]) answers[f] = "Not given";
    const answerLines = Object.entries(answers).map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`).join("\n");
    const { data: enq } = await db.from("enquiries").insert({
      conversation_id: ctx.conv,
      kind: "company_agent",
      name: d.name,
      email: d.email,
      company: d.company,
      answers,
      summary: d.notes ?? null,
      clear_fit: true,
      status: "booked",
      demo: ctx.demo,
    }).select("id").single();
    if (ctx.demo) {
      await db.from("bookings").insert({ enquiry_id: enq?.id, starts_at: d.start, demo: true });
      await record(ctx.conv, "body", "booking_confirmed", { demo: true, start: d.start });
      return { booked: true, demo: true, start_athens: when, note: "Demo mode: nothing real was booked or sent." };
    }
    if (!CALCOM) {
      return { error: "Booking is not connected yet. Tell the visitor Petros will email them to confirm the time." };
    }
    const res = await fetch("https://api.cal.com/v2/bookings", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${CALCOM}`,
        "cal-api-version": "2024-08-13",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        start: d.start,
        username: booking.username,
        eventTypeSlug: booking.event_slug,
        attendee: { name: d.name, email: d.email, timeZone: d.timezone ?? booking.timezone },
        bookingFieldsResponses: { company: d.company },
      }),
    });
    const j = await res.json();
    await record(ctx.conv, "body", "booking_attempt", {
      status: res.status,
      error: res.ok ? null : JSON.stringify(j).slice(0, 400),
    });
    if (!res.ok) {
      return {
        error:
          "The booking did not go through. Apologise, save an enquiry, and say Petros will email to arrange a time.",
      };
    }
    await db.from("bookings").insert({ enquiry_id: enq?.id, cal_uid: j?.data?.uid ?? null, starts_at: d.start });
    await record(ctx.conv, "body", "booking_confirmed", { demo: false, start: d.start, cal_uid: j?.data?.uid ?? null });
    await notify(
      "booking",
      `New fit call booked: ${d.company}`,
      `${d.name} (${d.email}) from ${d.company} booked a fit call for ${when}.\n\nTheir answers:\n${answerLines}\n\nNotes: ${
        d.notes ?? "-"
      }`,
      true,
    );
    return {
      booked: true,
      start_athens: when,
      confirmation: "Cal.com emails the visitor a confirmation with the video link.",
    };
  }
  if (name === "save_enquiry") {
    const due = addWorkingDays(2);
    await db.from("enquiries").insert({
      conversation_id: ctx.conv,
      kind: input.kind,
      name: input.name ?? null,
      email: input.email ?? null,
      company: input.company ?? null,
      role: input.role ?? null,
      answers: input.answers ?? {},
      summary: input.summary,
      clear_fit: false,
      status: "waiting_reply",
      reply_due: due,
      demo: ctx.demo,
    });
    await record(ctx.conv, "body", "enquiry_saved", { kind: input.kind, reply_due: due });
    if (!ctx.demo) {
      await notify(
        "enquiry",
        `New enquiry (${input.kind}): ${input.company ?? input.name ?? "no name yet"}`,
        `${input.summary}\n\nReply due by ${due}.\nEmail: ${input.email ?? "not given"}`,
        input.kind === "partnership",
      );
    }
    return { saved: true, reply_due_working_days: 2 };
  }
  if (name === "pass_question") {
    await db.from("open_questions").insert({ conversation_id: ctx.conv, question: input.question });
    if (!ctx.demo) await notify("open_question", "A question the agent couldn't answer", input.question);
    return { logged: true };
  }
  return { error: "Unknown tool" };
}
