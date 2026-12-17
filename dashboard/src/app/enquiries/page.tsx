"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { rows, useQuery } from "@/lib/use-query";
import { athensDate, day, when } from "@/lib/format";
import { Empty, ErrorNote, Loading, Table, Tag, Td, TestToggle, Title } from "@/components/ui";

type Enquiry = {
  id: string;
  conversation_id: string | null;
  kind: string;
  name: string | null;
  email: string | null;
  company: string | null;
  summary: string | null;
  clear_fit: boolean;
  status: string;
  reply_due: string | null;
  demo: boolean;
  created_at: string;
};
type Booking = { id: string; enquiry_id: string | null; starts_at: string; status: string; demo: boolean };

async function load(includeTests: boolean) {
  const [e, b] = await Promise.all([
    supabase.from("enquiries").select(
      "id,conversation_id,kind,name,email,company,summary,clear_fit,status,reply_due,demo,created_at",
    ).order("created_at", { ascending: false }),
    supabase.from("bookings").select("id,enquiry_id,starts_at,status,demo").order("starts_at", { ascending: false }),
  ]);
  const enquiries = rows<Enquiry>(e).filter((x) => includeTests || !x.demo);
  const bookings = rows<Booking>(b).filter((x) => includeTests || !x.demo);
  const byId = new Map(enquiries.map((x) => [x.id, x]));
  return { enquiries, bookings: bookings.map((x) => ({ ...x, enquiry: x.enquiry_id ? byId.get(x.enquiry_id) : undefined })) };
}

const STATUS: Record<string, "ok" | "blue" | "warn" | "muted"> = {
  booked: "ok",
  waiting_reply: "warn",
  replied: "blue",
  new: "blue",
  closed: "muted",
};

export default function Enquiries() {
  const [tests, setTests] = useState(false);
  const { data, error, loading } = useQuery(() => load(tests), [tests]);
  const today = athensDate(new Date().toISOString());

  return (
    <>
      <Title eyebrow="Enquiries" right={<TestToggle on={tests} set={setTests} />}>Leads and booked calls</Title>
      {error && <ErrorNote error={error} />}
      {loading && <Loading />}
      {data && (
        <div className="space-y-8">
          <section>
            <h2 className="mb-3 font-mono text-xs uppercase tracking-wider text-muted">Booked calls</h2>
            {data.bookings.length
              ? (
                <Table head={["Call time", "Who", "Company", "Status"]}>
                  {data.bookings.map((b) => (
                    <tr key={b.id}>
                      <Td className="whitespace-nowrap">{when(b.starts_at)}</Td>
                      <Td>{b.enquiry?.name ?? "-"}</Td>
                      <Td>{b.enquiry?.company ?? "-"}</Td>
                      <Td>
                        <div className="flex gap-1">
                          <Tag tone={b.status === "booked" ? "ok" : "muted"}>{b.status}</Tag>
                          {b.demo && <Tag>test</Tag>}
                        </div>
                      </Td>
                    </tr>
                  ))}
                </Table>
              )
              : <Empty>No calls booked yet.</Empty>}
          </section>

          <section>
            <h2 className="mb-3 font-mono text-xs uppercase tracking-wider text-muted">Enquiries</h2>
            {data.enquiries.length
              ? (
                <Table head={["Received", "Who", "Type", "Summary", "Reply due", "Status"]}>
                  {data.enquiries.map((e) => {
                    const overdue = e.status === "waiting_reply" && e.reply_due && e.reply_due < today;
                    return (
                      <tr key={e.id}>
                        <Td className="whitespace-nowrap text-muted">{when(e.created_at)}</Td>
                        <Td>
                          <div>{e.name ?? "-"}</div>
                          <div className="text-xs text-muted">{e.company ?? ""}</div>
                          {e.email && <div className="text-xs text-muted">{e.email}</div>}
                        </Td>
                        <Td>
                          <Tag tone={e.clear_fit ? "ok" : "muted"}>{e.kind.replace(/_/g, " ")}</Tag>
                        </Td>
                        <Td className="max-w-md text-xs leading-relaxed">
                          {e.summary ?? "-"}
                          {e.conversation_id && (
                            <Link
                              href={`/conversation/?id=${e.conversation_id}`}
                              className="mt-1 block font-mono text-[11px] uppercase text-blue"
                            >
                              Open conversation →
                            </Link>
                          )}
                        </Td>
                        <Td className={`whitespace-nowrap ${overdue ? "text-bad" : "text-muted"}`}>
                          {e.reply_due ? day(e.reply_due) : "-"}
                        </Td>
                        <Td>
                          <div className="flex flex-wrap gap-1">
                            <Tag tone={overdue ? "bad" : STATUS[e.status] ?? "muted"}>
                              {overdue ? "overdue" : e.status.replace(/_/g, " ")}
                            </Tag>
                            {e.demo && <Tag>test</Tag>}
                          </div>
                        </Td>
                      </tr>
                    );
                  })}
                </Table>
              )
              : <Empty>No enquiries yet.</Empty>}
          </section>
        </div>
      )}
    </>
  );
}
