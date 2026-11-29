"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Badge, Btn, Card, Field, Notice, PageTitle, Pager, QueryState, Table, inputCls, statusTone, useZodForm } from "@/components/ui";
import { friendlyError } from "@/lib/api";
import { useSession } from "@/lib/session";

const schema = z.object({
  workDate: z.string().min(1, "Date is required"),
  checkIn: z.string().min(1, "Check-in time is required"),
  checkOut: z.string().min(1, "Check-out time is required"),
  reason: z.string().trim().min(5, "Please explain (at least 5 characters)").max(500),
}).refine((v) => !v.checkIn || !v.checkOut || new Date(v.checkOut) > new Date(v.checkIn), { path: ["checkOut"], message: "Check-out must be after check-in" });

export default function AttendancePage() {
  const { api } = useSession();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const form = useZodForm(schema);
  const history = useQuery({ queryKey: ["attendance", page], queryFn: () => api(`/attendance?page=${page}&pageSize=10`) });
  const corrections = useQuery({ queryKey: ["corrections-mine"], queryFn: () => api("/attendance/corrections?scope=mine") });
  const punch = useMutation({
    mutationFn: (kind: "check-in" | "check-out") => api(`/attendance/${kind}`, { method: "POST" }),
    onSuccess: (_d, kind) => { setMsg({ kind: "ok", text: kind === "check-in" ? "Checked in." : "Checked out." }); qc.invalidateQueries({ queryKey: ["attendance"] }); },
    onError: (e) => setMsg({ kind: "error", text: friendlyError(e) }),
  });
  const submit = useMutation({
    mutationFn: (b: z.infer<typeof schema>) => api("/attendance/corrections", { method: "POST", body: { workDate: b.workDate, checkIn: new Date(b.checkIn).toISOString(), checkOut: new Date(b.checkOut).toISOString(), reason: b.reason } }),
    onSuccess: () => { setMsg({ kind: "ok", text: "Correction submitted for approval." }); qc.invalidateQueries({ queryKey: ["corrections-mine"] }); },
    onError: (e) => form.setFormError(friendlyError(e)),
  });

  return (
    <>
      <PageTitle sub="Check in and out, review history and request corrections.">Attendance</PageTitle>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Today">
          <div className="flex gap-2">
            <Btn onClick={() => punch.mutate("check-in")} disabled={punch.isPending}>Check in</Btn>
            <Btn variant="ghost" onClick={() => punch.mutate("check-out")} disabled={punch.isPending}>Check out</Btn>
          </div>
          {msg && <div className="mt-2"><Notice kind={msg.kind}>{msg.text}</Notice></div>}
        </Card>
        <Card title="Request a correction">
          <form noValidate className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); const v = form.parse(e.currentTarget); if (v) submit.mutate(v); }}>
            <Field label="Work date" name="workDate" error={form.errors.workDate}><input id="workDate" name="workDate" type="date" className={inputCls} /></Field>
            <Field label="Check-in (your local time)" name="checkIn" error={form.errors.checkIn}><input id="checkIn" name="checkIn" type="datetime-local" className={inputCls} /></Field>
            <Field label="Check-out (your local time)" name="checkOut" error={form.errors.checkOut}><input id="checkOut" name="checkOut" type="datetime-local" className={inputCls} /></Field>
            <Field label="Reason" name="reason" error={form.errors.reason}><textarea id="reason" name="reason" rows={2} className={inputCls} /></Field>
            {form.formError && <Notice kind="error">{form.formError}</Notice>}
            <Btn type="submit" disabled={submit.isPending}>{submit.isPending ? "Submitting…" : "Submit correction"}</Btn>
          </form>
        </Card>
      </div>
      <div className="mt-4 grid gap-4">
        <Card title="History">
          <QueryState q={history} empty="No attendance recorded yet.">
            <Table caption="Attendance history" cols={[{ key: "workDate", label: "Date" }, { key: "checkIn", label: "In", render: (r) => new Date(r.checkIn).toLocaleTimeString() }, { key: "checkOut", label: "Out", render: (r) => (r.checkOut ? new Date(r.checkOut).toLocaleTimeString() : "—") }, { key: "workedMinutes", label: "Worked (min)" }, { key: "lateMinutes", label: "Late (min)" }, { key: "overtimeMinutes", label: "Overtime (min)" }, { key: "status", label: "Status", render: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }]} rows={history.data?.data ?? []} />
            <Pager meta={history.data?.meta} onPage={setPage} />
          </QueryState>
        </Card>
        <Card title="My correction requests">
          <QueryState q={corrections} empty="No corrections requested.">
            <Table caption="Corrections" cols={[{ key: "workDate", label: "Date" }, { key: "reason", label: "Reason" }, { key: "status", label: "Status", render: (r) => <Badge tone={statusTone(r.status === "pending" ? "pending" : r.status)}>{r.status}</Badge> }]} rows={corrections.data?.data ?? []} />
          </QueryState>
        </Card>
      </div>
    </>
  );
}
