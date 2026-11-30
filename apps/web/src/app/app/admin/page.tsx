"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Btn, Card, Notice, PageTitle, Pager, QueryState, Table, statusTone } from "@/components/ui";
import { friendlyError } from "@/lib/api";
import { useSession } from "@/lib/session";

export default function AdminPage() {
  const { me, api } = useSession();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const allowed = me?.role === "administrator";
  const audit = useQuery({ queryKey: ["audit", page], queryFn: () => api(`/audit-logs?page=${page}&pageSize=15`), enabled: allowed });
  const failures = useQuery({ queryKey: ["failures"], queryFn: () => api("/admin/job-failures"), enabled: allowed });
  const outbox = useQuery({ queryKey: ["outbox"], queryFn: () => api("/admin/outbox?pageSize=10"), enabled: allowed });
  const retry = useMutation({ mutationFn: (id: string) => api(`/admin/job-failures/${id}/retry`, { method: "POST" }), onSuccess: () => { setMsg({ kind: "ok", text: "Job re-queued." }); qc.invalidateQueries({ queryKey: ["failures"] }); }, onError: (e) => setMsg({ kind: "error", text: friendlyError(e) }) });
  const people = useQuery({ queryKey: ["admin-people"], queryFn: () => api("/employees?pageSize=100&status=active"), enabled: allowed });
  const setRole = useMutation({ mutationFn: (v: { id: string; role: string }) => api(`/accounts/${v.id}/role`, { method: "PATCH", body: { role: v.role } }), onSuccess: () => setMsg({ kind: "ok", text: "Role updated; the user's sessions were revoked." }), onError: (e) => setMsg({ kind: "error", text: friendlyError(e) }) });
  const [pick, setPick] = useState({ id: "", role: "employee" });
  if (!allowed) return <Notice kind="error">Administrator access required.</Notice>;
  return (
    <>
      <PageTitle sub="Audit trail, background-job failures and the mock email/calendar outbox.">Administration</PageTitle>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="grid gap-4">
        <Card title="Account roles (administrator only)">
          <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (pick.id) setRole.mutate(pick); }}>
            <label className="text-sm">Employee<select className="ml-2 rounded border px-2 py-1" value={pick.id} onChange={(e) => setPick({ ...pick, id: e.target.value })}><option value="">Select…</option>{(people.data?.data ?? []).map((p: { id: string; fullName: string }) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select></label>
            <label className="text-sm">Role<select className="ml-2 rounded border px-2 py-1" value={pick.role} onChange={(e) => setPick({ ...pick, role: e.target.value })}>{["employee", "manager", "hr_officer", "payroll_specialist", "administrator"].map((r) => <option key={r}>{r}</option>)}</select></label>
            <Btn type="submit" disabled={!pick.id}>Change role</Btn>
          </form>
        </Card>
        <Card title="Failed background jobs">
          <QueryState q={failures} empty="No failed jobs.">
            <Table caption="Failed jobs" cols={[{ key: "queue", label: "Queue" }, { key: "jobId", label: "Job" }, { key: "attempts", label: "Attempts" }, { key: "error", label: "Error" }, { key: "resolvedAt", label: "State", render: (r) => (r.resolvedAt ? <Badge tone="green">resolved</Badge> : <Badge tone="red">open</Badge>) }, { key: "id", label: "", render: (r) => (r.resolvedAt ? null : <Btn onClick={() => retry.mutate(r.id)}>Retry</Btn>) }]} rows={failures.data?.data ?? []} />
          </QueryState>
        </Card>
        <Card title="Email / calendar outbox (mock provider)">
          <QueryState q={outbox} empty="Outbox is empty.">
            <Table caption="Outbox" cols={[{ key: "kind", label: "Kind" }, { key: "recipient", label: "To" }, { key: "subject", label: "Subject" }, { key: "status", label: "Status", render: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }, { key: "attempts", label: "Attempts" }]} rows={outbox.data?.data ?? []} />
          </QueryState>
        </Card>
        <Card title="Audit log">
          <QueryState q={audit} empty="No audit entries.">
            <Table caption="Audit log" cols={[{ key: "createdAt", label: "When", render: (r) => new Date(r.createdAt).toLocaleString() }, { key: "actor", label: "Actor" }, { key: "action", label: "Action" }, { key: "resource", label: "Resource" }, { key: "requestId", label: "Request" }]} rows={audit.data?.data ?? []} />
            <Pager meta={audit.data?.meta} onPage={setPage} />
          </QueryState>
        </Card>
      </div>
    </>
  );
}
