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
  if (!allowed) return <Notice kind="error">Administrator access required.</Notice>;
  return (
    <>
      <PageTitle sub="Audit trail, background-job failures and the mock email/calendar outbox.">Administration</PageTitle>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="grid gap-4">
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
